import { KpiMetric, KpiPeriodType } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsEnum, IsNumber, IsOptional, IsString, IsUUID, Matches, Min } from 'class-validator';

export class UpsertKpiTargetDto {
  @IsUUID()
  branchId!: string;

  @IsEnum(KpiPeriodType)
  periodType!: KpiPeriodType;

  @IsString()
  @Matches(/^\d{4}-\d{2}(-\d{2})?$/)
  periodKey!: string;

  @IsEnum(KpiMetric)
  metric!: KpiMetric;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  targetValue!: number;

  @IsOptional()
  @IsUUID()
  ownerEmployeeId?: string | null;
}
