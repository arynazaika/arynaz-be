import {
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';

export const hmacHex = (key: string, value: string) =>
  createHmac('sha256', key).update(value).digest('hex');

export const safeEqualHex = (a: string, b: string): boolean => {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && timingSafeEqual(x, y);
};

export const newOtp = () => randomInt(0, 1_000_000).toString().padStart(6, '0');

export const newLinkSecret = () => randomBytes(32).toString('base64url');
