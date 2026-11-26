import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import {
  IS_PUBLIC,
  REQUIRED_PERMISSION,
  RequiredPermission,
} from './decorators';
import { readMeta } from './read-meta';
import {
  PolicySnapshot,
  PolicySnapshotService,
} from '@/modules/rbac/policy-snapshot.service';
import { AuthRequest } from '@/modules/auth/auth.types';
import { AppException } from '../errors/app-exception';

@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly policy: PolicySnapshotService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (readMeta<boolean>(this.reflector, IS_PUBLIC, context)) return true;

    const required = readMeta<RequiredPermission>(
      this.reflector,
      REQUIRED_PERMISSION,
      context,
    );
    if (!required) throw new AppException('service_unavailable', 503);

    const req = context.switchToHttp().getRequest<AuthRequest>();
    if (!req.user) throw new AppException('invalid_session', 401);

    let snapshot: PolicySnapshot;
    try {
      snapshot = await this.policy.getFresh();
    } catch {
      throw new AppException('authorization_unavailable', 503);
    }

    const permissions = this.policy.permissionsOf(snapshot, req.user.id);
    if (!permissions.has(`${required.permission}@${required.action}`)) {
      throw new AppException('permission_denied', 403);
    }

    req.permissions = permissions;
    return true;
  }
}
