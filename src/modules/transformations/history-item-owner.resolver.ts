import { Injectable } from '@nestjs/common';
import { isUUID } from 'class-validator';

import { AppException } from '@/core/errors/app-exception';
import type { OwnerResolver, ResolvedOwner } from '@/core/security/ownership';
import type { AuthRequest } from '@/modules/auth/auth.types';
import { TransformationHistoryService } from '@/modules/transformations/transformation-history.service';

/** Owner of the history item from :itemId, for @Ownership on download */
@Injectable()
export class HistoryItemOwnerResolver implements OwnerResolver {
  constructor(private readonly history: TransformationHistoryService) {}

  async resolve(req: AuthRequest): Promise<ResolvedOwner | null> {
    const { itemId } = req.params as { itemId?: string };
    // Guards run before ParseUUIDPipe: a non-UUID id would fail in Postgres
    if (!itemId || !isUUID(itemId)) throw new AppException('bad_request', 400);

    const item = await this.history.findById(itemId);
    return item ? { ownerId: item.user_id, resource: item } : null;
  }
}
