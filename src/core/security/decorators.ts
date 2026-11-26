import { SetMetadata } from '@nestjs/common';
import { ActionOf, PermissionName } from './permission-catalog';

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
