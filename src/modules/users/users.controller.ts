import '@fastify/multipart';
import type { FastifyReply } from 'fastify';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Req,
  Res,
  StreamableFile,
  Headers,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';

import { AppException } from '@/core/errors/app-exception';
import {
  AllowUserStatuses,
  Ownership,
  RequirePermission,
} from '@/core/security/decorators';
import type { AuthRequest } from '@/modules/auth/auth.types';

import { toSafeProfile } from './safe-profile';
import { UsersService } from './users.service';
import { PasswordCheckService } from './password-check.service';
import { AvatarService } from './avatar.service';
import { EmailChangeService } from './email-change.service';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { DeleteAccountDto } from './dto/delete-account.dto';
import { ConfirmEmailChangeDto } from './dto/confirm-email-change.dto';
import { UserStatus } from './user.entity';
import { AccountDeletionService } from './deletion/account-deletion.service';

@Controller('users')
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly passwordCheck: PasswordCheckService,
    private readonly avatars: AvatarService,
    private readonly emailChange: EmailChangeService,
    private readonly deletion: AccountDeletionService,
  ) {}

  @Get(':userId')
  @RequirePermission('users', 'read')
  @Ownership('users@read_any', { param: 'userId' })
  async getOne(@Param('userId', ParseUUIDPipe) userId: string) {
    const user = await this.users.findById(userId);
    if (!user) throw new AppException('not_found', 404);

    return toSafeProfile(user);
  }

  @Put(':userId/photo')
  @RequirePermission('users', 'update')
  @Ownership('users@update_any', { param: 'userId' })
  async uploadPhoto(
    @Param('userId', ParseUUIDPipe) userId: string,
    @Req() req: AuthRequest,
  ) {
    if (!req.isMultipart())
      throw new AppException('unsupported_media_type', 415);
    const file = await req.file();
    if (!file) throw new AppException('bad_request', 400);

    const buffer = await file.toBuffer();
    return toSafeProfile(await this.avatars.replace(userId, buffer));
  }

  @Get(':userId/photo')
  @RequirePermission('users', 'read')
  @Ownership('users@read_any', { param: 'userId' })
  @Header('Cache-Control', 'private, no-cache')
  async getPhoto(@Param('userId', ParseUUIDPipe) userId: string) {
    const stream = await this.avatars.open(userId);
    return new StreamableFile(stream, {
      type: 'image/webp',
      disposition: 'inline',
    });
  }

  @Delete(':userId/photo')
  @RequirePermission('users', 'update')
  @Ownership('users@update_any', { param: 'userId' })
  async deletePhoto(@Param('userId', ParseUUIDPipe) userId: string) {
    return toSafeProfile(await this.avatars.remove(userId));
  }

  @Patch(':userId')
  @RequirePermission('users', 'update')
  @Ownership('users@update_any', { param: 'userId' })
  async update(
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() dto: UpdateProfileDto,
    @Req() req: AuthRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    if (dto.email !== undefined) {
      const target = await this.users.findById(userId);
      if (!target) throw new AppException('not_found', 404);
      if (dto.email !== target.email) {
        await this.passwordCheck.verify(
          req.user!,
          req.sessionId!,
          dto.currentPassword,
        );
      }
    }

    const user = await this.users.updateProfile(userId, {
      displayName: dto.displayName,
    });

    if (dto.email !== undefined && dto.email !== user.email) {
      reply.status(202);
      return this.emailChange.request(userId, dto.email);
    }
    return toSafeProfile(user);
  }

  /**
   * Second step of the email change started by PATCH /users/:userId.
   * Tokens are bound to the user id, not the email, so the session stays.
   */
  @Post(':userId/email/confirm')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @RequirePermission('users', 'update')
  @Ownership('users@update_any', { param: 'userId' })
  async confirmEmailChange(
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() dto: ConfirmEmailChangeDto,
  ) {
    return toSafeProfile(
      await this.emailChange.confirm(userId, dto.attemptId, dto.code),
    );
  }

  @Delete(':userId')
  @HttpCode(202)
  @AllowUserStatuses(UserStatus.Active, UserStatus.Deleting, UserStatus.Deleted)
  @RequirePermission('users', 'delete')
  @Ownership('users@delete_any', { param: 'userId' })
  async remove(
    @Param('userId', ParseUUIDPipe) userId: string,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Req() req: AuthRequest,
    @Body() dto?: DeleteAccountDto,
  ) {
    const target = await this.users.findById(userId);
    if (!target) throw new AppException('not_found', 404);

    const started =
      target.status === UserStatus.Deleting ||
      target.status === UserStatus.Deleted;
    if (!started) {
      await this.passwordCheck.verify(
        req.user!,
        req.sessionId!,
        dto?.currentPassword,
      );
    }
    return this.deletion.request(userId, idempotencyKey);
  }
}
