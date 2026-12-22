import fastifyCookie from '@fastify/cookie';
import { Controller, Get, Param, Patch, Post, Req } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';

import { ConfigService } from '@/core/config/config.service';
import { AllExceptionsFilter } from '@/core/errors/all-exceptions.filter';
import type { AuthRequest } from '@/modules/auth/auth.types';
import { SessionsService } from '@/modules/auth/sessions/sessions.service';
import {
  PolicySnapshot,
  PolicySnapshotService,
} from '@/modules/rbac/policy-snapshot.service';
import { UserStatus } from '@/modules/users/user.entity';
import { UsersService } from '@/modules/users/users.service';
import {
  NoOwnership,
  Ownership,
  Public,
  RequirePermission,
} from './decorators';
import { SECURITY_GUARDS } from './security-guards';

/**
 * End-to-end check of the unified security chain over HTTP, with the same
 * guard list and order as AppModule. DB-backed services are stubbed.
 */

const ENV: Record<string, string> = {
  JWT_ACCESS_SECRET: 'access-secret-access-secret-access-secret',
  JWT_ISSUER: 'test-issuer',
  JWT_AUDIENCE: 'test-audience',
  CORS_ALLOWED_ORIGINS: 'https://app.example.com',
};
const API_HOST = 'api.example.com';
const FRONTEND = 'https://app.example.com';
const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const SESSION = '33333333-3333-4333-8333-333333333333';

const reached = jest.fn();

@Controller('t')
class ChainController {
  @Public()
  @Post('public')
  open() {
    reached('public');
    return { ok: true };
  }

  @Get('users/:userId')
  @RequirePermission('users', 'read')
  @Ownership('users@read_any', { param: 'userId' })
  read(@Param('userId') userId: string, @Req() req: AuthRequest) {
    reached('read', userId, req.user?.id);
    return { ok: true };
  }

  @Patch('users/:userId')
  @RequirePermission('users', 'update')
  @Ownership('users@update_any', { param: 'userId' })
  update() {
    reached('update');
    return { ok: true };
  }

  @Post('admin')
  @RequirePermission('rbac', 'manage')
  @NoOwnership()
  admin() {
    reached('admin');
    return { ok: true };
  }
}

