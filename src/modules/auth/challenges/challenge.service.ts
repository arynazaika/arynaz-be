import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';

import { ConfigService } from '@/core/config/config.service';
import {
  hmacHex,
  newOtp,
  safeEqualHex,
  newLinkSecret,
} from '@/core/crypto/crypto.util';
import { AppException } from '@/core/errors/app-exception';
import { Mailer } from '@/core/mailer/mailer';
import { UserStatus } from '@/modules/users/user.entity';

export type Method = 'otp' | 'magic_link';
export type ChallengeTable =
  | 'registration_challenges'
  | 'login_challenges'
  | 'email_change_challenges';

export type ChallengePurpose = 'registration' | 'login';

const EMAIL_SUBJECT: Record<ChallengePurpose, string> = {
  registration: 'Email Confirmation',
  login: 'Sign-in Confirmation',
};
const LINK_PATH: Record<ChallengePurpose, string> = {
  registration: '/confirm',
  login: '/login/confirm',
};

export interface ChallengeResponse {
  confirmationRequired: true;
  method: Method;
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
  method: Method;
  secret_hash: string;
  attempts: number;
  expires_at: Date;
  expired: boolean; // computed in SQL: expires_at <= now()
  user_status: UserStatus; // joined from users
  created_at: Date;
  consumed_at: Date | null;
  consumed_reason:
    | 'confirmed'
    | 'replaced'
    | 'attempts_exhausted'
    | 'user_inactive'
    | null;
}

export interface VerifyOptions {
  /** The user must have this status, otherwise the code is closed as `user_inactive`. */
  requiredStatus?: UserStatus;
  /**
   * Runs INSIDE the transaction that consumes the code, so
   * "code used" and e.g. "user activated" are saved together or not at all.
   */
  onConfirmed?: (em: EntityManager, userId: string) => Promise<void>;
}

/** What reissue() hands back so the caller can email the new secret. */
export interface Reissued {
  userId: string;
  email: string;
  method: Method;
  attemptId: string;
  secret: string;
}

interface ReissueRow {
  user_id: string;
  method: Method;
  consumed_reason: ChallengeRow['consumed_reason'];
  email: string;
  user_status: UserStatus;
}

type Result =
  | { ok: true; userId: string }
  | { ok: false; error: 'bad_request' | 'rate_limit_exceeded' };

@Injectable()
export class ChallengeService {
  private readonly key: string;
  private readonly frontendUrl: string;

  constructor(
    private readonly dataSource: DataSource,
    private readonly mailer: Mailer,
    config: ConfigService,
  ) {
    this.key = config.getOrThrow<string>('LOGIN_CHALLENGE_HMAC_KEY');
    this.frontendUrl = config.getOrThrow('FRONTEND_URL');
  }

  async insert(
    em: EntityManager,
    table: ChallengeTable,
    userId: string,
    method: Method,
    newEmail?: string,
  ) {
    const secret = method === 'otp' ? newOtp() : newLinkSecret();
    const params: string[] = [userId, method, hmacHex(this.key, secret)];
    if (newEmail !== undefined) params.push(newEmail);

    const [row] = await em.query<{ id: string }[]>(
      `INSERT INTO ${table} (user_id, method, secret_hash, expires_at${newEmail !== undefined ? ', new_email' : ''})
       VALUES ($1, $2, $3, now() + interval '${TTL_SECONDS} seconds'${newEmail !== undefined ? ', $4' : ''}) RETURNING id`,
      params,
    );
    return { attemptId: row.id, secret };
  }

  async retireActive(
    em: EntityManager,
    table: ChallengeTable,
    userId: string,
    reason: 'replaced' | 'user_inactive',
  ) {
    await em.query(
      `UPDATE ${table} SET consumed_at = now(), consumed_reason = $2
       WHERE user_id = $1 AND consumed_at IS NULL`,
      [userId, reason],
    );
  }

  /////////////////

  async sendEmail(
    email: string,
    method: Method,
    attemptId: string,
    secret: string,
    purpose: ChallengePurpose = 'registration',
  ) {
    const text =
      method === 'otp'
        ? `Your code: ${secret}. It is valid for 10 minutes.`
        : `Click the link: ${this.frontendUrl}${LINK_PATH[purpose]}#token=${attemptId}.${secret}`;
    await this.mailer.send(email, EMAIL_SUBJECT[purpose], text); // SMTP → 503 из SmtpMailer
  }

  toResponse(attemptId: string, method: Method): ChallengeResponse {
    return {
      confirmationRequired: true,
      method,
      attemptId,
      expiresInSeconds: TTL_SECONDS,
      resendAfterSeconds: RESEND_AFTER_SECONDS,
    };
  }

