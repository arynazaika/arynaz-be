import {
  Controller,
  Get,
  HttpCode,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';

import { AppException } from '@/core/errors/app-exception';
import { NoOwnership, RequirePermission } from '@/core/security/decorators';
import type { AuthRequest } from '@/modules/auth/auth.types';
import {
  ConversionPoolService,
  type ConversionResult,
} from '@/modules/transformations/conversion/conversion-pool.service';
import { ConvertQuotaGuard } from '@/modules/transformations/conversion/convert-quota.guard';
import { ConvertImageQuery } from '@/modules/transformations/dto/convert-image.query';
import { ConvertQuery } from '@/modules/transformations/dto/convert.query';
import { RESULT_MIME } from '@/modules/transformations/mime';
import { readLimited } from '@/modules/transformations/read-limited';
import {
  TEXT_DIRECTIONS,
  TEXT_FORMATS,
  type TextFormat,
} from '@/modules/transformations/text/text-formats';
import {
  TransformationHistoryService,
  type TransformationKind,
} from '@/modules/transformations/transformation-history.service';
import { withDeadline } from '@/modules/transformations/with-deadline';

const MAX_TEXT_BYTES = 10 * 1024 * 1024;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

@Controller('api')
@NoOwnership()
export class TransformationsController {
  constructor(
    private readonly history: TransformationHistoryService,
    private readonly pool: ConversionPoolService,
  ) {}

  @Get('convert/formats')
  @RequirePermission('transformations', 'convert')
  textFormats() {
    return TEXT_DIRECTIONS;
  }

  @Post('convert')
  @HttpCode(200)
  @RequirePermission('transformations', 'convert')
  @UseGuards(ConvertQuotaGuard)
  async convert(
    @Req() req: AuthRequest,
    @Query() q: ConvertQuery,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    if (!req.isMultipart())
      throw new AppException('unsupported_media_type', 415);

    const result = await this.runLimited(req, reply, async (signal) => {
      const file = await req.file();
      if (!file) throw new AppException('bad_request', 400);
      const from = file.filename.split('.').pop()?.toLowerCase() as TextFormat;
      if (!TEXT_FORMATS.includes(from))
        throw new AppException('unsupported_media_type', 415);

      const input = await readLimited(file.file, MAX_TEXT_BYTES, signal);
      return this.pool.run({ kind: 'text', input, from, to: q.to }, signal);
    });

    await this.finish(
      req,
      'text',
      result.from,
      q.to,
      result.data,
      q.save === true,
    );
    reply.header('Content-Type', RESULT_MIME[q.to]);
    return result.data;
  }

  @Post('images/convert')
  @HttpCode(200)
  @RequirePermission('transformations', 'convert')
  @UseGuards(ConvertQuotaGuard)
  async convertImage(
    @Req() req: AuthRequest,
    @Query() q: ConvertImageQuery,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    if (!req.isMultipart())
      throw new AppException('unsupported_media_type', 415);

    const result = await this.runLimited(req, reply, async (signal) => {
      // Global multipart limit is 10 MB, for images we raise it to 20 MB
      const file = await req.file({ limits: { fileSize: MAX_IMAGE_BYTES } });
      if (!file) throw new AppException('bad_request', 400);

      const input = await readLimited(file.file, MAX_IMAGE_BYTES, signal);
      return this.pool.run(
        {
          kind: 'image',
          input,
          to: q.to,
          quality: q.quality,
          timeoutSeconds: Math.ceil(this.pool.timeoutMs / 1000),
        },
        signal,
      );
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

  /** The deadline covers the upload, the wait in the queue and the conversion */
  private runLimited(
    req: AuthRequest,
    reply: FastifyReply,
    work: (signal: AbortSignal) => Promise<ConversionResult>,
  ): Promise<ConversionResult> {
    return this.pool.withUserSlot(req.user!.id, () =>
      withDeadline(this.pool.timeoutMs, reply.raw, work),
    );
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
