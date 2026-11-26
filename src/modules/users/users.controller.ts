import { Controller, Get, Param, ParseUUIDPipe, Req } from '@nestjs/common';

import { AppException } from '@/core/errors/app-exception';
import { RequirePermission } from '@/core/security/decorators';
import { assertOwnerOr } from '@/core/security/ownership';
import type { AuthRequest } from '@/modules/auth/auth.types';

import { toSafeProfile } from './safe-profile';
import { UsersService } from './users.service';

@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get(':userId')
  @RequirePermission('users', 'read')
  async getOne(
    @Param('userId', ParseUUIDPipe) userId: string,
    @Req() req: AuthRequest,
  ) {
    assertOwnerOr(req, userId, 'users@read_any');

    const user = await this.users.findById(userId);
    // 404 strictly AFTER the permission check, otherwise ids can be enumerated
    if (!user) throw new AppException('not_found', 404);

    return toSafeProfile(user);
  }
}
