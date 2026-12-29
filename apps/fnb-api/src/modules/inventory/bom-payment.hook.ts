import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PaymentPaidContext, PaymentPaidHook } from '../pos/payments/payment-hook';
import { InventoryService } from './inventory.service';
import { SplitPayService } from './split-pay.service';

@Injectable()
export class BomPaymentHook implements PaymentPaidHook {
  constructor(
    private readonly inventory: InventoryService,
    private readonly splitPay: SplitPayService,
  ) {}

  async onPaidInTransaction(tx: Prisma.TransactionClient, ctx: PaymentPaidContext): Promise<void> {
    const order = await tx.order.findFirst({
      where: { id: ctx.orderId, tenantId: ctx.tenantId },
    });
    if (!order) return;
    if (order.isSplitHost) {
      throw new BadRequestException('Bill chia chờ thanh toán từng phần, không thanh toán trực tiếp bill gốc');
    }
    if (this.splitPay.isSplitChild(order)) {
      await this.splitPay.afterSplitChildPaid(tx, {
        id: order.id,
        tenantId: order.tenantId,
        parentOrderId: order.parentOrderId,
        splitGroupId: order.splitGroupId,
      });
      return;
    }
    await this.inventory.deductForPaidOrder(tx, {
      tenantId: ctx.tenantId,
      branchId: ctx.branchId,
      orderId: ctx.orderId,
      offline: ctx.offline,
    });
    const tblOrder = await tx.order.findFirst({
      where: { id: ctx.orderId, tenantId: ctx.tenantId },
      select: { tableId: true },
    });
    if (tblOrder?.tableId) {
      await tx.diningTable.update({
        where: { id: tblOrder.tableId },
        data: { status: 'CLEANING' },
      });
      await tx.tableSession.updateMany({
        where: { tenantId: ctx.tenantId, orderId: ctx.orderId, closedAt: null },
        data: { closedAt: new Date() },
      });
    }
  }
}
