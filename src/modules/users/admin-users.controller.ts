import {
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';

import { AdminUsersService } from './admin-users.service';
import { ListUsersQuery } from './dto/list-users.query';
import { toSafeProfile } from './safe-profile';
import { UserBlockingService } from './user-blocking.service';
import { NoOwnership, RequirePermission } from '@/core/security/decorators';
import type { AuthRequest } from '@/modules/auth/auth.types';

@Controller('admin/users')
export class AdminUsersController {
  constructor(
    private readonly service: AdminUsersService,
    private readonly blocking: UserBlockingService,
  ) {}

  @Get()
  @RequirePermission('users', 'list')
  @NoOwnership()
  list(@Query() q: ListUsersQuery) {
    return this.service.list(q);
  }

  @Post(':userId/block')
  @HttpCode(200)
  @RequirePermission('users', 'block')
  @NoOwnership()
  async block(
    @Param('userId', ParseUUIDPipe) userId: string,
    @Req() req: AuthRequest,
  ) {
    return toSafeProfile(await this.blocking.block(userId, req.user!.id));
  }

  @Post(':userId/unblock')
  @HttpCode(200)
  @RequirePermission('users', 'block')
  @NoOwnership()
  async unblock(
    @Param('userId', ParseUUIDPipe) userId: string,
    @Req() req: AuthRequest,
  ) {
    return toSafeProfile(await this.blocking.unblock(userId, req.user!.id));
  }
}
