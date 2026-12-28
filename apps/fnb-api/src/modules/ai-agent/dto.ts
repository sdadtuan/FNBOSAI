import { IsEnum, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { AiAnomalySeverity, AiAnomalyStatus, AiBriefPeriodType } from '@prisma/client';

export class ChatDto {
  @IsString()
  @MaxLength(4000)
  message!: string;

  @IsOptional()
  @IsUUID()
  conversationId?: string;

  @IsOptional()
  @IsUUID()
  branchId?: string;
}

export class BriefGenerateDto {
  @IsOptional()
  @IsEnum(AiBriefPeriodType)
  periodType?: AiBriefPeriodType;

  @IsOptional()
  @IsUUID()
  branchId?: string;
}

export class DraftRejectDto {
  @IsString()
  @MaxLength(500)
  note!: string;
}

export class AnomalyStatusDto {
  @IsEnum(AiAnomalyStatus)
  status!: AiAnomalyStatus;
}

export class AnomalyListQuery {
  @IsOptional()
  @IsEnum(AiAnomalyStatus)
  status?: AiAnomalyStatus;

  @IsOptional()
  @IsEnum(AiAnomalySeverity)
  severity?: AiAnomalySeverity;

  @IsOptional()
  @IsUUID()
  branchId?: string;
}