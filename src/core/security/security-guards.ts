import type { CanActivate, Type } from '@nestjs/common';

import { CsrfGuard } from './csrf.guard';
import { JwtAuthGuard } from './jwt-auth.guard';
import { OwnershipGuard } from './ownership.guard';
import { PermissionGuard } from './permission.guard';

export const SECURITY_GUARDS: readonly Type<CanActivate>[] = [
  JwtAuthGuard,
  CsrfGuard,
  PermissionGuard,
  OwnershipGuard,
];
