import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional } from 'class-validator';

import {
  TEXT_FORMATS,
  type TextFormat,
} from '@/modules/transformations/text/text-formats';

export class ConvertQuery {
  @IsIn(TEXT_FORMATS)
  to: TextFormat;

  @IsOptional()
  @Transform(({ value }) => value === 'true')
  @IsBoolean()
  save?: boolean;
}
