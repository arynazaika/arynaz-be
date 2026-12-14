import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  Req,
  StreamableFile,
} from '@nestjs/common';

import { AppException } from '@/core/errors/app-exception';
import { Ownership, RequirePermission } from '@/core/security/decorators';
import type { AuthRequest } from '@/modules/auth/auth.types';
import { ListHistoryQuery } from '@/modules/transformations/dto/list-history.query';
import { HistoryItemOwnerResolver } from '@/modules/transformations/history-item-owner.resolver';
import { mimeFor } from '@/modules/transformations/mime';
import {
  HistoryRow,
  TransformationHistoryService,
} from '@/modules/transformations/transformation-history.service';

@Controller('api/transformations/history')
export class TransformationHistoryController {
  constructor(private readonly history: TransformationHistoryService) {}

  @Get()
  @RequirePermission('transformations', 'history')
  @Ownership('transformations@history_any', { query: 'userId' })
  list(@Req() req: AuthRequest, @Query() q: ListHistoryQuery) {
    // ?userId= is already checked by OwnershipGuard; without it, scope to own history unless history_any
    const canSeeAll = req.permissions?.has('transformations@history_any');
    const userId = q.userId ?? (canSeeAll ? undefined : req.user!.id);

    return this.history.list({ userId, limit: q.limit, cursor: q.cursor });
  }

  @Get(':itemId/download')
  @RequirePermission('transformations', 'download')
  @Ownership('transformations@download_any', {
    resolver: HistoryItemOwnerResolver,
  })
  async download(
    @Param('itemId', ParseUUIDPipe) _itemId: string,
    @Req() req: AuthRequest,
  ) {
    // Loaded and ownership-checked by OwnershipGuard; absent only for download_any holders
    const item = req.resource as HistoryRow | undefined;
    if (!item) throw new AppException('not_found', 404);

    const stream = await this.history.openResult(item);
    return new StreamableFile(stream, {
      type: mimeFor(item.to_format),
      disposition: `attachment; filename="result.${item.to_format}"`,
    });
  }
}
