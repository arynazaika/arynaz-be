import { ExecutionContext, HttpException } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';
import { CsrfGuard } from './csrf.guard';

const API_HOST = 'api.example.com';
const ALLOWED = 'https://app.example.com';

describe('CsrfGuard', () => {
  const guard = new CsrfGuard({
    get: () => ` ${ALLOWED} , https://admin.example.com,, `,
  } as unknown as ConfigService);

  const run = (method: string, headers: Record<string, string> = {}) => {
    const req = { method, headers, protocol: 'https', host: API_HOST };
    return () =>
      guard.canActivate({
        switchToHttp: () => ({ getRequest: () => req }),
      } as unknown as ExecutionContext);
  };

  const expectRejected = (fn: () => boolean) => {
    let error: unknown;
    try {
      fn();
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(403);
    expect((error as HttpException).getResponse()).toMatchObject({
      code: 'csrf_rejected',
    });
  };

  describe('safe methods', () => {
    it.each(['GET', 'HEAD', 'OPTIONS'])(
      'lets cross-origin %s through without checks',
      (method) => {
        expect(
          run(method, {
            origin: 'https://evil.com',
            'sec-fetch-site': 'cross-site',
          })(),
        ).toBe(true);
      },
    );
  });

  describe.each(['POST', 'PUT', 'PATCH', 'DELETE'])('%s', (method) => {
    describe('same-origin requests', () => {
      it('passes without the CSRF header when Origin is the API itself', () => {
        expect(run(method, { origin: `https://${API_HOST}` })()).toBe(true);
      });

      it('passes with Sec-Fetch-Site: same-origin', () => {
        expect(run(method, { 'sec-fetch-site': 'same-origin' })()).toBe(true);
      });

      it('passes without Origin and Sec-Fetch-Site (non-browser client)', () => {
        expect(run(method)()).toBe(true);
      });
    });

    describe('cross-origin requests', () => {
      it('pass with a whitelisted Origin and X-CSRF-Protection: 1', () => {
        expect(
          run(method, { origin: ALLOWED, 'x-csrf-protection': '1' })(),
        ).toBe(true);
      });

      it('reject a whitelisted Origin without the header', () => {
        expectRejected(run(method, { origin: ALLOWED }));
      });

      it.each(['0', 'true', ''])('reject X-CSRF-Protection: "%s"', (value) => {
        expectRejected(
          run(method, { origin: ALLOWED, 'x-csrf-protection': value }),
        );
      });

      it('reject a foreign Origin even with the header', () => {
        expectRejected(
          run(method, {
            origin: 'https://evil.com',
            'x-csrf-protection': '1',
          }),
        );
      });

      it('reject Origin: null', () => {
        expectRejected(
          run(method, { origin: 'null', 'x-csrf-protection': '1' }),
        );
      });

      it('reject an Origin that only differs by scheme', () => {
        expectRejected(
          run(method, {
            origin: 'http://app.example.com',
            'x-csrf-protection': '1',
          }),
        );
      });

      it.each(['cross-site', 'same-site'])(
        'reject Sec-Fetch-Site: %s without Origin',
        (site) => {
          expectRejected(
            run(method, { 'sec-fetch-site': site, 'x-csrf-protection': '1' }),
          );
        },
      );

      it('treat Sec-Fetch-Site: same-site as cross-origin (header required)', () => {
        expectRejected(
          run(method, { origin: ALLOWED, 'sec-fetch-site': 'same-site' }),
        );
      });
    });
  });

  it('trims whitelist entries and ignores empty ones', () => {
    expect(
      run('POST', {
        origin: 'https://admin.example.com',
        'x-csrf-protection': '1',
      })(),
    ).toBe(true);
    expectRejected(run('POST', { origin: '', 'sec-fetch-site': 'cross-site' }));
  });
});
