import { IsString, MaxLength } from 'class-validator';

import { IsNewPassword } from './is-new-password.decorator';

export class ChangePasswordDto {
  @IsString()
  @MaxLength(128)
  currentPassword: string;

  @IsNewPassword()
  newPassword: string;
}
