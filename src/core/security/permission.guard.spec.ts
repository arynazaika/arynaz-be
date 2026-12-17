import { ExecutionContext, HttpException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { AuthRequest } from '@/modules/auth/auth.types';
import {
  PolicySnapshot,
  PolicySnapshotService,
} from '@/modules/rbac/policy-snapshot.service';
import { Public, RequirePermission } from './decorators';
import { PermissionGuard } from './permission.guard';

const USER_ID = '11111111-1111-4111-8111-111111111111';

class TestController {
  @Public()
  open() {}

  @RequirePermission('users', 'read')
  read() {}

  undeclared() {}
}

@RequirePermission('rbac', 'manage')
class ClassLevelController {
  anything() {}
}

describe('PermissionGuard', () => {
  let snapshot: PolicySnapshot;
  let policy: { getFresh: jest.Mock; permissionsOf: jest.Mock };
  let guard: PermissionGuard;

  const context = (
    req: Partial<AuthRequest>,
    cls: { prototype: object } = TestController,
    handler = 'read',
  ) =>
    ({
      getHandler: () => (cls.prototype as Record<string, unknown>)[handler],
      getClass: () => cls,
      switchToHttp: () => ({ getRequest: () => req }),
    }) as unknown as ExecutionContext;

  const authed = (): Partial<AuthRequest> =>
    ({ user: { id: USER_ID } }) as Partial<AuthRequest>;

  const grant = (...permissions: string[]) => {
    snapshot = {
      version: 1,
      permissionsByUser: new Map([[USER_ID, new Set(permissions)]]),
    };
  };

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
    grant();
    policy = {
      getFresh: jest.fn(() => Promise.resolve(snapshot)),
      permissionsOf: jest.fn(
        (s: PolicySnapshot, userId: string) =>
          s.permissionsByUser.get(userId) ?? new Set(),
      ),
    };
    guard = new PermissionGuard(
      new Reflector(),
      policy as unknown as PolicySnapshotService,
    );
  });

  it('skips @Public routes', async () => {
    await expect(
      guard.canActivate(context({}, TestController, 'open')),
    ).resolves.toBe(true);
    expect(policy.getFresh).not.toHaveBeenCalled();
  });

  it('fails closed (503) on a route without @RequirePermission', async () => {
    grant('users@read');
    await expectError(
      context(authed(), TestController, 'undeclared'),
      503,
      'service_unavailable',
    );
  });

  it('rejects a request without an authenticated user', async () => {
    await expectError(context({}), 401, 'invalid_session');
  });

  it('allows a user that has permission@action and exposes the permission set', async () => {
    grant('users@read', 'users@read_any');
    const req = authed();
    await expect(guard.canActivate(context(req))).resolves.toBe(true);
    expect(req.permissions).toEqual(new Set(['users@read', 'users@read_any']));
  });

  it('denies a user without the required permission', async () => {
    grant('users@update');
    await expectError(context(authed()), 403, 'permission_denied');
  });

  it('does not treat *_any as the base action', async () => {
    grant('users@read_any');
    await expectError(context(authed()), 403, 'permission_denied');
  });

  it('denies a user that is absent from the snapshot', async () => {
    snapshot = { version: 1, permissionsByUser: new Map() };
    await expectError(context(authed()), 403, 'permission_denied');
  });

  it('applies a class-level @RequirePermission', async () => {
    grant('rbac@manage');
    await expect(
      guard.canActivate(context(authed(), ClassLevelController, 'anything')),
    ).resolves.toBe(true);

    grant('users@read');
    await expectError(
      context(authed(), ClassLevelController, 'anything'),
      403,
      'permission_denied',
    );
  });

  it('checks against the snapshot returned by getFresh on every request', async () => {
    grant('users@read');
    await expect(guard.canActivate(context(authed()))).resolves.toBe(true);

    grant(); // role revoked → a new snapshot version
    await expectError(context(authed()), 403, 'permission_denied');
    expect(policy.getFresh).toHaveBeenCalledTimes(2);
  });

  it('fails closed (503) when the snapshot is unavailable', async () => {
    policy.getFresh.mockRejectedValue(new Error('db down'));
    await expectError(context(authed()), 503, 'authorization_unavailable');
  });
});
