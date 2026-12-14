import { AuthRequest } from '@/modules/auth/auth.types';
import { AppException } from '../errors/app-exception';
import { PermissionKey } from './permission-catalog';

export interface ResolvedOwner {
  ownerId: string;
  /** Loaded resource; OwnershipGuard puts it into req.resource for the handler */
  resource: unknown;
}

/** Loads a resource for @Ownership({ resolver }); null = resource not found */
export interface OwnerResolver {
  resolve(req: AuthRequest): Promise<ResolvedOwner | null>;
}

/**
 * Check if the user owns the resource or has the required any permission.
 * Own resource → allowed. Someone else's → only with the *_any permission.
 * Requires req.permissions, which PermissionGuard sets.
 */
export function checkOwnership(
  req: AuthRequest,
  ownerId: string,
  anyPermission: PermissionKey,
): void {
  if (req.user?.id === ownerId) return;
  if (req.permissions?.has(anyPermission)) return;
  throw new AppException('ownership_denied', 403);
}
