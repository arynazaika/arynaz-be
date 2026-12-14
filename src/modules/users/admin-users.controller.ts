import { Controller, Get, Query } from '@nestjs/common';

import { AdminUsersService } from './admin-users.service';
import { ListUsersQuery } from './dto/list-users.query';
import { NoOwnership, RequirePermission } from '@/core/security/decorators';

@Controller('admin/users')
export class AdminUsersController {
  constructor(private readonly service: AdminUsersService) {}

  @Get()
  @RequirePermission('users', 'list')
  @NoOwnership()
  list(@Query() q: ListUsersQuery) {
    return this.service.list(q);
  }
}
