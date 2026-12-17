import { ExecutionContext, HttpException, Injectable } from '@nestjs/common';
import { ModuleRef, Reflector } from '@nestjs/core';

import { AuthRequest } from '@/modules/auth/auth.types';
import {
  NoOwnership,
  Ownership,
  Public,
  RequirePermission,
} from './decorators';
import { checkOwnership, OwnerResolver, ResolvedOwner } from './ownership';
import { OwnershipGuard } from './ownership.guard';

const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

@Injectable()
class TestResolver implements OwnerResolver {
  resolve = jest.fn<Promise<ResolvedOwner | null>, [AuthRequest]>();
}

class TestController {
  @Public()
  open() {}

  @RequirePermission('users', 'read')
  @Ownership('users@read_any', { param: 'userId' })
  byParam() {}

  @RequirePermission('transformations', 'history')
  @Ownership('transformations@history_any', { query: 'userId' })
  byQuery() {}

  @RequirePermission('transformations', 'download')
  @Ownership('transformations@download_any', { resolver: TestResolver })
  byResolver() {}

  @RequirePermission('users', 'list')
  @NoOwnership()
  notPersonal() {}

  @RequirePermission('users', 'read')
  undeclared() {}
}

type Handler = keyof TestController;

describe('OwnershipGuard (stage 5: ownership check)', () => {
  let resolver: TestResolver;
  let guard: OwnershipGuard;

  const request = (
    permissions: string[],
    extra: { params?: object; query?: object } = {},
  ) =>
    ({
      user: { id: ME },
      permissions: new Set(permissions),
      params: {},
      query: {},
      ...extra,
    }) as unknown as AuthRequest;

  const context = (req: Partial<AuthRequest>, handler: Handler) =>
    ({
      getHandler: () => TestController.prototype[handler],
      getClass: () => TestController,
      switchToHttp: () => ({ getRequest: () => req }),
    }) as unknown as ExecutionContext;

  const expectError = async (
    ctx: ExecutionContext,
    status: number,
    code: string,
  ) => {
    const error = await guard.canActivate(ctx).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(status);
    expect((error as HttpException).getResponse()).toMatchObject({ code });
  };

  beforeEach(() => {
    resolver = new TestResolver();
    const moduleRef = { get: jest.fn(() => resolver) };
    guard = new OwnershipGuard(
      new Reflector(),
      moduleRef as unknown as ModuleRef,
    );
  });

  describe('route declarations', () => {
    it('skips @Public routes', async () => {
      await expect(guard.canActivate(context({}, 'open'))).resolves.toBe(true);
    });

    it('skips @NoOwnership routes', async () => {
      await expect(
        guard.canActivate(context(request([]), 'notPersonal')),
      ).resolves.toBe(true);
    });

    it('fails closed (503) on a route without @Ownership/@NoOwnership', async () => {
      await expectError(
        context(request(['users@read_any']), 'undeclared'),
        503,
        'service_unavailable',
      );
    });

    it('rejects when PermissionGuard has not run (no req.permissions)', async () => {
      await expectError(
        context(
          {
            user: { id: ME },
            params: { userId: ME },
          } as unknown as AuthRequest,
          'byParam',
        ),
        401,
        'invalid_session',
      );
    });
  });

  describe('owner from a route param', () => {
    it('allows the owner', async () => {
      await expect(
        guard.canActivate(
          context(request([], { params: { userId: ME } }), 'byParam'),
        ),
      ).resolves.toBe(true);
    });

    it('denies a foreign resource without *_any', async () => {
      await expectError(
        context(
          request(['users@read'], { params: { userId: OTHER } }),
          'byParam',
        ),
        403,
        'ownership_denied',
      );
    });

    it('allows a foreign resource with the matching *_any', async () => {
      await expect(
        guard.canActivate(
          context(
            request(['users@read_any'], { params: { userId: OTHER } }),
            'byParam',
          ),
        ),
      ).resolves.toBe(true);
    });

    it('does not accept another *_any permission', async () => {
      await expectError(
        context(
          request(['users@update_any', 'users@delete_any'], {
            params: { userId: OTHER },
          }),
          'byParam',
        ),
        403,
        'ownership_denied',
      );
    });

    it('fails closed (503) when the declared param is missing', async () => {
      await expectError(
        context(request(['users@read_any']), 'byParam'),
        503,
        'service_unavailable',
      );
    });
  });

  describe('owner from a query param', () => {
    it('passes when the param is absent (handler scopes to the actor)', async () => {
      await expect(
        guard.canActivate(context(request([]), 'byQuery')),
      ).resolves.toBe(true);
    });

    it('allows the owner', async () => {
      await expect(
        guard.canActivate(
          context(request([], { query: { userId: ME } }), 'byQuery'),
        ),
      ).resolves.toBe(true);
    });

    it('denies a foreign owner without *_any', async () => {
      await expectError(
        context(request([], { query: { userId: OTHER } }), 'byQuery'),
        403,
        'ownership_denied',
      );
    });

    it('allows a foreign owner with *_any', async () => {
      await expect(
        guard.canActivate(
          context(
            request(['transformations@history_any'], {
              query: { userId: OTHER },
            }),
            'byQuery',
          ),
        ),
      ).resolves.toBe(true);
    });

    it('rejects a repeated param (?userId=a&userId=b) with 400', async () => {
      await expectError(
        context(request([], { query: { userId: [ME, OTHER] } }), 'byQuery'),
        400,
        'bad_request',
      );
    });
  });

  describe('owner from a resolver', () => {
    const item = { id: 'item', user_id: OTHER };

    it('allows the owner and exposes the loaded resource', async () => {
      resolver.resolve.mockResolvedValue({ ownerId: ME, resource: item });
      const req = request([]);
      await expect(guard.canActivate(context(req, 'byResolver'))).resolves.toBe(
        true,
      );
      expect(resolver.resolve).toHaveBeenCalledWith(req);
      expect(req.resource).toBe(item);
    });

    it('denies a foreign resource without *_any and does not expose it', async () => {
      resolver.resolve.mockResolvedValue({ ownerId: OTHER, resource: item });
      const req = request([]);
      await expectError(context(req, 'byResolver'), 403, 'ownership_denied');
      expect(req.resource).toBeUndefined();
    });

    it('allows a foreign resource with *_any', async () => {
      resolver.resolve.mockResolvedValue({ ownerId: OTHER, resource: item });
      const req = request(['transformations@download_any']);
      await expect(guard.canActivate(context(req, 'byResolver'))).resolves.toBe(
        true,
      );
      expect(req.resource).toBe(item);
    });

    it('answers 403 for a missing resource without *_any (no id enumeration)', async () => {
      resolver.resolve.mockResolvedValue(null);
      await expectError(
        context(request([]), 'byResolver'),
        403,
        'ownership_denied',
      );
    });

    it('lets a missing resource through with *_any so the handler answers 404', async () => {
      resolver.resolve.mockResolvedValue(null);
      const req = request(['transformations@download_any']);
      await expect(guard.canActivate(context(req, 'byResolver'))).resolves.toBe(
        true,
      );
      expect(req.resource).toBeUndefined();
    });
  });
});

describe('checkOwnership', () => {
  const req = (permissions?: string[]) =>
    ({
      user: { id: ME },
      permissions: permissions && new Set(permissions),
    }) as unknown as AuthRequest;

  it('allows the owner', () => {
    expect(() => checkOwnership(req([]), ME, 'users@read_any')).not.toThrow();
  });

  it('allows a foreign resource with *_any', () => {
    expect(() =>
      checkOwnership(req(['users@read_any']), OTHER, 'users@read_any'),
    ).not.toThrow();
  });

  it('denies a foreign resource without *_any', () => {
    expect(() =>
      checkOwnership(req(['users@read']), OTHER, 'users@read_any'),
    ).toThrow(HttpException);
  });

  it('denies when req.permissions is not set', () => {
    expect(() => checkOwnership(req(), OTHER, 'users@read_any')).toThrow(
      HttpException,
    );
  });
});
