import { Injectable, Logger } from '@nestjs/common';
import * as argon2 from 'argon2';
import { DataSource } from 'typeorm';

import { AppException } from '@/core/errors/app-exception';
import { Mailer } from '@/core/mailer/mailer';
import { PasswordCheckService } from '@/modules/users/password-check.service';
import { User, UserStatus } from '@/modules/users/user.entity';

import { ChallengeService } from './challenges/challenge.service';
import { SessionsService, VerifiedUser } from './sessions/sessions.service';
import { SessionRevokedReason } from './sessions/user-session.entity';

@Injectable()
export class PasswordService {
  private readonly logger = new Logger(PasswordService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly passwordCheck: PasswordCheckService,
    private readonly challenges: ChallengeService,
    private readonly sessions: SessionsService,
    private readonly mailer: Mailer,
  ) {}

  /**
   * Ends every session of the user, the current one included. The caller
   * opens a new session for the returned user.
   */
  async change(
    user: User,
    sessionId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<VerifiedUser> {
    await this.passwordCheck.verify(user, sessionId, currentPassword);
    const passwordHash = await argon2.hash(newPassword);

    const email = await this.dataSource.transaction(async (em) => {
      // Before the user lock: confirming an email change locks its challenge
      // first and the user second, the opposite order could deadlock
      await this.challenges.retireActive(
        em,
        'email_change_challenges',
        user.id,
        'replaced',
      );

      const current = await em.findOne(User, {
        where: { id: user.id },
        lock: { mode: 'pessimistic_write' },
      });
      if (
        current?.status !== UserStatus.Active ||
        current.passwordHash !== user.passwordHash
      ) {
        throw new AppException('conflict', 409);
      }

      await em.update(User, user.id, { passwordHash });
      await this.challenges.retireActive(
        em,
        'login_challenges',
        user.id,
        'replaced',
      );
      await this.sessions.revokeAll(
        em,
        user.id,
        SessionRevokedReason.PasswordChanged,
      );
      return current.email;
    });

    await this.mailer
      .send(
        email,
        'Password changed',
        'The password of your account was changed and all other devices were signed out. ' +
          'If it was not you, contact support.',
      )
      .catch((err) => this.logger.error(err));

    return { id: user.id, passwordHash };
  }
}
