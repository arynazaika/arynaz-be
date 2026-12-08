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
import { RequirePermission } from '@/core/security/decorators';
import { assertOwnerOr } from '@/core/security/ownership';
import type { AuthRequest } from '@/modules/auth/auth.types';
import { ListHistoryQuery } from '@/modules/transformations/dto/list-history.query';
import { mimeFor } from '@/modules/transformations/mime';
import { TransformationHistoryService } from '@/modules/transformations/transformation-history.service';

@Controller('api/transformations/history')
export class TransformationHistoryController {
  constructor(private readonly history: TransformationHistoryService) {}

  @Get()
  @RequirePermission('transformations', 'history')
  list(@Req() req: AuthRequest, @Query() q: ListHistoryQuery) {
    const canSeeAll = req.permissions?.has('transformations@history_any');

    let userId: string | undefined;
    if (q.userId) {
      assertOwnerOr(req, q.userId, 'transformations@history_any');
      userId = q.userId;
    } else if (!canSeeAll) {
      userId = req.user!.id; // without history_any — only own history
    }

    return this.history.list({ userId, limit: q.limit, cursor: q.cursor });
  }

  @Get(':itemId/download')
  @RequirePermission('transformations', 'download')
  async download(
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Req() req: AuthRequest,
  ) {
    const item = await this.history.findById(itemId);
    if (!item) {
      // 404 only after permission check: without download_any, foreign and non-existent IDs are indistinguishable
      if (!req.permissions?.has('transformations@download_any')) {
        throw new AppException('ownership_denied', 403);
      }
      throw new AppException('not_found', 404);
    }
    assertOwnerOr(req, item.user_id, 'transformations@download_any');

    const stream = await this.history.openResult(item);
    return new StreamableFile(stream, {
      type: mimeFor(item.to_format),
      disposition: `attachment; filename="result.${item.to_format}"`,
    });
  }
}
