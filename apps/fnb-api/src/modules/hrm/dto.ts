import { Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Min,
  ValidateNested,
} from 'class-validator';

const PERIOD = /^\d{4}-\d{2}$/;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const YMD = /^\d{4}-\d{2}-\d{2}$/;

export class ClockDto {
  @IsString()
  tenantCode!: string;

  @IsUUID()
  branchId!: string;

  @IsUUID()
  deviceId!: string;

  @IsString()
  deviceToken!: string;

  @IsIn(['PIN', 'QR'])
  method!: 'PIN' | 'QR';

  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @IsOptional()
  @IsString()
  pin?: string;

  @IsOptional()
  @IsString()
  qrToken?: string;

  @IsIn(['IN', 'OUT'])
  direction!: 'IN' | 'OUT';

  @IsOptional()
  @IsString()
  punchedAt?: string;
}

export class ProfileDto {
  @IsUUID()
  employeeId!: string;

  @IsIn(['FULL_TIME', 'PART_TIME'])
  contractType!: 'FULL_TIME' | 'PART_TIME';

  @IsIn(['HOURLY', 'SHIFT', 'MONTHLY'])
  payType!: 'HOURLY' | 'SHIFT' | 'MONTHLY';

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  hourlyRate?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  shiftRate?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  monthlyRate?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  allowance?: number;

  @IsOptional()
  @IsString()
  bankAccount?: string;

  @IsOptional()
  @IsString()
  hiredAt?: string;
}

export class ShiftTemplateDto {
  @IsUUID()
  branchId!: string;

  @IsString()
  name!: string;

  @Matches(HHMM)
  startTime!: string;

  @Matches(HHMM)
  endTime!: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  breakMinutes?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  minStaff?: number;
}

export class PayRuleDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  overtimeMultiplier?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  latePenaltyPerMin?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  lateGraceMinutes?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  laborCostTargetPct?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  latePenaltyMaxVnd?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.5)
  standardHoursMonth?: number;
}

export class AdjustmentRequestDto {
  @IsUUID()
  employeeId!: string;

  @Matches(YMD)
  workDate!: string;

  @IsString()
  reason!: string;

  @IsOptional()
  @Matches(HHMM)
  requestedIn?: string;

  @IsOptional()
  @Matches(HHMM)
  requestedOut?: string;
}

export class TimesheetGenerateDto {
  @IsUUID()
  branchId!: string;

  @Matches(PERIOD)
  period!: string;
}

export class AdvanceDto {
  @IsUUID()
  employeeId!: string;

  @IsUUID()
  branchId!: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0.01)
  amount!: number;

  @Matches(PERIOD)
  period!: string;

  @IsOptional()
  @IsIn(['CASH', 'BANK', 'QR'])
  cashAccountType?: 'CASH' | 'BANK' | 'QR';

  @IsString()
  idempotencyKey!: string;
}

export class BonusItemDto {
  @IsUUID()
  employeeId!: string;

  @Type(() => Number)
  @IsNumber()
  amount!: number;
}

export class PayrollComputeDto {
  @IsUUID()
  branchId!: string;

  @Matches(PERIOD)
  period!: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BonusItemDto)
  bonuses?: BonusItemDto[];
}

export class PayrollAdjustDto {
  @IsUUID()
  payrollRunId!: string;

  @IsUUID()
  employeeId!: string;

  @Type(() => Number)
  @IsNumber()
  amount!: number;

  @IsString()
  reason!: string;

  @Matches(PERIOD)
  period!: string;
}

export class TimesheetPatchDto {
  @IsString()
  reason!: string;

  @IsOptional()
  @IsArray()
  lines?: Array<{ employeeId: string; workHours?: number; shiftCount?: number; overtimeHours?: number }>;
}

export class PayrollPatchDto {
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BonusItemDto)
  bonuses?: BonusItemDto[];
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
