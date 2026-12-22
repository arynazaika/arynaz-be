import { Injectable } from '@nestjs/common';
import type { FastifyReply } from 'fastify';

export const ACCESS_TTL_SECONDS = 15 * 60; // 15 mins
export const REFRESH_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

const REFRESH_PATH = '/auth';
const LEGACY_REFRESH_PATH = '/auth/refresh';

export interface AuthTokens {
  accessToken: string;
  /** Missing when only the access token was renewed */
  refresh?: { token: string; maxAgeSeconds: number };
}

@Injectable()
export class AuthCookies {
  set(reply: FastifyReply, tokens: AuthTokens) {
    reply.setCookie('access_token', tokens.accessToken, {
      ...this.options('/'),
      maxAge: ACCESS_TTL_SECONDS,
    });
    if (!tokens.refresh) return;

    // Browsers send the cookie with the longer path first, so a leftover one
    // would hide the new token from /auth/refresh
    reply.clearCookie('refresh_token', this.options(LEGACY_REFRESH_PATH));
    reply.setCookie('refresh_token', tokens.refresh.token, {
      ...this.options(REFRESH_PATH),
      maxAge: tokens.refresh.maxAgeSeconds,
    });
  }

  clear(reply: FastifyReply) {
    reply.clearCookie('access_token', this.options('/'));
    reply.clearCookie('refresh_token', this.options(REFRESH_PATH));
    reply.clearCookie('refresh_token', this.options(LEGACY_REFRESH_PATH));
  }

  private options(path: string) {
    return {
      httpOnly: true,
      secure: true,
      sameSite: 'strict' as const,
      path,
    };
  }
}
