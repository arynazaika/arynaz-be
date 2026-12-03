import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';

import { AppException } from '@/core/errors/app-exception';
import { Mailer } from '@/core/mailer/mailer';
import { RateLimitService } from '@/core/rate-limit/rate-limit.service';
import {
  ChallengeResponse,
  ChallengeService,
} from '@/modules/auth/challenges/challenge.service';

import { User, UserStatus } from './user.entity';

const TABLE = 'email_change_challenges';

@Injectable()
export class EmailChangeService {
  private readonly logger = new Logger(EmailChangeService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly challenges: ChallengeService,
    private readonly mailer: Mailer,
    private readonly limits: RateLimitService,
  ) {}

  async request(userId: string, newEmail: string): Promise<ChallengeResponse> {
    // not more than one email per minute — otherwise you can spam through our server
    const mailKey = `email-change-mail:${userId}`;
    if ((await this.limits.peek(mailKey)) >= 1) {
      throw new AppException('rate_limit_exceeded', 429);
    }
    await this.limits.hit(mailKey, 60_000);

    const { attemptId, secret } = await this.dataSource.transaction(
      async (em) => {
        // Old unused code is invalidated: only the last one works
        await this.challenges.retireActive(em, TABLE, userId, 'replaced');
        return this.challenges.insert(em, TABLE, userId, 'otp', newEmail);
      },
    );

    await this.challenges.sendEmail(newEmail, 'otp', attemptId, secret);
    return this.challenges.toResponse(attemptId, 'otp');
  }

  async confirm(
    targetUserId: string,
    attemptId: string,
    code: string,
  ): Promise<User> {
    let oldEmail = '';

    await this.challenges.verify(TABLE, attemptId, code, {
      requiredStatus: UserStatus.Active,
      onConfirmed: async (em, userId) => {
        if (userId !== targetUserId) throw new AppException('bad_request', 400);

        const [row] = await em.query<
          { new_email: string; old_email: string }[]
        >(
          `SELECT c.new_email, u.email AS old_email
             FROM email_change_challenges c
             JOIN users u ON u.id = c.user_id
            WHERE c.id = $1`,
          [attemptId],
        );
        oldEmail = row.old_email;
        await em.query(
          `UPDATE users SET email = $2, updated_at = now() WHERE id = $1`,
          [userId, row.new_email],
        );
      },
    });

    await this.mailer
      .send(
        oldEmail,
        'Email changed',
        'The email of your account was changed. If it was not you, contact support.',
      )
      .catch((err) => this.logger.error(err));

    return this.dataSource
      .getRepository(User)
      .findOneByOrFail({ id: targetUserId });
  }
}
