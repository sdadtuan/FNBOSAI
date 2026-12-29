import { Prisma, RoleCode } from '@prisma/client';
import { PrismaService } from '../src/prisma/prisma.service';
import { AuthUser } from '../src/common/types';
import { excludeSplitBillChildrenWhere } from '../src/common/revenue-scope';
import { toNumber } from '../src/common/money';

export const DEMO_CODE = 'DEMO_FNB';
export const RNG_SEED = 20261229;
export const CREDS_PATH =
  process.env.DEMO_CREDS_PATH?.trim() ||
  '/Users/quoctuan/Documents/fnbosai-backups/demo-credentials-DEMO_FNB.txt';

export type DemoFlags = {
  dryRun: boolean;
  reset: boolean;
  deleteOnly: boolean;
  days: number;
};

export function parseArgs(argv: string[]): DemoFlags {
  const flags: DemoFlags = { dryRun: false, reset: false, deleteOnly: false, days: 14 };
  for (const a of argv) {
    if (a === '--dry-run') flags.dryRun = true;
    else if (a === '--reset') flags.reset = true;
    else if (a === '--delete-only') flags.deleteOnly = true;
    else if (a.startsWith('--days=')) flags.days = Math.max(1, Number(a.slice(7)) || 14);
  }
  return flags;
}

export function mulberry32(seed: number) {
  return function next() {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function authUser(emp: { id: string; tenantId: string; roleCode: RoleCode }, branchIds: string[]): AuthUser {
  return { sub: emp.id, tenantId: emp.tenantId, roleCode: emp.roleCode, branchIds };
}

export async function deleteDemoTenant(prisma: PrismaService, tenantId: string) {
  await prisma.$transaction(
    async (tx) => {
      const w = { tenantId };
      const del = (m: { deleteMany: (a: { where: { tenantId: string } }) => Promise<unknown> }) => m.deleteMany({ where: w });

      await del(tx.aiUsageLog);
      await del(tx.aiMessage);
      await del(tx.aiConversation);
      await del(tx.aiActionDraft);
      await del(tx.aiAnomalyAlert);
      await del(tx.aiBrief);
      await del(tx.aiTenantBudget);
      await del(tx.pnlSnapshot);
      await del(tx.menuEngineeringResult);
      await del(tx.cashbookEntry);
      await del(tx.payablePayment);
      await del(tx.supplierPayable);
      await del(tx.fixedCost);
      await del(tx.attendanceLogRevision);
      await del(tx.attendanceAdjustment);
      await del(tx.attendanceLog);
      await del(tx.timesheetLine);
      await del(tx.timesheet);
      await del(tx.rosterAssignment);
      await del(tx.shiftTemplate);
      await del(tx.payrollPayment);
      await del(tx.payrollAdjustment);
      await del(tx.salaryAdvance);
      await del(tx.payrollLine);
      await del(tx.payrollRun);
      await del(tx.payRule);
      await del(tx.outboxEvent);
      await del(tx.kitchenTicketLine);
      await del(tx.kitchenTicket);
      await del(tx.kitchenSendBatch);
      await del(tx.tip);
      await del(tx.tableSession);
      await del(tx.kitchenStation);
      await del(tx.diningTable);
      await del(tx.area);
      await del(tx.orderLineOption);
      await del(tx.orderLine);
      await del(tx.orderDiscount);
      await del(tx.orderVoidRefund);
      await del(tx.payment);
      await del(tx.printJob);
      await del(tx.offlinePriceMismatch);
      await tx.order.updateMany({ where: w, data: { parentOrderId: null, mergedIntoOrderId: null, tableId: null } });
      await del(tx.order);
      await del(tx.cashCount);
      await del(tx.cashMovement);
      await del(tx.shiftAdjustment);
      await del(tx.shift);
      await del(tx.stockLedger);
      await del(tx.stockDocLine);
      await del(tx.stockDoc);
      await del(tx.stockCountLine);
      await del(tx.stockCount);
      await del(tx.purchaseOrderLine);
      await del(tx.purchaseOrder);
      await del(tx.recipeLine);
      await del(tx.recipe);
      await del(tx.branchItemPrice);
      await del(tx.comboItem);
      await del(tx.combo);
      await del(tx.promotionRule);
      await del(tx.promotion);
      await del(tx.voucher);
      await del(tx.option);
      await del(tx.optionGroup);
      await del(tx.itemVariant);
      await del(tx.menuItemOptionGroup);
      await del(tx.menuItem);
      await del(tx.category);
      await del(tx.printer);
      await del(tx.device);
      await del(tx.reasonCode);
      await del(tx.stockBalance);
      await del(tx.stockThreshold);
      await del(tx.stockTransferLine);
      await del(tx.stockTransfer);
      await del(tx.stockLot);
      await del(tx.cashAccount);
      await del(tx.financeCategory);
      await del(tx.printTemplate);
      await del(tx.ingredientUnit);
      await del(tx.ingredient);
      await del(tx.warehouse);
      await del(tx.supplier);
      await del(tx.employeeProfile);
      await del(tx.employeeBranch);
      await del(tx.idempotencyKey);
      await del(tx.auditLog);
      await del(tx.supportSession);
      await del(tx.featureFlag);
      await del(tx.kpiTarget);
      await del(tx.saasInvoice);
      await del(tx.tenantSubscription);
      await del(tx.branchSetting);
      await del(tx.accountingPeriod);
      await del(tx.rolePermission);
      await del(tx.role);
      await del(tx.employee);
      await del(tx.branch);
      await tx.tenant.delete({ where: { id: tenantId } });
    },
    { timeout: 600_000 },
  );
}

export async function validateRevenue(prisma: PrismaService, tenantId: string) {
  const orders = await prisma.order.findMany({
    where: {
      tenantId,
      status: { in: ['PAID', 'REFUNDED'] },
      ...excludeSplitBillChildrenWhere,
    },
  });
  const revenue = orders.reduce((s, o) => s + toNumber(o.grandTotal) - toNumber(o.refundedTotal), 0);
  const subtotal = orders.reduce((s, o) => s + toNumber(o.subtotal), 0);
  return { revenue, subtotal, orderCount: orders.length };
}

export function zonedDate(day: string, hour: number, minute: number) {
  return new Date(`${day}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00+07:00`);
}

export function businessDaysBack(days: number): string[] {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' });
  const out: string[] = [];
  const now = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 86400000);
    out.push(fmt.format(d));
  }
  return out;
}

