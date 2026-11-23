import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';

import { ConfigService } from '@/core/config/config.service';
import { hmacHex, newOtp, safeEqualHex } from '@/core/crypto/crypto.util';
import { AppException } from '@/core/errors/app-exception';
import { Mailer } from '@/core/mailer/mailer';

// Later steps add: user-status check (2), resend (3), magic link (4).

export type ChallengeTable = 'registration_challenges' | 'login_challenges';

export interface ChallengeResponse {
  confirmationRequired: true;
  method: 'otp';
  attemptId: string;
  expiresInSeconds: number;
  resendAfterSeconds: number;
}

const TTL_SECONDS = 600; // 10 minutes
const RESEND_AFTER_SECONDS = 60;
const MAX_ATTEMPTS = 5;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface ChallengeRow {
  id: string;
  user_id: string;
  secret_hash: string;
  attempts: number;
  consumed_at: Date | null;
  expired: boolean;
}

type Result =
  | { ok: true; userId: string }
  | { ok: false; error: 'bad_request' | 'rate_limit_exceeded' };

@Injectable()
export class ChallengeService {
  private readonly key: string;

  constructor(
    private readonly dataSource: DataSource,
    private readonly mailer: Mailer,
    config: ConfigService,
  ) {
    this.key = config.getOrThrow<string>('LOGIN_CHALLENGE_HMAC_KEY');
  }

  /**
   * Generates a 6-digit code, stores only its HMAC, emails the code.
   * `table` is interpolated into SQL — safe only because ChallengeTable
   * allows two fixed values. User data always goes through $1, $2...
   * Pass `em` to run the INSERT inside the caller's transaction.
   */
  async create(
    table: ChallengeTable,
    userId: string,
    email: string,
    em?: EntityManager,
  ): Promise<ChallengeResponse> {
    const runner = em ?? this.dataSource.manager;
    const code = newOtp();

    const [row] = await runner.query<{ id: string }[]>(
      `INSERT INTO ${table} (user_id, method, secret_hash, expires_at)
       VALUES ($1, 'otp', $2, now() + make_interval(secs => $3))
       RETURNING id`,
      [userId, hmacHex(this.key, code), TTL_SECONDS],
    );

    await this.mailer.send(
      email,
      'Your confirmation code',
      `Your confirmation code: ${code}\nIt is valid for ${TTL_SECONDS / 60} minutes.`,
    );

    return {
      confirmationRequired: true,
      method: 'otp',
      attemptId: row.id,
      expiresInSeconds: TTL_SECONDS,
      resendAfterSeconds: RESEND_AFTER_SECONDS,
    };
  }

  /**
   * Checks the code, returns userId on success.
   * The transaction RETURNS a result; we throw only AFTER commit.
   * Throwing inside would roll back `attempts + 1` → unlimited guessing.
   */
  async verify(
    table: ChallengeTable,
    attemptId: string,
    code: string,
  ): Promise<string> {
    // A non-UUID would make Postgres throw → 500. Reject as 400 instead.
    if (!UUID_RE.test(attemptId)) throw new AppException('bad_request', 400);

    const result = await this.dataSource.transaction(
      async (em): Promise<Result> => {
        // FOR UPDATE locks the row: two parallel requests run one after another.
        const [c] = await em.query<ChallengeRow[]>(
          `SELECT id, user_id, secret_hash, attempts, consumed_at,
                  expires_at <= now() AS expired
             FROM ${table}
            WHERE id = $1
            FOR UPDATE`,
          [attemptId],
        );

        // Unknown / already used / expired → same neutral 400.
        if (!c || c.consumed_at || c.expired) {
          return { ok: false, error: 'bad_request' };
        }

        if (!safeEqualHex(hmacHex(this.key, code), c.secret_hash)) {
          const attempts = c.attempts + 1;
          const exhausted = attempts >= MAX_ATTEMPTS;
          await em.query(
            `UPDATE ${table}
                SET attempts = $2,
                    consumed_at = CASE WHEN $3 THEN now() END,
                    consumed_reason = CASE WHEN $3
                      THEN 'attempts_exhausted'::challenge_consumed_reason END
              WHERE id = $1`,
            [attemptId, attempts, exhausted],
          );
          return {
            ok: false,
            error: exhausted ? 'rate_limit_exceeded' : 'bad_request',
          };
        }

        await em.query(
          `UPDATE ${table}
              SET consumed_at = now(), consumed_reason = 'confirmed'
            WHERE id = $1`,
          [attemptId],
        );
        return { ok: true, userId: c.user_id };
      },
    );

    if (!result.ok) {
      throw new AppException(
        result.error,
        result.error === 'bad_request' ? 400 : 429,
      );
    }
    return result.userId;
  }
}
