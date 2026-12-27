import { Type } from 'class-transformer';
import {
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Min,
} from 'class-validator';

export class CashbookCreateDto {
  @IsUUID()
  branchId!: string;

  @IsUUID()
  categoryId!: string;

  @IsIn(['IN', 'OUT'])
  direction!: 'IN' | 'OUT';

  @Type(() => Number)
  @IsNumber()
  @Min(0.01)
  amount!: number;

  @IsString()
  occurredAt!: string;

  @IsOptional()
  @IsString()
  note?: string;

  @IsOptional()
  @IsString()
  attachmentUrl?: string;

  @IsOptional()
  @IsIn(['CASH', 'BANK', 'QR'])
  cashAccountType?: 'CASH' | 'BANK' | 'QR';
}

export class DepositDto {
  @IsUUID()
  branchId!: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0.01)
  amount!: number;
}

export class ReverseCashbookDto {
  @IsString()
  reason!: string;

  @IsOptional()
  @IsString()
  occurredAt?: string;
}

export class PayablePayDto {
  @Type(() => Number)
  @IsNumber()
  @Min(0.01)
  amount!: number;

  @IsString()
  idempotencyKey!: string;

  @IsOptional()
  @IsIn(['CASH', 'BANK', 'QR'])
  cashAccountType?: 'CASH' | 'BANK' | 'QR';

  @IsOptional()
  @IsString()
  occurredAt?: string;
}

export class PeriodDto {
  @IsString()
  period!: string;
}

export class FixedCostDto {
  @IsString()
  name!: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0.01)
  amount!: number;

  @IsOptional()
  @IsString()
  frequency?: string;

  @IsIn(['REVENUE', 'FIXED_RATIO'])
  allocationMethod!: 'REVENUE' | 'FIXED_RATIO';

  @IsString()
  startPeriod!: string;

  @IsOptional()
  @IsUUID()
  branchId?: string;

  @IsOptional()
  @IsUUID()
  categoryId?: string;
}