export function pickWeightedHour(rng: () => number): number {
  const slots = [
    ...Array.from({ length: 3 }, () => 7 + Math.floor(rng() * 3)),
    ...Array.from({ length: 3 }, () => 11 + Math.floor(rng() * 3)),
    ...Array.from({ length: 4 }, () => 17 + Math.floor(rng() * 4)),
    ...Array.from({ length: 6 }, () => 9 + Math.floor(rng() * 8)),
  ];
  return slots[Math.floor(rng() * slots.length)];
}

/** Giờ bán trong ca demo: 07:00–22:00 (Asia/Saigon), RNG cố định. */
export function pickHistoryHour(rng: () => number): number {
  return Math.min(22, Math.max(7, pickWeightedHour(rng)));
}

export async function backfillStockDoc(prisma: PrismaService, tenantId: string, docId: string, at: Date) {
  const doc = await prisma.stockDoc.findFirst({ where: { id: docId, tenantId } });
  if (!doc) return;
  await prisma.$transaction(async (tx) => {
    await tx.stockDoc.update({ where: { id: docId }, data: { createdAt: at, updatedAt: at, postedAt: at } });
    await tx.stockLedger.updateMany({ where: { tenantId, stockDocId: docId }, data: { createdAt: at } });
  });
}

export async function backfillOrderSettlement(prisma: PrismaService, tenantId: string, orderId: string, at: Date) {
  const kitchenAt = new Date(at.getTime() - 4 * 60_000);
  await prisma.$transaction(async (tx) => {
    const order = await tx.order.findFirst({ where: { id: orderId, tenantId } });
    if (!order) return;
    await tx.order.update({
      where: { id: orderId },
      data: { createdAt: at, paidAt: at, updatedAt: at },
    });
    await tx.payment.updateMany({ where: { tenantId, orderId }, data: { paidAt: at } });
    await tx.tip.updateMany({ where: { tenantId, orderId }, data: { createdAt: at } });
    for (const v of await tx.orderVoidRefund.findMany({ where: { tenantId, orderId } })) {
      const voidAt = new Date(at.getTime() + 2 * 60_000);
      await tx.orderVoidRefund.update({ where: { id: v.id }, data: { approvedAt: voidAt } });
    }
    for (const doc of await tx.stockDoc.findMany({ where: { tenantId, refOrderId: orderId } })) {
      await tx.stockDoc.update({ where: { id: doc.id }, data: { createdAt: at, updatedAt: at, postedAt: at } });
      await tx.stockLedger.updateMany({ where: { tenantId, stockDocId: doc.id }, data: { createdAt: at } });
    }
    for (const batch of await tx.kitchenSendBatch.findMany({ where: { tenantId, orderId } })) {
      await tx.kitchenSendBatch.update({ where: { id: batch.id }, data: { createdAt: kitchenAt } });
    }
    for (const ticket of await tx.kitchenTicket.findMany({ where: { tenantId, orderId } })) {
      await tx.kitchenTicket.update({ where: { id: ticket.id }, data: { createdAt: kitchenAt } });
    }
    await tx.orderLine.updateMany({
      where: { tenantId, orderId },
      data: { kitchenSentAt: kitchenAt },
    });
  });
}

export async function backfillShiftClosed(
  prisma: PrismaService,
  tenantId: string,
  shiftId: string,
  openedAt: Date,
  closedAt: Date,
) {
  await prisma.$transaction(async (tx) => {
    await tx.shift.update({
      where: { id: shiftId },
      data: { openedAt, closedAt, status: 'CLOSED', updatedAt: closedAt },
    });
    await tx.cashMovement.updateMany({ where: { tenantId, shiftId }, data: { createdAt: closedAt } });
  });
}