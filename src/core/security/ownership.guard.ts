import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { ModuleRef, Reflector } from '@nestjs/core';

import { AuthRequest } from '@/modules/auth/auth.types';
import { AppException } from '../errors/app-exception';
import { IS_PUBLIC, OWNERSHIP, OwnershipRule } from './decorators';
import { checkOwnership, OwnerResolver } from './ownership';
import { readMeta } from './read-meta';

// Every non-public route must declare @Ownership or @NoOwnership.
@Injectable()
export class OwnershipGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly moduleRef: ModuleRef,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (readMeta<boolean>(this.reflector, IS_PUBLIC, context)) return true;

    const rule = readMeta<OwnershipRule | false>(
      this.reflector,
      OWNERSHIP,
      context,
    );
    if (rule === undefined) throw new AppException('service_unavailable', 503);
    if (rule === false) return true;

    const req = context.switchToHttp().getRequest<AuthRequest>();
    if (!req.user || !req.permissions) {
      throw new AppException('invalid_session', 401);
    }

    const { from, anyPermission } = rule;

    if ('param' in from) {
      const ownerId = (req.params as Record<string, string | undefined>)[
        from.param
      ];
      if (!ownerId) throw new AppException('service_unavailable', 503);
      checkOwnership(req, ownerId, anyPermission);
      return true;
    }

    if ('query' in from) {
      const ownerId = (req.query as Record<string, unknown>)[from.query];
      if (ownerId === undefined) return true; // no explicit owner: handler scopes to the actor
      if (typeof ownerId !== 'string') {
        throw new AppException('bad_request', 400);
      }
      checkOwnership(req, ownerId, anyPermission);
      return true;
    }

    const resolver = this.moduleRef.get<OwnerResolver>(from.resolver, {
      strict: false,
    });
    const resolved = await resolver.resolve(req);
    if (!resolved) {
      // Without *_any, foreign and non-existent ids must look the same
      if (!req.permissions.has(anyPermission)) {
        throw new AppException('ownership_denied', 403);
      }
      return true; // handler answers 404
    }
    checkOwnership(req, resolved.ownerId, anyPermission);
    req.resource = resolved.resource;
    return true;
  }
}
