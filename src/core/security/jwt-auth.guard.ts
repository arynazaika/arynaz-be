import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Reflector } from '@nestjs/core';
import { isUUID } from 'class-validator';

import { ConfigService } from '@/core/config/config.service';
import { UserStatus } from '@/modules/users/user.entity';
import { UsersService } from '@/modules/users/users.service';
import { AuthRequest } from '@/modules/auth/auth.types';
import { ACCESS_TTL_SECONDS } from '@/modules/auth/auth-cookies.service';
import { SessionsService } from '@/modules/auth/sessions/sessions.service';
import { ALLOWED_USER_STATUSES, IS_PUBLIC } from './decorators';
import { readMeta } from './read-meta';
import { AppException } from '../errors/app-exception';

interface AccessPayload {
  sub: unknown;
  sid: unknown;
  token_use: unknown;
  iat: unknown;
  exp: unknown;
}

const CLOCK_TOLERANCE_SECONDS = 5;

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly users: UsersService,
    private readonly sessions: SessionsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (readMeta<boolean>(this.reflector, IS_PUBLIC, context)) return true;

    const request = context.switchToHttp().getRequest<AuthRequest>();
    const invalidSession = () => new AppException('invalid_session', 401);

    const token = request.cookies?.access_token;
    if (!token) throw invalidSession();

    let payload: AccessPayload;
    try {
      payload = await this.jwt.verifyAsync<AccessPayload>(token, {
        secret: this.config.get('JWT_ACCESS_SECRET'),
        issuer: this.config.get('JWT_ISSUER'),
        audience: this.config.get('JWT_AUDIENCE'),
        algorithms: ['HS256'],
        // maxAge makes jsonwebtoken require iat and reject tokens older than the access TTL
        maxAge: ACCESS_TTL_SECONDS,
        clockTolerance: CLOCK_TOLERANCE_SECONDS,
      });
    } catch {
      throw invalidSession();
    }
    if (!this.hasValidClaims(payload)) throw invalidSession();

    const user = await this.users.findById(payload.sub);
    const allowed = readMeta<UserStatus[]>(
      this.reflector,
      ALLOWED_USER_STATUSES,
      context,
    ) ?? [UserStatus.Active];
    if (!user || !allowed.includes(user.status)) throw invalidSession();

    if (!(await this.sessions.isLive(payload.sid, user.id))) {
      throw invalidSession();
    }

    request.user = user;
    request.sessionId = payload.sid;
    return true;
  }

  /** jsonwebtoken checks exp only when present and never rejects iat from the future */
  private hasValidClaims(payload: AccessPayload): payload is AccessPayload & {
    sub: string;
    sid: string;
    iat: number;
    exp: number;
  } {
    const now = Math.floor(Date.now() / 1000);
    return (
      payload.token_use === 'access' &&
      typeof payload.sub === 'string' &&
      isUUID(payload.sub) &&
      typeof payload.sid === 'string' &&
      isUUID(payload.sid) &&
      typeof payload.iat === 'number' &&
      typeof payload.exp === 'number' &&
      payload.iat <= now + CLOCK_TOLERANCE_SECONDS &&
      payload.exp > payload.iat
    );
  }
}
