import {
  Controller,
  Get,
  HttpCode,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';

import { AppException } from '@/core/errors/app-exception';
import { NoOwnership, RequirePermission } from '@/core/security/decorators';
import type { AuthRequest } from '@/modules/auth/auth.types';
import { ConvertImageQuery } from '@/modules/transformations/dto/convert-image.query';
import { ConvertQuery } from '@/modules/transformations/dto/convert.query';
import { convertImage } from '@/modules/transformations/images/image-converter';
import { RESULT_MIME } from '@/modules/transformations/mime';
import { readLimited } from '@/modules/transformations/read-limited';
import {
  TEXT_DIRECTIONS,
  TEXT_FORMATS,
  type TextFormat,
  convertText,
} from '@/modules/transformations/text/text-formats';
import {
  TransformationHistoryService,
  type TransformationKind,
} from '@/modules/transformations/transformation-history.service';
import { withTimeout } from '@/modules/transformations/with-timeout';

const MAX_TEXT_BYTES = 10 * 1024 * 1024;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const TIMEOUT_MS = 30_000;

@Controller('api')
@NoOwnership()
export class TransformationsController {
  constructor(private readonly history: TransformationHistoryService) {}

  @Get('convert/formats')
  @RequirePermission('transformations', 'convert')
  textFormats() {
    return TEXT_DIRECTIONS;
  }

  @Post('convert')
  @HttpCode(200)
  @RequirePermission('transformations', 'convert')
  async convert(
    @Req() req: AuthRequest,
    @Query() q: ConvertQuery,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    if (!req.isMultipart())
      throw new AppException('unsupported_media_type', 415);
    const file = await req.file();
    if (!file) throw new AppException('bad_request', 400);
    const from = file.filename.split('.').pop()?.toLowerCase() as TextFormat;
    if (!TEXT_FORMATS.includes(from))
      throw new AppException('unsupported_media_type', 415);

    const output = await withTimeout(TIMEOUT_MS, async () => {
      const input = await readLimited(file.file, MAX_TEXT_BYTES);
      return Buffer.from(convertText(input.toString('utf8'), from, q.to));
    });

    await this.finish(req, 'text', from, q.to, output, q.save === true);
    reply.header('Content-Type', RESULT_MIME[q.to]);
    return output;
  }

  @Post('images/convert')
  @HttpCode(200)
  @RequirePermission('transformations', 'convert')
  async convertImage(
    @Req() req: AuthRequest,
    @Query() q: ConvertImageQuery,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    if (!req.isMultipart())
      throw new AppException('unsupported_media_type', 415);
    // Global multipart limit is 10 MB, for images we raise it to 20 MB
    const file = await req.file({ limits: { fileSize: MAX_IMAGE_BYTES } });
    if (!file) throw new AppException('bad_request', 400);

    const result = await withTimeout(TIMEOUT_MS, async () => {
      const input = await readLimited(file.file, MAX_IMAGE_BYTES);
      return convertImage(input, q.to, q.quality);
    });

    await this.finish(
      req,
      'image',
      result.from,
      q.to,
      result.data,
      q.save === true,
    );
    reply.header('Content-Type', RESULT_MIME[q.to]);
    return result.data;
  }

  private async finish(
    req: AuthRequest,
    kind: TransformationKind,
    from: string,
    to: TextFormat | ConvertImageQuery['to'],
    output: Buffer,
    save: boolean,
  ) {
    const item = await this.history.record({
      userId: req.user!.id,
      kind,
      from,
      to,
      outputBytes: output.length,
      save,
    });
    if (save) {
      void this.history.saveResult(item.id, output, RESULT_MIME[to], to);
    }
  }
}
