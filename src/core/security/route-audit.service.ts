import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  type Type,
} from '@nestjs/common';
import { METHOD_METADATA } from '@nestjs/common/constants';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';

import { IS_PUBLIC, OWNERSHIP, REQUIRED_PERMISSION } from './decorators';
import { ReadinessService } from '../health/readiness.service';

@Injectable()
export class RouteAuditService implements OnApplicationBootstrap {
  private readonly logger = new Logger(RouteAuditService.name);

  constructor(
    private readonly discovery: DiscoveryService,
    private readonly scanner: MetadataScanner,
    private readonly reflector: Reflector,
    private readonly readiness: ReadinessService,
  ) {}

  onApplicationBootstrap() {
    const unprotected: string[] = [];
    const noOwnership: string[] = [];

    for (const wrapper of this.discovery.getControllers()) {
      const instance = wrapper.instance as object | null;
      const metatype = wrapper.metatype as Type | null;
      if (!instance || !metatype) continue;

      const prototype = Object.getPrototypeOf(instance) as Record<
        string,
        (...args: unknown[]) => unknown
      >;

      for (const methodName of this.scanner.getAllMethodNames(prototype)) {
        const handler = prototype[methodName];

        //@Get/@Post/... put a METHOD_METADATA tag. If there is no tag, this is not a route, but a regular method
        const isRoute =
          Reflect.getMetadata(METHOD_METADATA, handler) !== undefined;
        if (!isRoute) continue;

        const targets = [handler, metatype];
        const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(
          IS_PUBLIC,
          targets,
        );
        const permission = this.reflector.getAllAndOverride<unknown>(
          REQUIRED_PERMISSION,
          targets,
        );

        const ownership = this.reflector.getAllAndOverride<unknown>(
          OWNERSHIP,
          targets,
        );

        if (!isPublic && !permission) {
          unprotected.push(`${metatype.name}.${methodName}`);
        }
        if (!isPublic && ownership === undefined) {
          noOwnership.push(`${metatype.name}.${methodName}`);
        }
      }
    }

    if (noOwnership.length > 0) {
      this.logger.error(
        `Routes without @Ownership() or @NoOwnership(): ${noOwnership.join(', ')}`,
      );
    }
    if (unprotected.length > 0) {
      this.logger.error(
        `Routes without @Public() or @RequirePermission(): ${unprotected.join(', ')}`,
      );
    }
    if (unprotected.length > 0 || noOwnership.length > 0) {
      this.readiness.set('routeAudit', false);
      process.exit(1);
    }
    this.readiness.set('routeAudit', true);
  }
}
