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
    const order = await tx.order.findFirst({
      where: { id: ctx.orderId, tenantId: ctx.tenantId },
      select: { tableId: true },
    });
    if (order?.tableId) {
      await tx.diningTable.update({
        where: { id: order.tableId },
        data: { status: 'CLEANING' },
      });
      await tx.tableSession.updateMany({
        where: { tenantId: ctx.tenantId, orderId: ctx.orderId, closedAt: null },
        data: { closedAt: new Date() },
      });
    }
  }
}
