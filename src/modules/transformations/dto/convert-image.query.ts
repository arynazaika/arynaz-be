import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';

import {
  IMAGE_OUTPUT_FORMATS,
  type ImageOutputFormat,
} from '@/modules/transformations/mime';

export class ConvertImageQuery {
  @IsIn(IMAGE_OUTPUT_FORMATS)
  to: ImageOutputFormat;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  quality: number = 80;

  @IsOptional()
  @Transform(({ value }) => value === 'true')
  @IsBoolean()
  save?: boolean;
}
