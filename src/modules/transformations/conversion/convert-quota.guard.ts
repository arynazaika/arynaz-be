import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { FastifyReply } from 'fastify';

import { ConfigService } from '@/core/config/config.service';
import { AppException } from '@/core/errors/app-exception';
import { RateLimitService } from '@/core/rate-limit/rate-limit.service';
import type { AuthRequest } from '@/modules/auth/auth.types';

/**
 * Conversion quota, shared by the text and image routes and independent of the
 * global throttler. Use it with @UseGuards: route guards run after the global
 * ones, so the user is already known and allowed to convert.
 */
@Injectable()
export class ConvertQuotaGuard implements CanActivate {
  constructor(
    private readonly limits: RateLimitService,
    private readonly config: ConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const req = http.getRequest<AuthRequest>();
    const reply = http.getResponse<FastifyReply>();

    // The user goes first: a blocked user must not use up the quota of the IP
    await this.hit(
      `convert:user:${req.user!.id}`,
      Number(this.config.get('CONVERT_QUOTA_USER_LIMIT')),
      reply,
    );
    await this.hit(
      `convert:ip:${req.ip}`,
      Number(this.config.get('CONVERT_QUOTA_IP_LIMIT')),
      reply,
    );
    return true;
  }

  private async hit(key: string, limit: number, reply: FastifyReply) {
    const ttl = Number(this.config.get('CONVERT_QUOTA_TTL'));
    const { hits, secondsLeft } = await this.limits.hit(key, ttl);
    if (hits <= limit) return;

    reply.header('Retry-After', Math.max(1, secondsLeft));
    throw new AppException('rate_limit_exceeded', 429);
  }
}
