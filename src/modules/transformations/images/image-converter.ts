import sharp from 'sharp';

import { AppException } from '@/core/errors/app-exception';
import { sanitizeSvg } from '@/modules/transformations/images/sanitize-svg';
import type { ImageOutputFormat } from '@/modules/transformations/mime';

const MAX_SIDE = 4096;
const MAX_PIXELS = MAX_SIDE * MAX_SIDE;
const INPUT_FORMATS = new Set(['png', 'jpeg', 'svg']);

export interface ConvertedImage {
  from: string;
  data: Buffer;
}

export async function convertImage(
  input: Buffer,
  to: ImageOutputFormat,
  quality: number,
  timeoutSeconds: number,
): Promise<ConvertedImage> {
  // SVG should be sanitized BEFORE passing it to sharp
  const head = input.subarray(0, 1024).toString('utf8');
  const source = /<svg[\s>]/i.test(head)
    ? Buffer.from(safeSanitize(input.toString('utf8')))
    : input;

  // 1. Read only the header: format and dimensions. Pixels are not unpacked yet
  const meta = await sharp(source, { limitInputPixels: MAX_PIXELS })
    .metadata()
    .catch(() => {
      throw new AppException('bad_request', 400);
    });
  if (!meta.format || !INPUT_FORMATS.has(meta.format)) {
    throw new AppException('unsupported_media_type', 415);
  }
  if (
    !meta.width ||
    !meta.height ||
    meta.width > MAX_SIDE ||
    meta.height > MAX_SIDE
  ) {
    throw new AppException('bad_request', 400);
  }

  // 2. Convert. limitInputPixels is a safeguard against "bombs" whose header lies
  // Killing the thread does not interrupt native code, so sharp needs its own timeout
  let image = sharp(source, { limitInputPixels: MAX_PIXELS })
    .rotate()
    .timeout({ seconds: timeoutSeconds });
  image =
    to === 'jpeg'
      ? image.flatten({ background: '#ffffff' }).jpeg({ quality })
      : image.png();

  try {
    return { from: meta.format, data: await image.toBuffer() };
  } catch {
    throw new AppException('bad_request', 400);
  }
}

function safeSanitize(text: string): string {
  try {
    return sanitizeSvg(text);
  } catch (err) {
    if (err instanceof AppException) throw err;
    throw new AppException('bad_request', 400);
  }
}
