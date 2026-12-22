import { Injectable } from '@nestjs/common';
import { DataSource, LessThan } from 'typeorm';

import { IntervalWorker } from '@/core/workers/interval-worker';

import { UserSession } from './user-session.entity';

/**
 * Deletes expired sessions. Revoked ones also stay until they expire. Account
 * deletion must not remove sessions itself: DELETE /users/:userId can be
 * retried after the account is gone, and JwtAuthGuard needs the session then.
 */
@Injectable()
export class SessionCleanupWorker extends IntervalWorker {
  protected readonly intervalMs = 60 * 60 * 1000;

  constructor(private readonly dataSource: DataSource) {
    super();
  }

  protected async processOne(): Promise<boolean> {
    await this.dataSource
      .getRepository(UserSession)
      .delete({ expiresAt: LessThan(new Date()) });
    return false; // one statement removes everything, no need for another pass
  }
}
