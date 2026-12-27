import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { CashMovementType, OrderType, PaymentMethod, VoidRefundType } from '@prisma/client';

export class OrderLineInputDto {
  @IsUUID()
  menuItemId!: string;

  @IsOptional()
  @IsUUID()
  variantId?: string;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  optionIds?: string[];

  @IsInt()
  @Min(1)
  qty!: number;

  @IsOptional()
  @IsString()
  note?: string;
}

export class CreateOrderDto {
  @IsUUID()
  branchId!: string;

  @IsEnum(OrderType)
  orderType!: OrderType;

  @IsUUID()
  clientOrderId!: string;

  @IsString()
  idempotencyKey!: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OrderLineInputDto)
  lines?: OrderLineInputDto[];
}

export class UpdateOrderDto {
  @IsOptional()
  @IsEnum(OrderType)
  orderType?: OrderType;
}

export class DiscountDto {
  @IsOptional()
  @IsNumber()
  percent?: number;

  @IsOptional()
  @IsNumber()
  amount?: number;

  @IsString()
  reason!: string;

  @IsOptional()
  @IsString()
  managerPin?: string;
}

export class PaymentLineDto {
  @IsEnum(PaymentMethod)
  method!: PaymentMethod;

  @IsNumber()
  @Min(0)
  amount!: number;

  @IsOptional()
  @IsNumber()
  tendered?: number;

  @IsOptional()
  @IsString()
  referenceNo?: string;
}

export class PayOrderDto {
  @IsString()
  idempotencyKey!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => PaymentLineDto)
  payments!: PaymentLineDto[];

  @IsOptional()
  @IsNumber()
  clientGrandTotal?: number;

  @IsOptional()
  @IsBoolean()
  offline?: boolean;

  @IsOptional()
  @IsString()
  occurredAt?: string;
}

export class VoidOrderDto {
  @IsEnum(VoidRefundType)
  type!: VoidRefundType;

  @IsString()
  reasonText!: string;

  @IsString()
  managerPin!: string;

  @IsOptional()
  @IsNumber()
  @Min(1)
  amount?: number;

  @IsOptional()
  @IsEnum(['QUEUED', 'IN_PROGRESS', 'DONE'] as never)
  prepStatus?: 'QUEUED' | 'IN_PROGRESS' | 'DONE';

  @IsOptional()
  @IsString()
  idempotencyKey?: string;

  @IsOptional()
  @IsString()
  occurredAt?: string;
}

export class CancelOrderDto {
  @IsString()
  reasonText!: string;
}

export class SyncOrderDto extends CreateOrderDto {
  @ValidateNested({ each: true })
  @Type(() => PaymentLineDto)
  @IsArray()
  @ArrayMinSize(1)
  payments!: PaymentLineDto[];

  @IsOptional()
  @IsNumber()
  clientGrandTotal?: number;

  @IsOptional()
  @IsString()
  occurredAt?: string;
}

export class OpenShiftDto {
  @IsUUID()
  branchId!: string;

  @IsNumber()
  @Min(0)
  openingCash!: number;

  @IsOptional()
  @IsUUID()
  deviceId?: string;
}

export class CashMoveDto {
  @IsEnum(CashMovementType)
  type!: CashMovementType;

  @IsNumber()
  @Min(1)
  amount!: number;

  @IsString()
  reason!: string;
}

export class CashCountDto {
  @IsInt()
  denomination!: number;

  @IsInt()
  @Min(0)
  quantity!: number;
}

export class CloseShiftDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CashCountDto)
  counts!: CashCountDto[];

  @IsOptional()
  @IsInt()
  @Min(0)
  pendingOfflineCount?: number;

  @IsOptional()
  @IsString()
  managerPin?: string;
}

export class AdjustShiftDto {
  @IsNumber()
  amount!: number;

  @IsString()
  reason!: string;
}

export class RegisterDeviceDto {
  @IsUUID()
  branchId!: string;

  @IsString()
  name!: string;
}
