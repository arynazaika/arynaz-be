import { ExecutionContext, HttpException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';

import { ConfigService } from '@/core/config/config.service';
import { UserStatus } from '@/modules/users/user.entity';
import { UsersService } from '@/modules/users/users.service';
import { AuthRequest } from '@/modules/auth/auth.types';
import { SessionsService } from '@/modules/auth/sessions/sessions.service';
import { Public } from './decorators';
import { JwtAuthGuard } from './jwt-auth.guard';

const ENV: Record<string, string> = {
  JWT_ACCESS_SECRET: 'access-secret-access-secret-access-secret',
  JWT_REFRESH_SECRET: 'refresh-secret-refresh-secret-refresh-secret',
  JWT_ISSUER: 'test-issuer',
  JWT_AUDIENCE: 'test-audience',
};
const USER_ID = '11111111-1111-4111-8111-111111111111';
const SESSION_ID = '33333333-3333-4333-8333-333333333333';

class TestController {
  @Public()
  open() {}

  closed() {}
}

const now = () => Math.floor(Date.now() / 1000);

describe('JwtAuthGuard', () => {
  const jwt = new JwtService();
  const config = { get: (key: string) => ENV[key] } as ConfigService;
  let users: { findById: jest.Mock };
  let sessions: { isLive: jest.Mock };
  let guard: JwtAuthGuard;

  /**
   * Valid access token. A claim set to undefined is omitted;
   * passing `exp` (even undefined) turns off the default expiresIn.
   */
  const sign = (
    claims: Record<string, unknown> = {},
    options: Parameters<JwtService['sign']>[1] = {},
  ) =>
    jwt.sign(
      Object.fromEntries(
        Object.entries({
          sub: USER_ID,
          sid: SESSION_ID,
          token_use: 'access',
          ...claims,
        }).filter(([, value]) => value !== undefined),
      ),
      {
        secret: ENV.JWT_ACCESS_SECRET,
        algorithm: 'HS256',
        issuer: ENV.JWT_ISSUER,
        audience: ENV.JWT_AUDIENCE,
        ...('exp' in claims ? {} : { expiresIn: 900 }),
        ...options,
      },
    );

  const context = (
    req: Partial<AuthRequest>,
    handler: keyof TestController = 'closed',
  ) =>
    ({
      getHandler: () => TestController.prototype[handler],
      getClass: () => TestController,
      switchToHttp: () => ({ getRequest: () => req }),
    }) as unknown as ExecutionContext;

  const withCookie = (token: string) =>
    ({ cookies: { access_token: token }, headers: {} }) as Partial<AuthRequest>;

  const expectInvalidSession = async (req: Partial<AuthRequest>) => {
    const error = await guard
      .canActivate(context(req))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(401);
    expect((error as HttpException).getResponse()).toMatchObject({
      code: 'invalid_session',
    });
  };

  beforeEach(() => {
    users = {
      findById: jest
        .fn()
        .mockResolvedValue({ id: USER_ID, status: UserStatus.Active }),
    };
    sessions = { isLive: jest.fn().mockResolvedValue(true) };
    guard = new JwtAuthGuard(
      new Reflector(),
      jwt,
      config,
      users as unknown as UsersService,
      sessions as unknown as SessionsService,
    );
  });

  it('skips @Public routes without a cookie', async () => {
    await expect(guard.canActivate(context({}, 'open'))).resolves.toBe(true);
    expect(users.findById).not.toHaveBeenCalled();
  });

  it('accepts a valid token and puts the user into req.user', async () => {
    const req = withCookie(sign());
    await expect(guard.canActivate(context(req))).resolves.toBe(true);
    expect(users.findById).toHaveBeenCalledWith(USER_ID);
    expect(req.user).toMatchObject({ id: USER_ID });
    expect(req.sessionId).toBe(SESSION_ID);
  });

  describe('stage 1: token extraction', () => {
    it('rejects a request without the access_token cookie', async () => {
      await expectInvalidSession({ cookies: {}, headers: {} });
    });

    it('ignores a token sent in the Authorization header', async () => {
      await expectInvalidSession({
        cookies: {},
        headers: { authorization: `Bearer ${sign()}` },
      });
    });
  });

  describe('stage 1: cryptographic and claim validation', () => {
    it.each([
      ['a wrong secret', () => sign({}, { secret: 'x'.repeat(40) })],
      [
        'the refresh secret',
        () => sign({}, { secret: ENV.JWT_REFRESH_SECRET }),
      ],
      ['another algorithm (HS512)', () => sign({}, { algorithm: 'HS512' })],
      ['a wrong issuer', () => sign({}, { issuer: 'evil' })],
      ['a wrong audience', () => sign({}, { audience: 'evil' })],
      ['token_use = refresh', () => sign({ token_use: 'refresh' })],
      ['no token_use', () => sign({ token_use: undefined })],
      ['an expired exp', () => sign({ iat: now() - 1000, exp: now() - 100 })],
      [
        'iat older than the access TTL (exp still in the future)',
        () => sign({ iat: now() - 1000, exp: now() + 1000 }),
      ],
      ['no exp', () => sign({ exp: undefined })],
      ['no iat', () => sign({}, { noTimestamp: true })],
      ['iat in the future', () => sign({ iat: now() + 60, exp: now() + 900 })],
      ['exp not after iat', () => sign({ iat: now(), exp: now() })],
      ['a non-UUID sub', () => sign({ sub: 'not-a-uuid' })],
      ['a non-string sub', () => sign({ sub: 42 })],
      ['no sid', () => sign({ sid: undefined })],
      ['a non-UUID sid', () => sign({ sid: 'not-a-uuid' })],
    ])('rejects a token with %s', async (_name, token) => {
      await expectInvalidSession(withCookie(token()));
      expect(users.findById).not.toHaveBeenCalled();
    });

    it('rejects an unsigned token (alg = none)', async () => {
      const encode = (part: object) =>
        Buffer.from(JSON.stringify(part)).toString('base64url');
      const unsigned = `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
        sub: USER_ID,
        token_use: 'access',
        iss: ENV.JWT_ISSUER,
        aud: ENV.JWT_AUDIENCE,
        iat: now(),
        exp: now() + 900,
      })}.`;
      await expectInvalidSession(withCookie(unsigned));
    });

    it('rejects a tampered payload', async () => {
      const [header, , signature] = sign().split('.');
      const payload = Buffer.from(
        JSON.stringify({
          sub: '22222222-2222-4222-8222-222222222222',
          token_use: 'access',
          iss: ENV.JWT_ISSUER,
          aud: ENV.JWT_AUDIENCE,
          iat: now(),
          exp: now() + 900,
        }),
      ).toString('base64url');
      await expectInvalidSession(
        withCookie(`${header}.${payload}.${signature}`),
      );
    });

    it('rejects garbage in the cookie', async () => {
      await expectInvalidSession(withCookie('not.a.jwt'));
    });
  });

  it('rejects a valid token whose session was revoked or expired', async () => {
    sessions.isLive.mockResolvedValue(false);
    const req = withCookie(sign());
    await expectInvalidSession(req);
    expect(sessions.isLive).toHaveBeenCalledWith(SESSION_ID, USER_ID);
    expect(req.user).toBeUndefined();
  });

  describe('stage 2: subject existence and status', () => {
    it('rejects a token of a non-existent user', async () => {
      users.findById.mockResolvedValue(null);
      await expectInvalidSession(withCookie(sign()));
    });

    it.each([
      UserStatus.Pending,
      UserStatus.Blocked,
      UserStatus.Deleting,
      UserStatus.Deleted,
    ])('rejects a user with status %s', async (status) => {
      users.findById.mockResolvedValue({ id: USER_ID, status });
      const req = withCookie(sign());
      await expectInvalidSession(req);
      expect(req.user).toBeUndefined();
    });
  });
});
