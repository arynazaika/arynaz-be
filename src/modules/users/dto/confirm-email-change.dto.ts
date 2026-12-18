import { IsUUID, Matches } from 'class-validator';

export class ConfirmEmailChangeDto {
  @IsUUID()
  attemptId!: string;

  @Matches(/^\d{6}$/)
  code!: string;
}
