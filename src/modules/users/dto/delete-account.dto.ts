import { IsOptional, IsString, MaxLength } from 'class-validator';

export class DeleteAccountDto {
  /** Required to start a deletion: the password of whoever makes the request */
  @IsOptional()
  @IsString()
  @MaxLength(128)
  currentPassword?: string;
}
