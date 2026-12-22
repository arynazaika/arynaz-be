import { Controller, Get, Logger, type Type } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { Test } from '@nestjs/testing';

import { ReadinessService } from '@/core/health/readiness.service';
import { HealthController } from '@/core/health/health.controller';
import { AuthController } from '@/modules/auth/auth.controller';
import { PasswordController } from '@/modules/auth/password.controller';
import { RbacAdminController } from '@/modules/rbac/rbac-admin.controller';
import { TransformationHistoryController } from '@/modules/transformations/transformation-history.controller';
import { TransformationsController } from '@/modules/transformations/transformations.controller';
import { AdminUsersController } from '@/modules/users/admin-users.controller';
import { UsersController } from '@/modules/users/users.controller';
import {
  NoOwnership,
  Ownership,
  Public,
  RequirePermission,
} from './decorators';
import { RouteAuditService } from './route-audit.service';

@Controller('ok')
class DeclaredController {
  @Public()
  @Get('public')
  open() {}

  @Get('own/:userId')
  @RequirePermission('users', 'read')
  @Ownership('users@read_any', { param: 'userId' })
  own() {}

  @Get('list')
  @RequirePermission('users', 'list')
  @NoOwnership()
  list() {}

  /** Not a route: must be ignored */
  helper() {}
}

@Controller('no-permission')
class NoPermissionController {
  @Get()
  @NoOwnership()
  route() {}
}

@Controller('no-ownership')
class NoOwnershipController {
  @Get()
  @RequirePermission('users', 'read')
  route() {}
}

class ProcessExit extends Error {}

describe('RouteAuditService', () => {
  let exit: jest.SpyInstance;

  const audit = async (controllers: Type[]) => {
    const moduleRef = await Test.createTestingModule({
      imports: [DiscoveryModule],
      controllers,
      providers: [RouteAuditService, ReadinessService],
    })
      .useMocker(() => ({}))
      .compile();
    const readiness = moduleRef.get(ReadinessService);
    try {
      moduleRef.get(RouteAuditService).onApplicationBootstrap();
    } catch (e) {
      if (!(e instanceof ProcessExit)) throw e;
    }
    return readiness;
  };

  beforeEach(() => {
    // Like the real exit, stop execution at the call site
    exit = jest.spyOn(process, 'exit').mockImplementation(() => {
      throw new ProcessExit();
    });
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  it('accepts routes that declare permission and ownership', async () => {
    const readiness = await audit([DeclaredController]);
    expect(exit).not.toHaveBeenCalled();
    readiness.set('rbacSnapshot', true);
    expect(readiness.isReady()).toBe(true);
  });

  it('stops the app when a route has neither @Public nor @RequirePermission', async () => {
    const readiness = await audit([NoPermissionController]);
    expect(exit).toHaveBeenCalledWith(1);
    readiness.set('rbacSnapshot', true);
    expect(readiness.isReady()).toBe(false);
  });

  it('stops the app when a protected route has neither @Ownership nor @NoOwnership', async () => {
    await audit([NoOwnershipController]);
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('passes for every controller of the application', async () => {
    await audit([
      AuthController,
      PasswordController,
      HealthController,
      UsersController,
      AdminUsersController,
      RbacAdminController,
      TransformationsController,
      TransformationHistoryController,
    ]);
    expect(exit).not.toHaveBeenCalled();
  });
});
