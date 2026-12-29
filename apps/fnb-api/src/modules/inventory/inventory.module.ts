import { Module } from '@nestjs/common';
import { InventoryService } from './inventory.service';
import { InventoryController, PosStockController } from './inventory.controller';
import { BomPaymentHook } from './bom-payment.hook';
import { SplitPayService } from './split-pay.service';
import { PAYMENT_PAID_HOOK } from '../pos/payments/payment-hook';

@Module({
  controllers: [InventoryController, PosStockController],
  providers: [
    InventoryService,
    SplitPayService,
    BomPaymentHook,
    { provide: PAYMENT_PAID_HOOK, useExisting: BomPaymentHook },
  ],
  exports: [InventoryService, SplitPayService, PAYMENT_PAID_HOOK],
})
export class InventoryModule {}
