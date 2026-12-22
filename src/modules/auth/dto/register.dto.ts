import { Transform } from 'class-transformer';
import { IsEmail, MaxLength } from 'class-validator';

import { IsNewPassword } from './is-new-password.decorator';

export class RegisterDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254)
  email: string;

  @IsNewPassword()
  password: string;
}
