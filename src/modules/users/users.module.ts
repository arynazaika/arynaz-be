import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { ChallengesModule } from '@/modules/auth/challenges/challenges.module';

import { AvatarService } from './avatar.service';
import { User } from './user.entity';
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

@Module({
  imports: [TypeOrmModule.forFeature([User]), ChallengesModule, RbacModule],
  controllers: [UsersController],
  providers: [
    UsersService,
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
  ],
  exports: [UsersService],
})
export class UsersModule {}
