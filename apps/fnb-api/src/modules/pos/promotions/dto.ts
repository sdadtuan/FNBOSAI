import { OrderType, PromotionType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

export class PromotionRuleDto {
  @IsOptional()
  @IsUUID()
  menuItemId?: string;

  @IsOptional()
  @IsUUID()
  variantId?: string;

  @IsOptional()
  @IsUUID()
  categoryId?: string;
}

export class PromotionDto {
  @IsString()
  @Matches(/^[A-Z0-9_-]{2,40}$/, { message: 'Mã CTKM chỉ gồm A-Z, 0-9, _ - (2-40 ký tự)' })
  code!: string;

  @IsString()
  @Length(2, 120)
  name!: string;

  @IsEnum(PromotionType)
  type!: PromotionType;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  value!: number;

  @IsOptional()
  @IsInt()
  priority?: number;

  @IsOptional()
  @IsBoolean()
  exclusive?: boolean;

  @IsOptional()
  @IsBoolean()
  requiresVoucher?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  minSubtotal?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  maxDiscount?: number | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  buyQty?: number | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  getQty?: number | null;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  branchIds?: string[] | null;

  @IsOptional()
  @IsArray()
  @IsEnum(OrderType, { each: true })
  orderTypes?: OrderType[] | null;

  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  daysOfWeek?: number[] | null;

  @IsOptional()
  @Matches(/^\d{2}:\d{2}$/)
  startTime?: string | null;

  @IsOptional()
  @Matches(/^\d{2}:\d{2}$/)
  endTime?: string | null;

  @IsDateString()
  startAt!: string;

  @IsDateString()
  endAt!: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PromotionRuleDto)
  rules?: PromotionRuleDto[];
}

export class UpdatePromotionDto {
  @IsOptional()
  @IsString()
  @Length(2, 120)
  name?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  value?: number;

  @IsOptional()
  @IsInt()
  priority?: number;

  @IsOptional()
  @IsBoolean()
  exclusive?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  minSubtotal?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  maxDiscount?: number | null;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  branchIds?: string[] | null;

  @IsOptional()
  @IsArray()
  @IsEnum(OrderType, { each: true })
  orderTypes?: OrderType[] | null;

  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  daysOfWeek?: number[] | null;

  @IsOptional()
  @Matches(/^\d{2}:\d{2}$/)
  startTime?: string | null;

  @IsOptional()
  @Matches(/^\d{2}:\d{2}$/)
  endTime?: string | null;

  @IsOptional()
  @IsDateString()
  startAt?: string;

  @IsOptional()
  @IsDateString()
  endAt?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PromotionRuleDto)
  rules?: PromotionRuleDto[];
}

export class IssueVouchersDto {
  @IsUUID()
  promotionId!: string;

  @IsInt()
  @Min(1)
  @Max(1000)
  quantity!: number;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Z0-9]{0,10}$/)
  prefix?: string;

  /** Optional explicit code (quantity must be 1). */
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z0-9_-]{4,40}$/)
  code?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100000)
  maxUses?: number;

  @IsOptional()
  @IsDateString()
  expiresAt?: string;
}

export class ApplyVoucherDto {
  @IsString()
  @Length(2, 40)
  code!: string;
}

export class ComboItemDto {
  @IsUUID()
  menuItemId!: string;

  @IsOptional()
  @IsUUID()
  variantId?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(20)
  qty?: number;
}

export class ComboDto {
  @IsString()
  @Matches(/^[A-Z0-9_-]{2,40}$/)
  code!: string;

  @IsString()
  @Length(2, 120)
  name!: string;

  @IsInt()
  @Min(0)
  price!: number;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  branchIds?: string[] | null;

  @IsOptional()
  @IsDateString()
  startAt?: string | null;

  @IsOptional()
  @IsDateString()
  endAt?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => ComboItemDto)
  items!: ComboItemDto[];
}

export class UpdateComboDto {
  @IsOptional()
  @IsString()
  @Length(2, 120)
  name?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  price?: number;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  branchIds?: string[] | null;

  @IsOptional()
  @IsDateString()
  startAt?: string | null;

  @IsOptional()
  @IsDateString()
  endAt?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class ComboSelectionDto {
  @IsUUID()
  comboItemId!: string;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  optionIds?: string[];
}

export class AddComboDto {
  @IsUUID()
  comboId!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(20)
  qty?: number;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ComboSelectionDto)
  selections?: ComboSelectionDto[];
}

export class MenuImportDto {
  @IsString()
  @Length(1, 2_000_000)
  csv!: string;
}
