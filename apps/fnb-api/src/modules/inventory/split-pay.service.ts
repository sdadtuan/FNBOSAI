import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { InventoryService } from './inventory.service';
import { toNumber } from '../../common/money';

type Tx = Prisma.TransactionClient;

@Injectable()
export class SplitPayService {
  constructor(private readonly inventory: InventoryService) {}

  isSplitChild(order: { parentOrderId: string | null; splitShareAmount: Prisma.Decimal | null }) {
    return Boolean(order.parentOrderId && order.splitShareAmount != null);
  }

  splitChildGrandTotal(order: { splitShareAmount: Prisma.Decimal | null }) {
    return order.splitShareAmount != null ? toNumber(order.splitShareAmount) : null;
  }

  async afterSplitChildPaid(
    tx: Tx,
    child: { id: string; tenantId: string; parentOrderId: string | null; splitGroupId: string | null },
  ) {
    if (!child.parentOrderId || !child.splitGroupId) return;
    await tx.$queryRaw`SELECT id FROM orders WHERE id = ${child.parentOrderId} AND tenant_id = ${child.tenantId} FOR UPDATE`;
    const siblings = await tx.order.findMany({
      where: {
        tenantId: child.tenantId,
        splitGroupId: child.splitGroupId,
        parentOrderId: child.parentOrderId,
      },
    });
    if (siblings.some((o) => o.status !== 'PAID')) return;

    const parent = await tx.order.findFirst({
      where: { id: child.parentOrderId, tenantId: child.tenantId },
    });
    if (!parent || parent.status === 'PAID') return;

    await tx.order.update({
      where: { id: parent.id },
      data: { status: 'PAID', paidAt: new Date() },
    });

    await this.inventory.deductForPaidOrder(tx, {
      tenantId: parent.tenantId,
      branchId: parent.branchId,
      orderId: parent.id,
    });

    if (parent.tableId) {
      await tx.diningTable.update({
        where: { id: parent.tableId },
        data: { status: 'CLEANING' },
      });
      await tx.tableSession.updateMany({
        where: { tenantId: parent.tenantId, orderId: parent.id, closedAt: null },
        data: { closedAt: new Date() },
      });
    }
  }
}