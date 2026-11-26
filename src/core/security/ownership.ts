import { AuthRequest } from '@/modules/auth/auth.types';
import { AppException } from '../errors/app-exception';
import { PermissionKey } from './permission-catalog';

/**
 * Own resource → allowed. Someone else's → only with the *_any permission.
 * Call only in routes with @RequirePermission: PermissionGuard sets req.permissions.
 */
export function assertOwnerOr(
  req: AuthRequest,
  ownerId: string,
  anyPermission: PermissionKey,
): void {
  if (req.user?.id === ownerId) return;
  if (req.permissions?.has(anyPermission)) return;
  throw new AppException('ownership_denied', 403);
}
