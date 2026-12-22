import { Injectable } from '@nestjs/common';
import * as argon2 from 'argon2';

import { AppException } from '@/core/errors/app-exception';
import { RateLimitService } from '@/core/rate-limit/rate-limit.service';

import { User } from './user.entity';

export const PASSWORD_CHECK_MAX = 5;
export const PASSWORD_CHECK_WINDOW_MS = 15 * 60_000; // 15 minutes

/** Asks a signed-in user for the password again before a sensitive change */
@Injectable()
export class PasswordCheckService {
  constructor(private readonly limits: RateLimitService) {}

  async verify(
    user: User,
    sessionId: string,
    password: string | undefined,
  ): Promise<void> {
    if (!password) throw new AppException('bad_request', 400);

    // Counted per session, not per user: otherwise a thief could use up the
    // attempts and keep the owner from changing the password. Counted before
    // the check, so parallel guesses cannot slip under the limit.
    const { hits } = await this.limits.hit(
      `password-check:${sessionId}`,
      PASSWORD_CHECK_WINDOW_MS,
    );
    if (hits > PASSWORD_CHECK_MAX) {
      throw new AppException('rate_limit_exceeded', 429);
    }

    // 403, not 401: the session is fine and the client must not refresh it
    if (!(await argon2.verify(user.passwordHash, password))) {
      throw new AppException('invalid_credentials', 403);
    }
  }
}
