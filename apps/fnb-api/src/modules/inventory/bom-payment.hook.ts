import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PaymentPaidContext, PaymentPaidHook } from '../pos/payments/payment-hook';
import { InventoryService } from './inventory.service';

@Injectable()
export class BomPaymentHook implements PaymentPaidHook {
  constructor(private readonly inventory: InventoryService) {}

  async onPaidInTransaction(tx: Prisma.TransactionClient, ctx: PaymentPaidContext): Promise<void> {
    await this.inventory.deductForPaidOrder(tx, {
      tenantId: ctx.tenantId,
      branchId: ctx.branchId,
      orderId: ctx.orderId,
      offline: ctx.offline,
    });
  }
}
