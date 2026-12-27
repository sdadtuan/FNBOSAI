import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  ValidateNested,
} from 'class-validator';

export class ReceiptLineDto {
  @IsUUID()
  ingredientId!: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0.001)
  qty!: number;

  @IsString()
  unitName!: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  unitCost!: number;

  @IsOptional()
  @IsString()
  lotNo?: string;

  @IsOptional()
  @IsString()
  expiryDate?: string;
}

export class ReceiptDto {
  @IsUUID()
  branchId!: string;

  @IsString()
  supplierName!: string;

  @IsOptional()
  @IsString()
  docNo?: string;

  @IsOptional()
  @IsString()
  idempotencyKey?: string;

  @IsOptional()
  @IsUUID()
  supplierId?: string;

  @IsOptional()
  @IsBoolean()
  unpaid?: boolean;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ReceiptLineDto)
  lines!: ReceiptLineDto[];
}

export class WasteLineDto {
  @IsUUID()
  ingredientId!: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0.001)
  qtyBase!: number;
}

export class WasteDto {
  @IsUUID()
  branchId!: string;

  @IsString()
  reason!: string;

  @IsOptional()
  @IsString()
  occurredAt?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => WasteLineDto)
  lines!: WasteLineDto[];
}

export class CountLineDto {
  @IsUUID()
  ingredientId!: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  countedQty!: number;
}

export class CountDto {
  @IsUUID()
  branchId!: string;

  @IsOptional()
  @IsString()
  occurredAt?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CountLineDto)
  lines!: CountLineDto[];
}

export class TransferLineDto {
  @IsUUID()
  ingredientId!: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0.001)
  qtyBase!: number;
}

export class TransferDto {
  @IsUUID()
  fromBranchId!: string;

  @IsUUID()
  toBranchId!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => TransferLineDto)
  lines!: TransferLineDto[];
}

export class ReceiveTransferDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => TransferLineDto)
  lines!: TransferLineDto[];
}

export class PurchaseOrderLineDto {
  @IsUUID()
  ingredientId!: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0.001)
  qty!: number;

  @IsString()
  unitName!: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  unitCost!: number;
}

export class PurchaseOrderDto {
  @IsUUID()
  branchId!: string;

  @IsUUID()
  supplierId!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => PurchaseOrderLineDto)
  lines!: PurchaseOrderLineDto[];
}

export class ReceivePurchaseOrderDto {
  @IsOptional()
  @IsBoolean()
  unpaid?: boolean;
}

export class RecipeLineDto {
  @IsUUID()
  ingredientId!: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0.001)
  qtyBase!: number;
}

export class RecipeDto {
  @IsOptional()
  @IsUUID()
  menuItemId?: string;

  @IsOptional()
  @IsUUID()
  variantId?: string;

  @IsOptional()
  @IsUUID()
  optionId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  wastePct?: number;

  @IsOptional()
  @IsString()
  effectiveFrom?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => RecipeLineDto)
  lines!: RecipeLineDto[];
}
