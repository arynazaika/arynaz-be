import { Module } from '@nestjs/common';

import { CursorCodec } from '@/core/crypto/cursor-codec';
import { TransformationRetentionWorker } from '@/modules/transformations/retention.worker';
import { TransformationHistoryController } from '@/modules/transformations/transformation-history.controller';
import { TransformationHistoryService } from '@/modules/transformations/transformation-history.service';
import { TransformationsController } from '@/modules/transformations/transformations.controller';

@Module({
  controllers: [TransformationsController, TransformationHistoryController],
  providers: [
    TransformationHistoryService,
    TransformationRetentionWorker,
    CursorCodec,
  ],
})
export class TransformationsModule {}
