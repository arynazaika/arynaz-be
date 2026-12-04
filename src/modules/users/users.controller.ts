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
  Put,
  Req,
  Res,
  StreamableFile,
  Headers,
} from '@nestjs/common';

import { AppException } from '@/core/errors/app-exception';
import { RequirePermission } from '@/core/security/decorators';
import { assertOwnerOr } from '@/core/security/ownership';
import type { AuthRequest } from '@/modules/auth/auth.types';

import { toSafeProfile } from './safe-profile';
import { UsersService } from './users.service';
import { AvatarService } from './avatar.service';
import { EmailChangeService } from './email-change.service';
import { UpdateProfileDto } from './dto/pdate-profile.dto';
import { AccountDeletionService } from './deletion/account-deletion.service';

@Controller('users')
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly avatars: AvatarService,
    private readonly emailChange: EmailChangeService,
    private readonly deletion: AccountDeletionService,
  ) {}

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

  @Put(':userId/photo')
  @RequirePermission('users', 'update')
  async uploadPhoto(
    @Param('userId', ParseUUIDPipe) userId: string,
    @Req() req: AuthRequest,
  ) {
    // Permission check: either the user is updating their own profile, or they have the "update_any" permission
    assertOwnerOr(req, userId, 'users@update_any');

    if (!req.isMultipart())
      throw new AppException('unsupported_media_type', 415);
    const file = await req.file();
    if (!file) throw new AppException('bad_request', 400);

    const buffer = await file.toBuffer();
    return toSafeProfile(await this.avatars.replace(userId, buffer));
  }

  @Get(':userId/photo')
  @RequirePermission('users', 'read')
  @Header('Cache-Control', 'private, no-cache')
  async getPhoto(
    @Param('userId', ParseUUIDPipe) userId: string,
    @Req() req: AuthRequest,
  ) {
    assertOwnerOr(req, userId, 'users@read_any');
    const stream = await this.avatars.open(userId);
    return new StreamableFile(stream, {
      type: 'image/webp',
      disposition: 'inline',
    });
  }

  @Delete(':userId/photo')
  @RequirePermission('users', 'update')
  async deletePhoto(
    @Param('userId', ParseUUIDPipe) userId: string,
    @Req() req: AuthRequest,
  ) {
    assertOwnerOr(req, userId, 'users@update_any');
    return toSafeProfile(await this.avatars.remove(userId));
  }

  @Patch(':userId')
  @RequirePermission('users', 'update')
  async update(
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() dto: UpdateProfileDto,
    @Req() req: AuthRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    assertOwnerOr(req, userId, 'users@update_any');

    const user = await this.users.updateProfile(userId, {
      displayName: dto.displayName,
    });

    if (dto.email !== undefined && dto.email !== user.email) {
      reply.status(202);
      return this.emailChange.request(userId, dto.email);
    }
    return toSafeProfile(user);
  }

  @Delete(':userId')
  @HttpCode(202)
  @RequirePermission('users', 'delete')
  async remove(
    @Param('userId', ParseUUIDPipe) userId: string,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Req() req: AuthRequest,
  ) {
    // Permission check: either the user is deleting their own account, or they have the "delete_any" permission
    assertOwnerOr(req, userId, 'users@delete_any');
    return this.deletion.request(userId, idempotencyKey);
  }
}
