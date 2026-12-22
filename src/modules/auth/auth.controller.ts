import { Body, Controller, HttpCode, Ip, Post, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';

import { toSafeProfile } from '@/modules/users/safe-profile';

import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { Public } from '@/core/security/decorators';
import { AuthCookies } from './auth-cookies.service';
import { Throttle } from '@nestjs/throttler';
import { ConfirmDto, ResendDto } from './dto/confirm-challenge.dto';

@Controller('auth')
@Public()
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly cookies: AuthCookies,
  ) {}

  @Post('register')
  async register(
    @Body() dto: RegisterDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const result = await this.auth.register(dto);

    if (result.status === 'pending') {
      reply.status(202); // Accepted: check your email
      return result.challenge;
    }
    reply.status(201); // Created
    return toSafeProfile(result.user);
  }

  @Public()
  @Post('register/confirm')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async confirmRegistration(
    @Body() dto: ConfirmDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const [attemptId, secret] = challengeCredentials(dto);
    const user = await this.auth.confirmRegistration(attemptId, secret);
    this.cookies.set(reply, await this.auth.issueTokens(user.id));
    return toSafeProfile(user);
  }

  @Public()
  @Post('register/resend')
  @HttpCode(202)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  resendRegistration(@Body() dto: ResendDto) {
    return this.auth.resendRegistration(dto.attemptId);
  }

  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } }) // 30 per minute per IP
  async login(
    @Body() dto: LoginDto,
    @Ip() ip: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const user = await this.auth.login(dto, ip);

    if (this.auth.loginConfirmationEnabled()) {
      reply.status(202); // Accepted: check your email, no cookies yet
      return this.auth.startLoginChallenge(user);
    }

    this.cookies.set(reply, await this.auth.issueTokens(user.id));
    return toSafeProfile(user);
  }

  @Post('login/confirm')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async confirmLogin(
    @Body() dto: ConfirmDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const [attemptId, secret] = challengeCredentials(dto);
    const user = await this.auth.confirmLogin(attemptId, secret);
    this.cookies.set(reply, await this.auth.issueTokens(user.id));
    return toSafeProfile(user);
  }

  @Post('refresh')
  @HttpCode(204)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async refresh(
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    this.cookies.set(
      reply,
      await this.auth.refreshTokens(req.cookies.refresh_token),
    );
  }

  @Post('logout')
  @HttpCode(204)
  async logout(
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    this.cookies.clear(reply);
    await this.auth.logout(req.cookies.refresh_token);
  }
}

/** Magic link: "attemptId.secret"; OTP: two fields. ConfirmDto already checked the format. */
function challengeCredentials(dto: ConfirmDto): [string, string] {
  return dto.token
    ? (dto.token.split('.') as [string, string])
    : [dto.attemptId!, dto.code!];
}
