import { IsOptional, IsUUID, Matches, ValidateIf } from 'class-validator';

export class ConfirmDto {
  // magic link. @IsOptional: without it an OTP body (no token) fails here
  @IsOptional()
  @Matches(/^[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/)
  token?: string;

  // OTP: required if token is not provided
  @ValidateIf((o: ConfirmDto) => !o.token)
  @IsUUID()
  attemptId?: string;

  @ValidateIf((o: ConfirmDto) => !o.token)
  @Matches(/^\d{6}$/)
  code?: string;
}

export class ResendDto {
  @IsUUID()
  attemptId!: string;
}
