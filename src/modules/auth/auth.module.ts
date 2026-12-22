import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';

import { UsersModule } from '@/modules/users/users.module';

import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AuthCookies } from './auth-cookies.service';
import { PasswordController } from './password.controller';
import { PasswordService } from './password.service';
import { ChallengesModule } from './challenges/challenges.module';
import { SessionsModule } from './sessions/sessions.module';

@Module({
  imports: [
    UsersModule,
    ChallengesModule,
    SessionsModule,
    JwtModule.register({ global: true }),
  ],
  controllers: [AuthController, PasswordController],
  providers: [AuthService, AuthCookies, PasswordService],
})
export class AuthModule {}
