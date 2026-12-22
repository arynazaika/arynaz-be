import {
  Body,
  Controller,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { FastifyReply } from 'fastify';

import { AppException } from '@/core/errors/app-exception';
import { Ownership, RequirePermission } from '@/core/security/decorators';

import { AuthCookies } from './auth-cookies.service';
import { AuthService } from './auth.service';
import type { AuthRequest } from './auth.types';
import { ChangePasswordDto } from './dto/change-password.dto';
import { PasswordService } from './password.service';

@Controller('users')
export class PasswordController {
  constructor(
    private readonly passwords: PasswordService,
    private readonly auth: AuthService,
    private readonly cookies: AuthCookies,
  ) {}

  @Post(':userId/password')
  @HttpCode(204)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @RequirePermission('users', 'update')
  @Ownership('users@update_any', { param: 'userId' })
  async change(
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() dto: ChangePasswordDto,
    @Req() req: AuthRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    // users@update_any lets admins past @Ownership, but nobody may change
    // someone else's password
    const user = req.user!;
    if (user.id !== userId.toLowerCase()) {
      throw new AppException('ownership_denied', 403);
    }

    const updated = await this.passwords.change(
      user,
      req.sessionId!,
      dto.currentPassword,
      dto.newPassword,
    );
    this.cookies.set(reply, await this.auth.issueTokens(updated));
  }
}
