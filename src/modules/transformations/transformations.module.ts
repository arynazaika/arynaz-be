import { Module } from '@nestjs/common';

import { CursorCodec } from '@/core/crypto/cursor-codec';
import { ConversionPoolService } from '@/modules/transformations/conversion/conversion-pool.service';
import { HistoryItemOwnerResolver } from '@/modules/transformations/history-item-owner.resolver';
import { TransformationRetentionWorker } from '@/modules/transformations/retention.worker';
import { TransformationHistoryController } from '@/modules/transformations/transformation-history.controller';
import { TransformationHistoryService } from '@/modules/transformations/transformation-history.service';
import { TransformationsController } from '@/modules/transformations/transformations.controller';

@Module({
  controllers: [TransformationsController, TransformationHistoryController],
  providers: [
    TransformationHistoryService,
    ConversionPoolService,
    TransformationRetentionWorker,
    CursorCodec,
    HistoryItemOwnerResolver,
  ],
})
export class TransformationsModule {}
