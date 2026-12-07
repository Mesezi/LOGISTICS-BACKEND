import { IsDateString, IsEnum, IsOptional, IsString } from 'class-validator';
import { PayMode } from '../../generated/prisma/client.js';

export class SettlePaymentDto {
  @IsEnum(PayMode)
  mode: PayMode;

  @IsOptional()
  @IsString()
  bank_name?: string;

  @IsOptional()
  @IsString()
  note?: string;

  @IsOptional()
  @IsString()
  reference?: string;

  @IsOptional()
  @IsDateString()
  paid_at?: string;
}
