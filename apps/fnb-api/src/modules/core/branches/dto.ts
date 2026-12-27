import { IsEnum, IsOptional, IsString, Length } from 'class-validator';
import { BranchStatus } from '@prisma/client';

export class CreateBranchDto {
  @IsString()
  @Length(1, 20)
  code!: string;

  @IsString()
  @Length(1, 120)
  name!: string;

  @IsOptional()
  @IsString()
  address?: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsString()
  taxCode?: string;

  @IsOptional()
  @IsString()
  timezone?: string;

  @IsOptional()
  @IsString()
  businessDayCutoff?: string;
}

export class UpdateBranchDto {
  @IsOptional()
  @IsString()
  @Length(1, 120)
  name?: string;

  @IsOptional()
  @IsString()
  address?: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsString()
  taxCode?: string;

  @IsOptional()
  @IsString()
  timezone?: string;

  @IsOptional()
  @IsString()
  businessDayCutoff?: string;

  @IsOptional()
  @IsEnum(BranchStatus)
  status?: BranchStatus;
}
