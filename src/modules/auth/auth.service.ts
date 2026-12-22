import {
  Injectable,
  OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { isUUID } from 'class-validator';
import { DataSource } from 'typeorm';

import { ConfigService } from '@/core/config/config.service';
import { User, UserStatus } from '@/modules/users/user.entity';
import { UsersService } from '@/modules/users/users.service';

import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { ACCESS_TTL_SECONDS, AuthTokens } from './auth-cookies.service';
import { AppException } from '@/core/errors/app-exception';
import { assignDefaultRole, isUniqueViolation } from '@/core/db/pg-errors';
import { randomUUID } from 'crypto';
import { Mailer } from '@/core/mailer/mailer';
import { RateLimitService } from '@/core/rate-limit/rate-limit.service';
import {
  ChallengeResponse,
  ChallengeService,
  Method,
} from './challenges/challenge.service';
import {
  SessionGrant,
  SessionsService,
  VerifiedUser,
} from './sessions/sessions.service';
import { SessionRevokedReason } from './sessions/user-session.entity';

export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_FAILURE_WINDOW_MS = 15 * 60_000; // 15 minutes

/**
 * What register() produced. The controller turns it into
 * 201 + Safe Profile (active) or 202 + challenge (pending).
 */
export type RegisterResult =
  | { status: 'active'; user: User }
  | { status: 'pending'; challenge: ChallengeResponse };

interface RefreshClaims {
  sub: string;
  sid: string;
  jti: string;
}

@Injectable()
export class AuthService implements OnModuleInit {
  private dummyHash: string;

  constructor(
    private readonly users: UsersService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly dataSource: DataSource,
    private readonly challenges: ChallengeService,
    private readonly mailer: Mailer,
    private readonly limits: RateLimitService,
    private readonly sessions: SessionsService,
  ) {}

  async onModuleInit() {
    this.dummyHash = await argon2.hash('timing-equalizer-dummy-password');
  }

  async register(dto: RegisterDto): Promise<RegisterResult> {
    const passwordHash = await argon2.hash(dto.password);

    const confirmationEnabled =
      String(this.config.get('REGISTRATION_EMAIL_CONFIRMATION_ENABLED')) ===
      'true';

    if (!confirmationEnabled) {
      const user = await this.registerActive(dto.email, passwordHash);
      return { status: 'active', user };
    }
    const challenge = await this.registerPending(dto.email, passwordHash);
    return { status: 'pending', challenge };
  }

  /**
   * Confirmation OFF: the user is active right away.
   * "Create user" and "give the default role" happen in ONE transaction:
   * either both are saved or neither.
   */
  private async registerActive(
    email: string,
    passwordHash: string,
  ): Promise<User> {
    try {
      return await this.dataSource.transaction(async (em) => {
        const repo = em.getRepository(User);
        const user = await repo.save(
          repo.create({ email, passwordHash, status: UserStatus.Active }),
        );
        await assignDefaultRole(em, user.id);
        return user;
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new AppException('conflict', 409);
      throw e;
    }
  }

  async login(dto: LoginDto, ip: string): Promise<User> {
    const failKey = `login-fail:${dto.email}:${ip}`;
    if ((await this.limits.peek(failKey)) >= LOGIN_MAX_FAILURES) {
      throw new AppException('rate_limit_exceeded', 429);
    }

    const user = await this.users.findByEmail(dto.email);

    const passwordOk = await argon2.verify(
      user?.passwordHash ?? this.dummyHash,
      dto.password,
    );

    if (!user || !passwordOk || user.status !== UserStatus.Active) {
      await this.limits.hit(failKey, LOGIN_FAILURE_WINDOW_MS);
      throw new UnauthorizedException({ code: 'invalid_credentials' });
    }

    return user;
  }

  loginConfirmationEnabled(): boolean {
    return (
      String(this.config.get('LOGIN_EMAIL_CONFIRMATION_ENABLED')) === 'true'
    );
  }

  /**
   * Second step of login: after the password was accepted, email a code/link.
   * A new login replaces the previous unconfirmed challenge ('replaced').
   * The email is sent after commit, so a rolled-back code is never mailed.
   */
  startLoginChallenge(user: User): Promise<ChallengeResponse> {
    const method = (this.config.get('LOGIN_CONFIRMATION_METHOD') ??
      'otp') as Method;
    return this.challenges.create(
      'login_challenges',
      user.id,
      user.email,
      method,
      'login',
      (em) => this.sessions.lockVerifiedUser(em, user),
    );
  }

  async confirmLogin(attemptId: string, secret: string): Promise<User> {
    let user: User | null = null as User | null;
    await this.challenges.verify('login_challenges', attemptId, secret, {
      requiredStatus: UserStatus.Active,
      // Read while the code is still locked: a password change after this
      // point leaves us with the old hash, and issueTokens() rejects it
      onConfirmed: async (em, userId) => {
        user = await em.findOneBy(User, { id: userId });
      },
    });

    if (!user || user.status !== UserStatus.Active) {
      throw new AppException('bad_request', 400);
    }
    return user;
  }

  async issueTokens(user: VerifiedUser): Promise<AuthTokens> {
    return this.signTokens(await this.sessions.create(user));
  }

  async refreshTokens(token: string | undefined): Promise<AuthTokens> {
    const claims = await this.readRefreshToken(token);
    if (!claims) throw new AppException('invalid_session', 401);

    return this.signTokens(
      await this.sessions.rotate(claims.sid, claims.sub, claims.jti),
    );
  }

  async logout(token: string | undefined): Promise<void> {
    const claims = await this.readRefreshToken(token);

    if (claims) {
      await this.sessions.revoke(claims.sid, SessionRevokedReason.Logout);
    }
  }

  private async signTokens(grant: SessionGrant): Promise<AuthTokens> {
    const common = {
      issuer: this.config.get('JWT_ISSUER'),
      audience: this.config.get('JWT_AUDIENCE'),
      algorithm: 'HS256' as const,
    };
    const claims = { sub: grant.userId, sid: grant.sessionId };

    const accessToken = await this.jwt.signAsync(
      { ...claims, token_use: 'access' },
      {
        ...common,
        secret: this.config.get('JWT_ACCESS_SECRET'),
        expiresIn: ACCESS_TTL_SECONDS,
      },
    );
    if (!grant.refresh) return { accessToken };

    const { jti, expiresInSeconds } = grant.refresh;
    const refreshToken = await this.jwt.signAsync(
      { ...claims, jti, token_use: 'refresh' },
      {
        ...common,
        secret: this.config.get('JWT_REFRESH_SECRET'),
        expiresIn: expiresInSeconds,
      },
    );

    return {
      accessToken,
      refresh: { token: refreshToken, maxAgeSeconds: expiresInSeconds },
    };
  }

  private async readRefreshToken(
    token: string | undefined,
  ): Promise<RefreshClaims | null> {
    if (!token) return null;

    let payload: Record<string, unknown>;
    try {
      payload = await this.jwt.verifyAsync<Record<string, unknown>>(token, {
        secret: this.config.get('JWT_REFRESH_SECRET'),
        issuer: this.config.get('JWT_ISSUER'),
        audience: this.config.get('JWT_AUDIENCE'),
        algorithms: ['HS256'],
      });
    } catch {
      return null;
    }

    const { sub, sid, jti, token_use } = payload;
    if (token_use !== 'refresh') return null;
    if (!isUUID(sub) || !isUUID(sid) || !isUUID(jti)) return null;
    return { sub, sid, jti } as RefreshClaims;
  }

  /**
   * Confirmation ON: user is `pending` until they confirm the email.
   *
   * The response looks THE SAME whether the email is free or taken
   * (202 + attemptId), so nobody can probe which emails are registered.
   * The real owner of a taken email gets a "someone tried to register" letter.
   */
  private async registerPending(
    email: string,
    passwordHash: string,
  ): Promise<ChallengeResponse> {
    const method = this.registrationMethod();

    // At most 1 email per 60 s per address. The key is set for ANY email,
    // so a 429 says nothing about whether the address exists.
    const mailKey = `register-mail:${email}`;
    if ((await this.limits.peek(mailKey)) >= 1) {
      throw new AppException('rate_limit_exceeded', 429);
    }
    await this.limits.hit(mailKey, 60_000);

    let outcome:
      | { kind: 'taken' }
      | { kind: 'created'; attemptId: string; secret: string };

    try {
      outcome = await this.dataSource.transaction(async (em) => {
        const repo = em.getRepository(User);
        // Lock the row (if any) so a parallel request waits for us
        const existing = await repo.findOne({
          where: { email },
          lock: { mode: 'pessimistic_write' },
        });

        if (existing && existing.status !== UserStatus.Pending) {
          return { kind: 'taken' as const };
        }

        let userId: string;
        if (existing) {
          // Re-registering a not-yet-confirmed email: the latest password wins,
          // the old code stops working.
          await repo.update(existing.id, { passwordHash });
          await this.challenges.retireActive(
            em,
            'registration_challenges',
            existing.id,
            'replaced',
          );
          userId = existing.id;
        } else {
          const user = await repo.save(
            repo.create({ email, passwordHash, status: UserStatus.Pending }),
          );
          userId = user.id;
        }

        const { attemptId, secret } = await this.challenges.insert(
          em,
          'registration_challenges',
          userId,
          method,
        );
        return { kind: 'created' as const, attemptId, secret };
      });
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      outcome = { kind: 'taken' }; // a parallel registration got there first
    }

    // Everything below runs AFTER commit: we never email a code
    // that might still be rolled back.
    if (outcome.kind === 'taken') {
      await this.mailer.send(
        email,
        'Registration attempt',
        'Someone tried to register with this email, but an account already exists. ' +
          'If it was you, just sign in. If not, you can ignore this email.',
      );
      // Fake attemptId: it is not in the DB, so confirming it always gives 400
      const fakeId = randomUUID();
      await this.startResendWindow(fakeId);
      return this.challenges.toResponse(fakeId, method);
    }

    await this.startResendWindow(outcome.attemptId);
    await this.challenges.sendEmail(
      email,
      method,
      outcome.attemptId,
      outcome.secret,
    );
    return this.challenges.toResponse(outcome.attemptId, method);
  }

  /**
   * POST /auth/register/confirm.
   * In ONE transaction: the code is consumed, the user goes pending → active
   * and gets the default role. If anything fails, all three roll back and
   * the user can try the same code again.
   */
  async confirmRegistration(attemptId: string, secret: string): Promise<User> {
    const userId = await this.challenges.verify(
      'registration_challenges',
      attemptId,
      secret,
      {
        requiredStatus: UserStatus.Pending,
        onConfirmed: async (em, id) => {
          await em
            .getRepository(User)
            .update(id, { status: UserStatus.Active });
          await assignDefaultRole(em, id);
        },
      },
    );

    const user = await this.users.findById(userId);
    if (!user) throw new AppException('bad_request', 400);
    return user;
  }

  /**
   * POST /auth/register/resend.
   *
   * Same idea as registerPending: the answer must not reveal whether the
   * attemptId is real. So:
   *  - the 60 s window is checked BEFORE looking anything up, and it was armed
   *    for real and fake ids alike → both get 429 if asked too soon;
   *  - an attempt that can't be resent gets a 202 with a new FAKE id,
   *    exactly like a real one.
   */
  async resendRegistration(attemptId: string): Promise<ChallengeResponse> {
    if ((await this.limits.peek(this.resendKey(attemptId))) >= 1) {
      throw new AppException('rate_limit_exceeded', 429);
    }

    const next = await this.challenges.reissue(
      'registration_challenges',
      attemptId,
      UserStatus.Pending,
    );

    if (!next) {
      const fakeId = randomUUID();
      await this.startResendWindow(fakeId);
      return this.challenges.toResponse(fakeId, this.registrationMethod());
    }

    // After commit, as everywhere: never email a code that could roll back.
    // If SMTP fails here (503), the user can resend again in 60 s.
    await this.startResendWindow(next.attemptId);
    await this.challenges.sendEmail(
      next.email,
      next.method,
      next.attemptId,
      next.secret,
    );
    return this.challenges.toResponse(next.attemptId, next.method);
  }

  private registrationMethod(): Method {
    return (this.config.get('REGISTRATION_CONFIRMATION_METHOD') ??
      'otp') as Method;
  }

  private resendKey(attemptId: string) {
    return `register-resend:${attemptId}`;
  }

  /** "This attemptId can be resent no earlier than 60 s from now." */
  private startResendWindow(attemptId: string) {
    return this.limits.hit(this.resendKey(attemptId), 60_000);
  }
}
