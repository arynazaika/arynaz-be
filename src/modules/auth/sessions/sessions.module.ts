import { Module } from '@nestjs/common';

import { SessionCleanupWorker } from './session-cleanup.worker';
import { SessionsService } from './sessions.service';

@Module({
  providers: [SessionsService, SessionCleanupWorker],
  exports: [SessionsService],
})
export class SessionsModule {}