  async create(
    table: ChallengeTable,
    userId: string,
    email: string,
    method: Method,
    purpose: ChallengePurpose = 'registration',
    /** Runs first in the transaction; throwing means no challenge is created */
    precondition?: (em: EntityManager) => Promise<void>,
  ): Promise<ChallengeResponse> {
    const { attemptId, secret } = await this.dataSource.transaction(
      async (em) => {
        await precondition?.(em);
        await this.retireActive(em, table, userId, 'replaced');
        return this.insert(em, table, userId, method);
      },
    );
    await this.sendEmail(email, method, attemptId, secret, purpose);
    return this.toResponse(attemptId, method);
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
    opts: VerifyOptions = {},
  ): Promise<string> {
    // A non-UUID would make Postgres throw → 500. Reject as 400 instead.
    if (!UUID_RE.test(attemptId)) throw new AppException('bad_request', 400);

    const result = await this.dataSource.transaction(
      async (em): Promise<Result> => {
        // FOR UPDATE OF c locks the challenge row: two parallel requests
        // with the same code run one after another, never both at once.
        const [c] = await em.query<ChallengeRow[]>(
          `SELECT c.id, c.user_id, c.secret_hash, c.attempts, c.consumed_at,
                  c.expires_at <= now() AS expired,
                  u.status AS user_status
             FROM ${table} c
             JOIN users u ON u.id = c.user_id
            WHERE c.id = $1
            FOR UPDATE OF c`,
          [attemptId],
        );

        // Unknown / already used / expired → same neutral 400.
        if (!c || c.consumed_at || c.expired) {
          return { ok: false, error: 'bad_request' };
        }

        // User was blocked, is being deleted, or is already active.
        if (opts.requiredStatus && c.user_status !== opts.requiredStatus) {
          await this.consume(em, table, attemptId, 'user_inactive');
          return { ok: false, error: 'bad_request' };
        }

        if (!safeEqualHex(hmacHex(this.key, code), c.secret_hash)) {
          const attempts = c.attempts + 1;
          const exhausted = attempts >= MAX_ATTEMPTS;
          await em.query(`UPDATE ${table} SET attempts = $2 WHERE id = $1`, [
            attemptId,
            attempts,
          ]);
          if (exhausted) {
            await this.consume(em, table, attemptId, 'attempts_exhausted');
          }
          return {
            ok: false,
            error: exhausted ? 'rate_limit_exceeded' : 'bad_request',
          };
        }

        await this.consume(em, table, attemptId, 'confirmed');
        await opts.onConfirmed?.(em, c.user_id);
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

  /**
   * Replaces the secret of an attempt: old row(s) → 'replaced',
   * new row with attempts = 0 and a fresh 10-minute TTL.
   * Returns null when the attempt can't be resent (unknown, confirmed,
   * already replaced, wrong user status) — the CALLER decides what to answer.
   * Does NOT send the email and does NOT apply the 60 s limit: the caller does.
   */
  async reissue(
    table: ChallengeTable,
    attemptId: string,
    requiredStatus: UserStatus,
  ): Promise<Reissued | null> {
    if (!UUID_RE.test(attemptId)) return null;

    return this.dataSource.transaction(async (em) => {
      const [c] = await em.query<ReissueRow[]>(
        `SELECT c.user_id, c.method, c.consumed_reason,
                u.email, u.status AS user_status
           FROM ${table} c
           JOIN users u ON u.id = c.user_id
          WHERE c.id = $1
          FOR UPDATE OF c`,
        [attemptId],
      );

      // Live, expired or exhausted → can resend. Confirmed / replaced /
      // user_inactive → no.
      const resendable =
        c &&
        (c.consumed_reason === null ||
          c.consumed_reason === 'attempts_exhausted') &&
        c.user_status === requiredStatus;
      if (!resendable) return null;

      await this.retireActive(em, table, c.user_id, 'replaced');
      const next = await this.insert(em, table, c.user_id, c.method);
      return { userId: c.user_id, email: c.email, method: c.method, ...next };
    });
  }

  private consume(
    em: EntityManager,
    table: ChallengeTable,
    attemptId: string,
    reason: NonNullable<ChallengeRow['consumed_reason']>,
  ) {
    return em.query(
      `UPDATE ${table}
          SET consumed_at = now(),
              consumed_reason = $2::challenge_consumed_reason
        WHERE id = $1`,
      [attemptId, reason],
    );
  }
}
