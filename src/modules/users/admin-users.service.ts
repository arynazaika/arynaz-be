import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { CursorCodec } from '@/core/crypto/cursor-codec';
import { AppException } from '@/core/errors/app-exception';

import { ListUsersQuery } from './dto/list-users.query';
import { User } from './user.entity';
import { toSafeProfile } from './safe-profile';

interface CursorData {
  createdAt: string;
  id: string;
  snapshotAt: string;
  filters: string;
}

@Injectable()
export class AdminUsersService {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly cursors: CursorCodec,
  ) {}

  async list(q: ListUsersQuery) {
    const filters = JSON.stringify([
      q.status,
      q.created_after,
      q.created_before,
      q.search,
    ]);

    let after: CursorData | undefined;
    if (q.cursor) {
      after = this.cursors.decode<CursorData>(q.cursor);
      if (after.filters !== filters) throw new AppException('bad_request', 400);
    }

    const snapshotAt =
      after?.snapshotAt ?? q.snapshotAt ?? new Date().toISOString();

    const qb = this.users
      .createQueryBuilder('u')
      .where('u.createdAt <= CAST(:snapshotAt AS timestamptz)', { snapshotAt });

    if (q.status) qb.andWhere('u.status = :status', { status: q.status });
    if (q.created_after) {
      qb.andWhere('u.createdAt >= CAST(:ca AS timestamptz)', {
        ca: q.created_after,
      });
    }
    if (q.created_before) {
      qb.andWhere('u.createdAt < CAST(:cb AS timestamptz)', {
        cb: q.created_before,
      });
    }
    if (q.search) {
      const s = q.search.replace(/[\\%_]/g, (c) => `\\${c}`);
      qb.andWhere('(u.email ILIKE :s OR u.displayName ILIKE :s)', {
        s: `%${s}%`,
      });
    }

    if (after) {
      qb.andWhere(
        '(u.createdAt, u.id) < (CAST(:cAt AS timestamptz), CAST(:cId AS uuid))',
        { cAt: after.createdAt, cId: after.id },
      );
    }

    const rows = await qb
      .orderBy('u.createdAt', 'DESC')
      .addOrderBy('u.id', 'DESC')
      .take(q.limit + 1)
      .getMany();

    const hasMore = rows.length > q.limit;
    const items = rows.slice(0, q.limit);
    const last = items[items.length - 1];

    return {
      items: items.map(toSafeProfile),
      nextCursor:
        hasMore && last
          ? this.cursors.encode({
              createdAt: last.createdAt.toISOString(),
              id: last.id,
              snapshotAt,
              filters,
            } satisfies CursorData)
          : null,
      snapshotAt,
    };
  }
}
