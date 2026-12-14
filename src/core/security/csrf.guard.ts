import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';

import { ConfigService } from '@/core/config/config.service';
import { AppException } from '../errors/app-exception';

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const CROSS_FETCH_SITES = new Set(['same-site', 'cross-site']);

/**
 * CSRF protection for state-changing requests coming from a foreign origin:
 * Origin must be whitelisted and X-CSRF-Protection: 1 must be present.
 * Same-origin requests and requests without browser origin markers pass.
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  private readonly allowedOrigins: Set<string>;

  constructor(config: ConfigService) {
    this.allowedOrigins = new Set(
      config
        .get('CORS_ALLOWED_ORIGINS')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    );
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    if (!UNSAFE_METHODS.has(request.method)) return true;
    if (!this.isCrossOrigin(request)) return true;

    const rejected = () => new AppException('csrf_rejected', 403);

    const origin = request.headers.origin;
    if (!origin || !this.allowedOrigins.has(origin)) throw rejected();
    if (request.headers['x-csrf-protection'] !== '1') throw rejected();

    return true;
  }

  /** Origin differs from the API's own origin, or the browser marked the request as cross-site */
  private isCrossOrigin(request: FastifyRequest): boolean {
    const fetchSite = request.headers['sec-fetch-site'];
    if (typeof fetchSite === 'string' && CROSS_FETCH_SITES.has(fetchSite)) {
      return true;
    }

    const origin = request.headers.origin;
    if (!origin) return false;
    // trustProxy is on, so protocol/host reflect X-Forwarded-Proto/Host
    return origin !== `${request.protocol}://${request.host}`;
  }
}
