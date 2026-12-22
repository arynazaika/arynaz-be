import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager, IsNull, MoreThan } from 'typeorm';

import { AppException } from '@/core/errors/app-exception';
import { User, UserStatus } from '@/modules/users/user.entity';

import { REFRESH_TTL_SECONDS } from '../auth-cookies.service';
import { SessionRevokedReason, UserSession } from './user-session.entity';

/** Refreshing cannot keep a session alive longer than this */
export const SESSION_MAX_SECONDS = 90 * 24 * 60 * 60; // 90 days

/**
 * Two tabs may refresh at the same moment with the same cookie. The slower one
 * presents a token that was replaced an instant ago, which is not theft.
 */
export const ROTATION_GRACE_SECONDS = 10;

export interface RefreshGrant {
  jti: string;
  expiresInSeconds: number;
}

export interface SessionGrant {
  sessionId: string;
  userId: string;
  refresh?: RefreshGrant;
}

export type VerifiedUser = Pick<User, 'id' | 'passwordHash'>;

const invalidSession = () => new AppException('invalid_session', 401);

@Injectable()
export class SessionsService {
  private readonly logger = new Logger(SessionsService.name);

  constructor(private readonly dataSource: DataSource) {}

  create(user: VerifiedUser): Promise<SessionGrant> {
    return this.dataSource.transaction(async (em) => {
      await this.lockVerifiedUser(em, user);

      const now = Date.now();
      const absoluteExpiresAt = new Date(now + SESSION_MAX_SECONDS * 1000);
      const session = await em.save(
        em.create(UserSession, {
          userId: user.id,
          currentJti: randomUUID(),
          expiresAt: idleExpiry(now, absoluteExpiresAt),
          absoluteExpiresAt,
        }),
      );
      return toGrant(session, now);
    });
  }

  /**
   * A login takes a while after the password check. Rejects it if the user was
   * blocked or changed the password meanwhile, and (FOR SHARE) keeps both from
   * happening until the caller's transaction ends.
   */
  async lockVerifiedUser(em: EntityManager, user: VerifiedUser): Promise<void> {
    const current = await em.findOne(User, {
      where: { id: user.id },
      lock: { mode: 'pessimistic_read' },
    });
    if (
      current?.status !== UserStatus.Active ||
      current.passwordHash !== user.passwordHash
    ) {
      throw invalidSession();
    }
  }

  /**
   * Exchanges a refresh token (already verified by signature) for the next one.
   * The transaction RETURNS null on failure and we throw only AFTER commit:
   * throwing inside would roll back the revocation of a stolen session.
   */
  async rotate(
    sessionId: string,
    userId: string,
    jti: string,
  ): Promise<SessionGrant> {
    const grant = await this.dataSource.transaction(
      async (em): Promise<SessionGrant | null> => {
        // FOR UPDATE: parallel refreshes of one session run one after another
        const session = await em.findOne(UserSession, {
          where: { id: sessionId, userId },
          lock: { mode: 'pessimistic_write' },
        });
        const now = Date.now();
        if (
          !session ||
          session.revokedAt ||
          session.expiresAt.getTime() <= now
        ) {
          return null;
        }

        const user = await em.findOneBy(User, { id: userId });
        if (user?.status !== UserStatus.Active) return null;

        if (jti !== session.currentJti) {
          if (isWithinGrace(session, jti, now)) return { sessionId, userId };

          // Someone holds an outdated copy. We cannot tell the owner from the
          // thief, so nobody keeps the session.
          await em.update(UserSession, sessionId, {
            revokedAt: new Date(now),
            revokedReason: SessionRevokedReason.TokenReuse,
          });
          this.logger.warn(
            `Refresh token reuse: session ${sessionId} of user ${userId} revoked`,
          );
          return null;
        }

        session.previousJti = session.currentJti;
        session.currentJti = randomUUID();
        session.rotatedAt = new Date(now);
        session.expiresAt = idleExpiry(now, session.absoluteExpiresAt);
        await em.save(session);
        return toGrant(session, now);
      },
    );

    if (!grant) throw invalidSession();
    return grant;
  }

  isLive(sessionId: string, userId: string): Promise<boolean> {
    return this.dataSource.getRepository(UserSession).existsBy({
      id: sessionId,
      userId,
      revokedAt: IsNull(),
      expiresAt: MoreThan(new Date()),
    });
  }

  async revoke(sessionId: string, reason: SessionRevokedReason): Promise<void> {
    await this.dataSource
      .getRepository(UserSession)
      .update(
        { id: sessionId, revokedAt: IsNull() },
        { revokedAt: new Date(), revokedReason: reason },
      );
  }

  /** The caller must hold the user row lock, or a new session could slip in */
  async revokeAll(
    em: EntityManager,
    userId: string,
    reason: SessionRevokedReason,
  ): Promise<void> {
    await em.update(
      UserSession,
      { userId, revokedAt: IsNull() },
      { revokedAt: new Date(), revokedReason: reason },
    );
  }
}

function idleExpiry(now: number, absoluteExpiresAt: Date): Date {
  return new Date(
    Math.min(now + REFRESH_TTL_SECONDS * 1000, absoluteExpiresAt.getTime()),
  );
}

function isWithinGrace(
  session: UserSession,
  jti: string,
  now: number,
): boolean {
  return (
    jti === session.previousJti &&
    session.rotatedAt !== null &&
    now - session.rotatedAt.getTime() <= ROTATION_GRACE_SECONDS * 1000
  );
}

function toGrant(session: UserSession, now: number): SessionGrant {
  return {
    sessionId: session.id,
    userId: session.userId,
    refresh: {
      jti: session.currentJti,
      expiresInSeconds: Math.ceil((session.expiresAt.getTime() - now) / 1000),
    },
  };
}
