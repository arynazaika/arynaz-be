import type { FastifyRequest } from 'fastify';
import type { User } from '@/modules/users/user.entity';

export type AuthRequest = FastifyRequest & {
  user?: User;
  sessionId?: string;
  permissions?: ReadonlySet<string>;
  /** Resource loaded by an OwnerResolver in OwnershipGuard */
  resource?: unknown;
};
