import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { ChallengesModule } from '@/modules/auth/challenges/challenges.module';

import { AvatarService } from './avatar.service';
import { User } from './user.entity';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { EmailChangeService } from './email-change.service';

@Module({
  imports: [TypeOrmModule.forFeature([User]), ChallengesModule],
  controllers: [UsersController],
  providers: [UsersService, AvatarService, EmailChangeService],
  exports: [UsersService],
})
export class UsersModule {}
