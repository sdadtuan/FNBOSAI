import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ConnectionType, PrinterType, SelectionType } from '@prisma/client';

export class CreateCategoryDto {
  @IsString()
  @Length(1, 80)
  name!: string;

  @IsOptional()
  @IsUUID()
  parentId?: string;

  @IsOptional()
  @IsInt()
  sortOrder?: number;
}

export class UpdateCategoryDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsUUID()
  parentId?: string | null;

  @IsOptional()
  @IsInt()
  sortOrder?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class VariantInputDto {
  @IsString()
  name!: string;

  @IsInt()
  @Min(0)
  price!: number;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;

  @IsOptional()
  @IsInt()
  sortOrder?: number;
}

export class CreateMenuItemDto {
  @IsUUID()
  categoryId!: string;

  @IsString()
  sku!: string;

  @IsString()
  name!: string;

  @IsInt()
  @Min(0)
  basePrice!: number;

  @IsOptional()
  @IsString()
  imageUrl?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => VariantInputDto)
  variants!: VariantInputDto[];

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  optionGroupIds?: string[];

  @IsOptional()
  @IsBoolean()
  trackStock?: boolean;
}

export class UpdateMenuItemDto {
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  basePrice?: number;

  @IsOptional()
  @IsString()
  imageUrl?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => VariantInputDto)
  variants?: VariantInputDto[];

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  optionGroupIds?: string[];

  @IsOptional()
  @IsBoolean()
  trackStock?: boolean;

  @IsOptional()
  @IsUUID()
  stationId?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  slaMinutes?: number | null;
}

export class CreateOptionGroupDto {
  @IsString()
  name!: string;

  @IsEnum(SelectionType)
  selectionType!: SelectionType;

  @IsInt()
  @Min(0)
  minSelect!: number;

  @IsInt()
  @Min(0)
  maxSelect!: number;

  @IsBoolean()
  isRequired!: boolean;
}

export class UpdateOptionGroupDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsEnum(SelectionType)
  selectionType?: SelectionType;

  @IsOptional()
  @IsInt()
  minSelect?: number;

  @IsOptional()
  @IsInt()
  maxSelect?: number;

  @IsOptional()
  @IsBoolean()
  isRequired?: boolean;
}

export class CreateOptionDto {
  @IsString()
  name!: string;

  @IsInt()
  priceDelta!: number;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

export class UpdateOptionDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsInt()
  priceDelta?: number;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpsertBranchItemPriceDto {
  @IsUUID()
  branchId!: string;

  @IsUUID()
  menuItemId!: string;

  @IsOptional()
  @IsUUID()
  variantId?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  price?: number | null;

  @IsBoolean()
  isAvailable!: boolean;
}

export class CreatePrinterDto {
  @IsUUID()
  branchId!: string;

  @IsString()
  name!: string;

  @IsEnum(PrinterType)
  type!: PrinterType;

  @IsEnum(ConnectionType)
  connectionType!: ConnectionType;

  @IsString()
  hostOrPath!: string;

  @IsOptional()
  @IsInt()
  port?: number;
}

export class UpdatePrinterDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsEnum(PrinterType)
  type?: PrinterType;

  @IsOptional()
  @IsEnum(ConnectionType)
  connectionType?: ConnectionType;

  @IsOptional()
  @IsString()
  hostOrPath?: string;

  @IsOptional()
  @IsInt()
  port?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
