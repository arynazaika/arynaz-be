import { Injectable, Logger } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';

import { AppException } from '@/core/errors/app-exception';
import { ChallengeService } from '@/modules/auth/challenges/challenge.service';
import { SessionsService } from '@/modules/auth/sessions/sessions.service';
import { SessionRevokedReason } from '@/modules/auth/sessions/user-session.entity';
import { lockPolicy } from '@/modules/rbac/policy-version';
import { RbacAdminService } from '@/modules/rbac/rbac-admin.service';

import { User, UserStatus } from './user.entity';

@Injectable()
export class UserBlockingService {
  private readonly logger = new Logger(UserBlockingService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly rbac: RbacAdminService,
    private readonly challenges: ChallengeService,
    private readonly sessions: SessionsService,
  ) {}

  async block(userId: string, adminId: string): Promise<User> {
    const user = await this.switchStatus(
      userId,
      UserStatus.Active,
      UserStatus.Blocked,
      async (em) => {
        await this.sessions.revokeAll(
          em,
          userId,
          SessionRevokedReason.UserBlocked,
        );
        await this.rbac.assertManagerExists(em); // the last manager → 409
      },
    );
    this.logger.log(`User ${userId} blocked by ${adminId}`);
    return user;
  }

  /** Ended sessions stay ended: the user has to log in again */
  async unblock(userId: string, adminId: string): Promise<User> {
    const user = await this.switchStatus(
      userId,
      UserStatus.Blocked,
      UserStatus.Active,
    );
    this.logger.log(`User ${userId} unblocked by ${adminId}`);
    return user;
  }

  /** Repeating a request is fine; pending or deleted accounts give 409 */
  private switchStatus(
    userId: string,
    from: UserStatus,
    to: UserStatus,
    afterSwitch?: (em: EntityManager) => Promise<void>,
  ): Promise<User> {
    return this.dataSource.transaction(async (em) => {
      // Nothing else can switch an active or blocked user while this is held,
      // see assertManagerExists
      await lockPolicy(em);
      const user = await em.findOneBy(User, { id: userId });
      if (!user) throw new AppException('not_found', 404);
      if (user.status === to) return user;
      if (user.status !== from) throw new AppException('conflict', 409);

      // Email change codes go before the user row, login codes after it.
      // Another order could deadlock with a parallel confirmation or login.
      await this.challenges.retireActive(
        em,
        'email_change_challenges',
        userId,
        'user_inactive',
      );
      await em.update(User, userId, { status: to });
      await this.challenges.retireActive(
        em,
        'login_challenges',
        userId,
        'user_inactive',
      );
      await afterSwitch?.(em);
      return em.findOneByOrFail(User, { id: userId });
    });
  }
}
