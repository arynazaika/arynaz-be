import { applyDecorators } from '@nestjs/common';
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

export const IsNewPassword = () =>
  applyDecorators(
    IsString(),
    MinLength(8),
    MaxLength(128),
    Matches(/\p{L}/u, { message: 'password must contain at least one letter' }),
    Matches(/\d/, { message: 'password must contain at least one digit' }),
  );
