import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { ChallengesModule } from '@/modules/auth/challenges/challenges.module';
import { SessionsModule } from '@/modules/auth/sessions/sessions.module';

import { AvatarService } from './avatar.service';
import { User } from './user.entity';
import { PasswordCheckService } from './password-check.service';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { EmailChangeService } from './email-change.service';
import { AccountDeletionService } from './deletion/account-deletion.service';
import { RbacModule } from '../rbac/rbac.module';
import {
  AccountEraser,
  AvatarEraser,
  DataPurgeEraser,
  PersonalDataEraser,
} from './deletion/erasers';
import { ACCOUNT_ERASERS, DeletionWorker } from './deletion/deletion.worker';
import { AdminUsersController } from './admin-users.controller';
import { AdminUsersService } from './admin-users.service';
import { UserBlockingService } from './user-blocking.service';
import { CursorCodec } from '@/core/crypto/cursor-codec';

@Module({
  imports: [
    TypeOrmModule.forFeature([User]),
    ChallengesModule,
    SessionsModule,
    RbacModule,
  ],
  controllers: [UsersController, AdminUsersController],
  providers: [
    UsersService,
    PasswordCheckService,
    AvatarService,
    EmailChangeService,
    AccountDeletionService,
    AvatarEraser,
    PersonalDataEraser,
    DataPurgeEraser,
    {
      provide: ACCOUNT_ERASERS,
      inject: [AvatarEraser, PersonalDataEraser, DataPurgeEraser],
      useFactory: (...erasers: AccountEraser[]) => erasers,
    },
    DeletionWorker,
    AdminUsersService,
    UserBlockingService,
    CursorCodec,
  ],
  exports: [UsersService, PasswordCheckService],
})
export class UsersModule {}
