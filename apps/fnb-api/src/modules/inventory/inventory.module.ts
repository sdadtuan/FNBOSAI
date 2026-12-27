import { Module } from '@nestjs/common';
import { InventoryService } from './inventory.service';
import { InventoryController, PosStockController } from './inventory.controller';
import { BomPaymentHook } from './bom-payment.hook';
import { PAYMENT_PAID_HOOK } from '../pos/payments/payment-hook';

@Module({
  controllers: [InventoryController, PosStockController],
  providers: [
    InventoryService,
    BomPaymentHook,
    { provide: PAYMENT_PAID_HOOK, useExisting: BomPaymentHook },
  ],
  exports: [InventoryService, PAYMENT_PAID_HOOK],
})
export class InventoryModule {}