describe('Unified security chain (HTTP)', () => {
  let app: NestFastifyApplication;
  let jwt: JwtService;
  const users = { findById: jest.fn() };
  const sessions = { isLive: jest.fn() };
  const policy = { getFresh: jest.fn(), permissionsOf: jest.fn() };
  let granted: string[];

  const token = (sub = ME) =>
    jwt.sign(
      { sub, sid: SESSION, token_use: 'access' },
      {
        secret: ENV.JWT_ACCESS_SECRET,
        algorithm: 'HS256',
        issuer: ENV.JWT_ISSUER,
        audience: ENV.JWT_AUDIENCE,
        expiresIn: 900,
      },
    );

  /** Browser-like request from the whitelisted frontend on another origin */
  const crossOrigin = { origin: FRONTEND, 'sec-fetch-site': 'same-site' };
  const csrf = { ...crossOrigin, 'x-csrf-protection': '1' };

  const call = async (
    method: 'GET' | 'POST' | 'PATCH',
    url: string,
    {
      cookie = token(),
      headers = {},
    }: { cookie?: string | null; headers?: Record<string, string> } = {},
  ) => {
    const res = await app.inject({
      method,
      url,
      headers: {
        host: API_HOST,
        ...(cookie ? { cookie: `access_token=${cookie}` } : {}),
        ...headers,
      },
    });
    return { status: res.statusCode, code: res.json<{ code?: string }>().code };
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [JwtModule.register({})],
      controllers: [ChainController],
      providers: [
        ...SECURITY_GUARDS.map((useClass) => ({
          provide: APP_GUARD,
          useClass,
        })),
        { provide: ConfigService, useValue: { get: (k: string) => ENV[k] } },
        { provide: UsersService, useValue: users },
        { provide: SessionsService, useValue: sessions },
        { provide: PolicySnapshotService, useValue: policy },
      ],
    }).compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter({ trustProxy: true }),
    );
    await app.register(fastifyCookie);
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    jwt = app.get(JwtService);
  });

  afterAll(() => app.close());

  beforeEach(() => {
    jest.clearAllMocks();
    granted = ['users@read', 'users@update', 'rbac@manage'];
    users.findById.mockImplementation((id: string) =>
      Promise.resolve({ id, status: UserStatus.Active }),
    );
    sessions.isLive.mockResolvedValue(true);
    policy.getFresh.mockImplementation(() =>
      Promise.resolve({ version: 1, permissionsByUser: new Map() }),
    );
    policy.permissionsOf.mockImplementation(
      (_s: PolicySnapshot, userId: string) =>
        new Set(userId === ME ? granted : []),
    );
  });

  describe('happy path', () => {
    it('runs the handler after all five stages', async () => {
      await expect(call('GET', `/t/users/${ME}`)).resolves.toEqual({
        status: 200,
        code: undefined,
      });
      expect(reached).toHaveBeenCalledWith('read', ME, ME);
    });

    it('lets a whitelisted cross-origin mutation with the CSRF header through', async () => {
      const res = await call('PATCH', `/t/users/${ME}`, { headers: csrf });
      expect(res.status).toBe(200);
      expect(reached).toHaveBeenCalledWith('update');
    });

    it('lets a same-origin mutation through without the CSRF header', async () => {
      const res = await call('PATCH', `/t/users/${ME}`, {
        headers: { origin: `http://${API_HOST}` },
      });
      expect(res.status).toBe(200);
    });

    it('skips the whole chain for @Public routes', async () => {
      const res = await call('POST', '/t/public', { cookie: null });
      expect(res.status).toBe(201);
      expect(users.findById).not.toHaveBeenCalled();
      expect(policy.getFresh).not.toHaveBeenCalled();
    });
  });

  describe('each stage stops the request before the handler', () => {
    it('stage 1: no cookie → 401', async () => {
      await expect(
        call('GET', `/t/users/${ME}`, { cookie: null }),
      ).resolves.toEqual({ status: 401, code: 'invalid_session' });
    });

    it('stage 1: token only in Authorization header → 401', async () => {
      await expect(
        call('GET', `/t/users/${ME}`, {
          cookie: null,
          headers: { authorization: `Bearer ${token()}` },
        }),
      ).resolves.toEqual({ status: 401, code: 'invalid_session' });
    });

    it.each([
      UserStatus.Pending,
      UserStatus.Blocked,
      UserStatus.Deleting,
      UserStatus.Deleted,
    ])('stage 2: user with status %s → 401', async (status) => {
      users.findById.mockResolvedValue({ id: ME, status });
      await expect(call('GET', `/t/users/${ME}`)).resolves.toEqual({
        status: 401,
        code: 'invalid_session',
      });
    });

    it('stage 2: revoked session → 401', async () => {
      sessions.isLive.mockResolvedValue(false);
      await expect(call('GET', `/t/users/${ME}`)).resolves.toEqual({
        status: 401,
        code: 'invalid_session',
      });
    });

    it('stage 3: cross-origin mutation without the CSRF header → 403', async () => {
      await expect(
        call('PATCH', `/t/users/${ME}`, { headers: crossOrigin }),
      ).resolves.toEqual({ status: 403, code: 'csrf_rejected' });
    });

    it('stage 3: foreign Origin → 403 even with the header', async () => {
      await expect(
        call('PATCH', `/t/users/${ME}`, {
          headers: { origin: 'https://evil.com', 'x-csrf-protection': '1' },
        }),
      ).resolves.toEqual({ status: 403, code: 'csrf_rejected' });
    });

    it('stage 4: missing permission@action → 403', async () => {
      granted = ['users@read'];
      await expect(
        call('PATCH', `/t/users/${ME}`, { headers: csrf }),
      ).resolves.toEqual({ status: 403, code: 'permission_denied' });
    });

    it('stage 5: foreign resource without *_any → 403', async () => {
      await expect(call('GET', `/t/users/${OTHER}`)).resolves.toEqual({
        status: 403,
        code: 'ownership_denied',
      });
    });

    it('stage 5: foreign resource with *_any → 200', async () => {
      granted = ['users@read', 'users@read_any'];
      const res = await call('GET', `/t/users/${OTHER}`);
      expect(res.status).toBe(200);
      expect(reached).toHaveBeenCalledWith('read', OTHER, ME);
    });

    afterEach(() => {
      if (expect.getState().currentTestName?.includes('→ 200')) return;
      expect(reached).not.toHaveBeenCalled();
    });
  });

  describe('stage order: JWT → status → CSRF → RBAC → ownership', () => {
    const everythingWrong = {
      origin: 'https://evil.com',
      'sec-fetch-site': 'cross-site',
    };

    it('JWT is checked before CSRF', async () => {
      await expect(
        call('POST', '/t/admin', { cookie: null, headers: everythingWrong }),
      ).resolves.toEqual({ status: 401, code: 'invalid_session' });
    });

    it('subject status is checked before CSRF', async () => {
      users.findById.mockResolvedValue({ id: ME, status: UserStatus.Blocked });
      await expect(
        call('POST', '/t/admin', { headers: everythingWrong }),
      ).resolves.toEqual({ status: 401, code: 'invalid_session' });
    });

    it('CSRF is checked before RBAC (snapshot is not even consulted)', async () => {
      granted = [];
      await expect(
        call('POST', '/t/admin', { headers: everythingWrong }),
      ).resolves.toEqual({ status: 403, code: 'csrf_rejected' });
      expect(policy.getFresh).not.toHaveBeenCalled();
    });

    it('RBAC is checked before ownership', async () => {
      granted = [];
      await expect(call('GET', `/t/users/${OTHER}`)).resolves.toEqual({
        status: 403,
        code: 'permission_denied',
      });
    });

    it('SECURITY_GUARDS keeps the order required by the spec', () => {
      expect(SECURITY_GUARDS.map((g) => g.name)).toEqual([
        'JwtAuthGuard',
        'CsrfGuard',
        'PermissionGuard',
        'OwnershipGuard',
      ]);
    });
  });
});
