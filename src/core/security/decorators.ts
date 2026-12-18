import { SetMetadata, type Type } from '@nestjs/common';

import type { UserStatus } from '@/modules/users/user.entity';

import type { OwnerResolver } from './ownership';
import { ActionOf, PermissionKey, PermissionName } from './permission-catalog';

export const IS_PUBLIC = 'security:isPublic';
export const REQUIRED_PERMISSION = 'security:permission';

export interface RequiredPermission {
  permission: PermissionName;
  action: string;
}

export const Public = () => SetMetadata(IS_PUBLIC, true);

export const RequirePermission = <P extends PermissionName>(
  permission: P,
  action: ActionOf<P>,
) =>
  SetMetadata(REQUIRED_PERMISSION, {
    permission,
    action,
  } satisfies RequiredPermission);

export const OWNERSHIP = 'security:ownership';

/** Where OwnershipGuard takes the resource owner's id from */
export type OwnerSource =
  /** Route param that holds the owner's user id, e.g. users/:userId */
  | { param: string }
  /** Optional query param with the owner's user id; absent → nothing to check */
  | { query: string }
  /** Provider that loads the resource and returns its owner */
  | { resolver: Type<OwnerResolver> };

export interface OwnershipRule {
  anyPermission: PermissionKey;
  from: OwnerSource;
}

export const Ownership = (anyPermission: PermissionKey, from: OwnerSource) =>
  SetMetadata(OWNERSHIP, { anyPermission, from } satisfies OwnershipRule);

/** Route does not work with personal resources: ownership is not applicable */
export const NoOwnership = () => SetMetadata(OWNERSHIP, false);

export const ALLOWED_USER_STATUSES = 'security:allowedUserStatuses';

export const AllowUserStatuses = (...statuses: UserStatus[]) =>
  SetMetadata(ALLOWED_USER_STATUSES, statuses);
