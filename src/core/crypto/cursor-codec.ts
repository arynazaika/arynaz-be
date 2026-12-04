import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { AppException } from '@/core/errors/app-exception';
import { hmacHex, safeEqualHex } from './crypto.util';

@Injectable()
export class CursorCodec {
  private readonly key: string;

  constructor(config: ConfigService) {
    this.key = hmacHex(
      config.getOrThrow<string>('LOGIN_CHALLENGE_HMAC_KEY'),
      'cursor-signing-v1',
    );
  }

  encode(data: object): string {
    const body = Buffer.from(JSON.stringify(data)).toString('base64url');
    return `${body}.${hmacHex(this.key, body)}`;
  }

  decode<T>(cursor: string): T {
    const [body, sig] = cursor.split('.');
    if (!body || !sig || !safeEqualHex(sig, hmacHex(this.key, body))) {
      throw new AppException('bad_request', 400);
    }
    try {
      return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as T;
    } catch {
      throw new AppException('bad_request', 400);
    }
  }
}
