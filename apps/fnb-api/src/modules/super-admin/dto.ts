import { BillingCycle, TenantStatus } from '@prisma/client';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';

export class OnboardTenantDto {
  @IsString()
  @Matches(/^[A-Z0-9_]{3,40}$/, { message: 'Mã tenant chỉ gồm A-Z, 0-9, _ (3-40 ký tự)' })
  code!: string;

  @IsString()
  @Length(2, 120)
  name!: string;

  @IsString()
  @Length(2, 120)
  ownerFullName!: string;

  @IsEmail()
  ownerEmail!: string;

  @IsOptional()
  @IsString()
  @Length(8, 72)
  ownerPassword?: string;

  @IsString()
  @Matches(/^[A-Z0-9_-]{1,20}$/)
  branchCode!: string;

  @IsString()
  @Length(2, 120)
  branchName!: string;

  @IsOptional()
  @IsString()
  branchAddress?: string;

  @IsString()
  planCode!: string;

  @IsEnum(BillingCycle)
  billingCycle!: BillingCycle;

  @IsOptional()
  @IsBoolean()
  trial?: boolean;

  @IsOptional()
  @IsIn(['cafe', 'tea', 'none'])
  sampleData?: 'cafe' | 'tea' | 'none';
}

export class UpdateTenantDto {
  @IsOptional()
  @IsString()
  @Length(2, 120)
  name?: string;
}

export class TenantStatusDto {
  @IsEnum(TenantStatus)
  status!: TenantStatus;

  @IsString()
  @Length(5, 500)
  reason!: string;
}

export class PlanDto {
  @IsString()
  @Matches(/^[A-Z0-9_]{2,30}$/)
  code!: string;

  @IsString()
  @Length(2, 80)
  name!: string;

  @IsInt()
  @Min(0)
  priceMonthly!: number;

  @IsInt()
  @Min(0)
  priceYearly!: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  maxBranches?: number | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  maxPosDevices?: number | null;

  @IsArray()
  @IsString({ each: true })
  features!: string[];

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(90)
  trialDays?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(60)
  graceDays?: number;

  @IsOptional()
  @IsInt()
  sortOrder?: number;
}

export class UpdatePlanDto {
  @IsOptional()
  @IsString()
  @Length(2, 80)
  name?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  priceMonthly?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  priceYearly?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  maxBranches?: number | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  maxPosDevices?: number | null;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  features?: string[];

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(90)
  trialDays?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(60)
  graceDays?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class ChangeSubscriptionDto {
  @IsString()
  planCode!: string;

  @IsEnum(BillingCycle)
  billingCycle!: BillingCycle;

  @IsOptional()
  @IsBoolean()
  trial?: boolean;

  @IsOptional()
  @IsString()
  note?: string;
}

export class RenewSubscriptionDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(36)
  cycles?: number;
}

export class AdjustSubscriptionDto {
  @IsOptional()
  @IsDateString()
  endAt?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(60)
  graceDays?: number;

  @IsString()
  @Length(5, 500)
  note!: string;
}

export class PayInvoiceDto {
  @IsString()
  @Length(2, 40)
  method!: string;

  @IsOptional()
  @IsString()
  note?: string;
}

export class FeatureFlagDto {
  @IsString()
  featureCode!: string;

  /** null removes the override and falls back to the plan. */
  @IsOptional()
  @IsBoolean()
  enabled?: boolean | null;
}

export class SampleDataDto {
  @IsIn(['cafe', 'tea'])
  kind!: 'cafe' | 'tea';
}

export class SupportRequestDto {
  @IsString()
  @Length(10, 500)
  reason!: string;

  @IsInt()
  @Min(5)
  @Max(480)
  durationMinutes!: number;
}
