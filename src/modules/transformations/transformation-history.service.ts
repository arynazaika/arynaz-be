import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { DataSource } from 'typeorm';

import { CursorCodec } from '@/core/crypto/cursor-codec';
import { AppException } from '@/core/errors/app-exception';
import { StorageAdapter } from '@/core/storage/storage.adapter';

export type TransformationKind = 'text' | 'image';
export type StorageStatus =
  | 'none'
  | 'pending'
  | 'stored'
  | 'failed'
  | 'expired';

export interface RecordTransformation {
  userId: string;
  kind: TransformationKind;
  from: string;
  to: string;
  outputBytes: number;
  save: boolean;
}

export interface HistoryRow {
  id: string;
  user_id: string;
  kind: TransformationKind;
  from_format: string;
  to_format: string;
  output_bytes: number;
  storage_key: string | null;
  storage_status: StorageStatus;
  created_at: Date;
}

export interface ListHistoryOptions {
  userId?: string;
  limit: number;
  cursor?: string;
}

interface CursorData {
  createdAt: string;
  id: string;
  userId: string | null;
}

const toItem = (r: HistoryRow) => ({
  id: r.id,
  userId: r.user_id,
  kind: r.kind,
  from: r.from_format,
  to: r.to_format,
  outputBytes: r.output_bytes,
  storageStatus: r.storage_status,
  createdAt: r.created_at.toISOString(),
});

@Injectable()
export class TransformationHistoryService {
  private readonly logger = new Logger(TransformationHistoryService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly storage: StorageAdapter,
    private readonly cursors: CursorCodec,
  ) {}

  async record(input: RecordTransformation): Promise<{ id: string }> {
    const rows: { id: string }[] = await this.dataSource.query(
      `INSERT INTO transformation_history
         (user_id, kind, from_format, to_format, output_bytes, storage_status)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id`,
      [
        input.userId,
        input.kind,
        input.from,
        input.to,
        input.outputBytes,
        input.save ? 'pending' : 'none',
      ],
    );
    return rows[0];
  }

  async saveResult(
    id: string,
    data: Buffer,
    contentType: string,
    extension: string,
  ): Promise<void> {
    const key = `transformations/${randomUUID()}.${extension}`;
    try {
      await this.storage.put(key, Readable.from(data), contentType);

      const [, affected] = await this.dataSource.query<[unknown[], number]>(
        `UPDATE transformation_history
            SET storage_status = 'stored', storage_key = $2
          WHERE id = $1 AND storage_status = 'pending'`,
        [id, key],
      );
      if (affected === 0) await this.storage.delete(key);
    } catch (err) {
      this.logger.error(`Failed to store transformation ${id}`, err);
      await this.storage.delete(key).catch(() => undefined);
      await this.dataSource
        .query(
          `UPDATE transformation_history SET storage_status = 'failed'
            WHERE id = $1 AND storage_status = 'pending'`,
          [id],
        )
        .catch((e: unknown) =>
          this.logger.error(`Failed to mark ${id} as failed`, e),
        );
    }
  }

  async list(opts: ListHistoryOptions) {
    const userId = opts.userId ?? null;

    let after: CursorData | undefined;
    if (opts.cursor) {
      after = this.cursors.decode<CursorData>(opts.cursor);
      if (after.userId !== userId) throw new AppException('bad_request', 400);
    }

    const rows: HistoryRow[] = await this.dataSource.query(
      `SELECT id, user_id, kind, from_format, to_format, output_bytes,
              storage_key, storage_status, created_at
         FROM transformation_history
        WHERE ($1::uuid IS NULL OR user_id = $1::uuid)
          AND ($2::timestamptz IS NULL
               OR (created_at, id) < ($2::timestamptz, $3::uuid))
        ORDER BY created_at DESC, id DESC
        LIMIT $4`,
      [userId, after?.createdAt ?? null, after?.id ?? null, opts.limit + 1],
    );

    const hasMore = rows.length > opts.limit;
    const items = rows.slice(0, opts.limit);
    const last = items[items.length - 1];

    return {
      items: items.map(toItem),
      nextCursor:
        hasMore && last
          ? this.cursors.encode({
              createdAt: last.created_at.toISOString(),
              id: last.id,
              userId,
            } satisfies CursorData)
          : null,
    };
  }

  async findById(id: string): Promise<HistoryRow | null> {
    const [row] = await this.dataSource.query<HistoryRow[]>(
      `SELECT id, user_id, kind, from_format, to_format, output_bytes,
              storage_key, storage_status, created_at
         FROM transformation_history WHERE id = $1`,
      [id],
    );
    return row ?? null;
  }

  openResult(row: HistoryRow): Promise<Readable> {
    if (row.storage_status !== 'stored' || !row.storage_key) {
      throw new AppException('not_found', 404);
    }
    return this.storage.get(row.storage_key);
  }
}
