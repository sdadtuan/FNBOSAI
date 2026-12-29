import { ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthUser, COST_VIEW_ROLES } from '../../common/types';
import { assertBranchAccess, scopedBranchIds } from '../../common/branch-scope';
import { toNumber } from '../../common/money';
import { addDays, businessDate, zonedParts } from '../../common/business-day';
import { toCsv, toExcelXml } from '../../common/export-safe';
import { EntitlementsService } from '../saas/entitlements.service';
import { excludeSplitBillChildrenWhere, isSplitBillChild } from '../../common/revenue-scope';

export const REVENUE_METHOD =
  'Doanh thu = tổng grandTotal của bill đã thanh toán (PAID hoặc đã hoàn) theo ngày thanh toán, trừ từng khoản hoàn theo ngày duyệt hoàn. Mỗi khoản hoàn chỉ trừ một lần. Bill VOIDED không tính. grandTotal đã gồm VAT và đã trừ giảm giá. Ngày theo timezone và giờ cắt ngày kinh doanh của chi nhánh.';

type RangeQuery = {
  branchId?: string;
  from: string;
  to: string;
  groupBy?: 'hour' | 'day' | 'shift' | 'channel' | 'branch';
};

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly entitlements: EntitlementsService,
  ) {}

  private branchFilter(user: AuthUser, branchId?: string) {
    if (branchId) assertBranchAccess(user, branchId);
    const scoped = scopedBranchIds(user);
    if (branchId) return { branchId };
    if (scoped) return { branchId: { in: scoped } };
    return {};
  }

  private hideCost<T>(user: AuthUser, payload: T): T {
    if (COST_VIEW_ROLES.includes(user.roleCode)) return payload;
    return JSON.parse(
      JSON.stringify(payload, (key, value) =>
        ['cogs', 'costTotal', 'grossProfit', 'foodCostPct', 'avgCost', 'unitCost'].includes(key)
          ? undefined
          : value,
      ),
    ) as T;
  }

  async revenue(user: AuthUser, query: RangeQuery) {
    const branches = await this.prisma.branch.findMany({
      where: { tenantId: user.tenantId, ...(query.branchId ? { id: query.branchId } : {}) },
    });
    const branchMap = new Map(branches.map((b) => [b.id, b]));
    const spanDays = Math.max(
      1,
      Math.round(
        (new Date(`${query.to}T00:00:00Z`).getTime() - new Date(`${query.from}T00:00:00Z`).getTime()) /
          86400000,
      ) + 1,
    );
    const windowFrom = addDays(query.from, -(spanDays + 1));
    const windowTo = addDays(query.to, 2);
    const orders = await this.prisma.order.findMany({
      where: {
        tenantId: user.tenantId,
        ...this.branchFilter(user, query.branchId),
        ...excludeSplitBillChildrenWhere,
        status: { in: ['PAID', 'REFUNDED', 'VOIDED'] },
        paidAt: {
          gte: new Date(`${windowFrom}T00:00:00.000Z`),
          lte: new Date(`${windowTo}T23:59:59.999Z`),
        },
      },
      include: { payments: true, voids: true },
    });
    const splitChildPayments = await this.prisma.payment.findMany({
      where: {
        tenantId: user.tenantId,
        order: {
          ...this.branchFilter(user, query.branchId),
          parentOrderId: { not: null },
          splitShareAmount: { not: null },
          status: 'PAID',
          paidAt: {
            gte: new Date(`${windowFrom}T00:00:00.000Z`),
            lte: new Date(`${windowTo}T23:59:59.999Z`),
          },
        },
      },
    });
    const refundRows = await this.prisma.orderVoidRefund.findMany({
      where: {
        tenantId: user.tenantId,
        type: 'REFUND',
        order: { ...this.branchFilter(user, query.branchId) },
        approvedAt: {
          gte: new Date(`${windowFrom}T00:00:00.000Z`),
          lte: new Date(`${windowTo}T23:59:59.999Z`),
        },
      },
      include: { order: true },
    });

    const inRange = (order: (typeof orders)[number], from: string, to: string) => {
      if (!order.paidAt) return false;
      const branch = branchMap.get(order.branchId);
      if (!branch) return false;
      const day = businessDate(order.paidAt, branch.timezone, branch.businessDayCutoff);
      return day >= from && day <= to;
    };

    const current = orders.filter((o) => inRange(o, query.from, query.to));
    const prevTo = addDays(query.from, -1);
    const prevFrom = addDays(prevTo, -(spanDays - 1));
    const previous = orders.filter((o) => inRange(o, prevFrom, prevTo));

    const refundsIn = (from: string, to: string) =>
      refundRows.filter((row) => {
        const branch = branchMap.get(row.order.branchId);
        if (!branch) return false;
        const day = businessDate(row.approvedAt, branch.timezone, branch.businessDayCutoff);
        return day >= from && day <= to;
      });

    const summarize = (rows: typeof orders, from: string, to: string) => {
      const sold = rows.filter(
        (o) => (o.status === 'PAID' || o.status === 'REFUNDED') && !isSplitBillChild(o),
      );
      const revenue = sold.reduce((s, o) => s + toNumber(o.grandTotal), 0);
      const refunds = refundsIn(from, to).reduce((s, row) => s + toNumber(row.amount), 0);
      return {
        bills: sold.length,
        revenue: revenue - refunds,
        vat: sold.reduce((s, o) => s + toNumber(o.taxTotal), 0),
        discount: sold.reduce((s, o) => s + toNumber(o.discountTotal), 0),
        refunds,
        voided: rows.filter((o) => o.status === 'VOIDED').length,
      };
    };

    const groupBy = query.groupBy || 'day';
    const buckets = new Map<string, { key: string; revenue: number; bills: number; vat: number; discount: number }>();
    for (const order of current.filter(
      (o) => (o.status === 'PAID' || o.status === 'REFUNDED') && !isSplitBillChild(o),
    )) {
      const branch = branchMap.get(order.branchId)!;
      let key = businessDate(order.paidAt!, branch.timezone, branch.businessDayCutoff);
      if (groupBy === 'hour') key = `${key} ${String(zonedParts(order.paidAt!, branch.timezone).hour).padStart(2, '0')}:00`;
      if (groupBy === 'shift') key = order.shiftId;
      if (groupBy === 'branch') key = branch.name;
      if (groupBy === 'channel') {
        if (!order.isSplitHost) {
          for (const p of order.payments) {
            const ck = p.method;
            const prev = buckets.get(ck) ?? { key: ck, revenue: 0, bills: 0, vat: 0, discount: 0 };
            prev.revenue += toNumber(p.amount);
            buckets.set(ck, prev);
          }
        }
        continue;
      }
      const prev = buckets.get(key) ?? { key, revenue: 0, bills: 0, vat: 0, discount: 0 };
      prev.revenue += toNumber(order.grandTotal);
      prev.bills += 1;
      prev.vat += toNumber(order.taxTotal);
      prev.discount += toNumber(order.discountTotal);
      buckets.set(key, prev);
    }
    if (groupBy === 'channel') {
      for (const p of splitChildPayments) {
        const ck = p.method;
        const prev = buckets.get(ck) ?? { key: ck, revenue: 0, bills: 0, vat: 0, discount: 0 };
        prev.revenue += toNumber(p.amount);
        buckets.set(ck, prev);
      }
    }

    return {
      methodology: REVENUE_METHOD,
      from: query.from,
      to: query.to,
      previousFrom: prevFrom,
      previousTo: prevTo,
      current: summarize(current, query.from, query.to),
      previous: summarize(previous, prevFrom, prevTo),
      groups: [...buckets.values()].sort((a, b) => a.key.localeCompare(b.key)),
    };
  }

  async items(user: AuthUser, query: RangeQuery) {
    const branches = await this.prisma.branch.findMany({ where: { tenantId: user.tenantId } });
    const branchMap = new Map(branches.map((b) => [b.id, b]));
    const orders = await this.prisma.order.findMany({
      where: {
        tenantId: user.tenantId,
        ...this.branchFilter(user, query.branchId),
        ...excludeSplitBillChildrenWhere,
        status: 'PAID',
        paidAt: {
          gte: new Date(`${addDays(query.from, -1)}T00:00:00.000Z`),
          lte: new Date(`${addDays(query.to, 2)}T23:59:59.999Z`),
        },
      },
      include: { lines: true },
    });
    const rows = new Map<
      string,
      {
        itemName: string;
        variantName: string;
        qty: number;
        revenue: number;
        cogs: number;
        missingCost: boolean;
      }
    >();
    for (const order of orders) {
      const branch = branchMap.get(order.branchId);
      if (!branch || !order.paidAt) continue;
      const day = businessDate(order.paidAt, branch.timezone, branch.businessDayCutoff);
      if (day < query.from || day > query.to) continue;
      for (const line of order.lines) {
        const key = `${line.itemName}|${line.variantName ?? ''}`;
        const prev = rows.get(key) ?? {
          itemName: line.itemName,
          variantName: line.variantName ?? '',
          qty: 0,
          revenue: 0,
          cogs: 0,
          missingCost: false,
        };
        prev.qty += line.qty;
        prev.revenue += toNumber(line.lineTotal);
        const missing = !order.stockPosted && line.bomSnapshot == null;
        if (missing) prev.missingCost = true;
        else prev.cogs += toNumber(line.costTotal);
        rows.set(key, prev);
      }
    }
    const items = [...rows.values()].map((r) => {
      const foodCostPct = r.missingCost || r.revenue === 0 ? null : (r.cogs / r.revenue) * 100;
      return {
        ...r,
        grossProfit: r.missingCost ? null : r.revenue - r.cogs,
        foodCostPct,
        costNote: r.missingCost ? 'Thiếu giá vốn snapshot (bill trước Bước 3)' : null,
      };
    });
    return this.hideCost(user, { items: items.sort((a, b) => b.revenue - a.revenue) });
  }

  async inventory(user: AuthUser, query: RangeQuery) {
    const warehouses = await this.prisma.warehouse.findMany({
      where: {
        tenantId: user.tenantId,
        ...this.branchFilter(user, query.branchId),
      },
      include: { branch: true },
    });
    const warehouseIds = warehouses.map((w) => w.id);
    const warehouseMap = new Map(warehouses.map((w) => [w.id, w]));
    const ledger = await this.prisma.stockLedger.findMany({
      where: { tenantId: user.tenantId, warehouseId: { in: warehouseIds } },
      include: { ingredient: true, warehouse: true },
      orderBy: { createdAt: 'asc' },
    });
    const docs = await this.prisma.stockDoc.findMany({
      where: { tenantId: user.tenantId, warehouseId: { in: warehouseIds } },
    });
    const docType = new Map(docs.map((d) => [d.id, d.docType]));
    const grouped = new Map<
      string,
      {
        warehouse: string;
        ingredient: string;
        opening: number;
        inbound: number;
        outbound: number;
        waste: number;
        closing: number;
        ledgerClosing: number;
        opened: boolean;
      }
    >();
    for (const row of ledger) {
      const key = `${row.warehouseId}|${row.ingredientId}`;
      const prev = grouped.get(key) ?? {
        warehouse: row.warehouse.name,
        ingredient: row.ingredient.name,
        opening: 0,
        inbound: 0,
        outbound: 0,
        waste: 0,
        closing: 0,
        ledgerClosing: 0,
        opened: false,
      };
      const change = toNumber(row.qtyChange);
      const warehouse = warehouseMap.get(row.warehouseId);
      const day = warehouse
        ? businessDate(row.createdAt, warehouse.branch.timezone, warehouse.branch.businessDayCutoff)
        : row.createdAt.toISOString().slice(0, 10);
      if (day < query.from) {
        prev.opening = toNumber(row.qtyAfter);
        prev.closing = prev.opening;
        prev.ledgerClosing = prev.opening;
        prev.opened = true;
      } else if (day <= query.to) {
        if (!prev.opened) {
          prev.opening = toNumber(row.qtyAfter) - change;
          prev.opened = true;
        }
        if (change > 0) prev.inbound += change;
        if (change < 0) prev.outbound += Math.abs(change);
        if (docType.get(row.stockDocId) === 'WASTE' && change < 0) prev.waste += Math.abs(change);
        prev.closing = toNumber(row.qtyAfter);
        prev.ledgerClosing = toNumber(row.qtyAfter);
      }
      grouped.set(key, prev);
    }
    const rows = [...grouped.values()].map(({ opened: _opened, ...r }) => ({
      ...r,
      matched: Math.abs(r.opening + r.inbound - r.outbound - r.ledgerClosing) < 0.001,
    }));
    return { rows, note: 'Hao hụt tách khỏi giá vốn bán hàng. Phiếu hao hụt phân loại lại sau huỷ bill không trừ kho lần hai (qtyChange = 0).' };
  }

  async cash(user: AuthUser, query: RangeQuery) {
    const shifts = await this.prisma.shift.findMany({
      where: {
        tenantId: user.tenantId,
        ...this.branchFilter(user, query.branchId),
        openedAt: {
          gte: new Date(`${addDays(query.from, -1)}T00:00:00.000Z`),
          lte: new Date(`${addDays(query.to, 2)}T23:59:59.999Z`),
        },
      },
      include: { payments: true, cashMovements: true, orders: true, branch: true },
      orderBy: { openedAt: 'asc' },
    });
    return {
      shifts: shifts
        .filter((shift) => {
          const day = businessDate(shift.openedAt, shift.branch.timezone, shift.branch.businessDayCutoff);
          return day >= query.from && day <= query.to;
        })
        .map((shift) => {
        const paidOrders = new Set(
          shift.orders.filter((o) => o.status === 'PAID' || o.status === 'REFUNDED' || o.status === 'VOIDED').map((o) => o.id),
        );
        const refunded = shift.orders.filter((o) => o.status === 'REFUNDED' || o.status === 'VOIDED' || toNumber(o.refundedTotal) > 0);
        const cashSales = shift.payments
          .filter((p) => p.method === 'CASH' && paidOrders.has(p.orderId))
          .reduce((s, p) => s + toNumber(p.amount), 0);
        const vietqr = shift.payments
          .filter((p) => p.method === 'BANK_QR' && paidOrders.has(p.orderId))
          .reduce((s, p) => s + toNumber(p.amount), 0);
        const cashIn = shift.cashMovements.filter((m) => m.type === 'IN').reduce((s, m) => s + toNumber(m.amount), 0);
        const cashOut = shift.cashMovements.filter((m) => m.type === 'OUT').reduce((s, m) => s + toNumber(m.amount), 0);
        const refunds = refunded.reduce((s, o) => s + toNumber(o.refundedTotal || o.grandTotal), 0);
        const expected = toNumber(shift.openingCash) + cashSales + cashIn - cashOut;
        return {
          shiftId: shift.id,
          branch: shift.branch.name,
          status: shift.status,
          openingCash: toNumber(shift.openingCash),
          cashSales,
          vietqr,
          cashIn,
          cashOut,
          refunds,
          expectedCash: shift.expectedCash != null ? toNumber(shift.expectedCash) : expected,
          countedCash: shift.countedCash != null ? toNumber(shift.countedCash) : null,
          difference: shift.difference != null ? toNumber(shift.difference) : null,
        };
        }),
    };
  }

  async dashboard(user: AuthUser, query: RangeQuery) {
    const { features } = await this.entitlements.forTenant(user.tenantId);
    const [revenueHour, revenueDay, items, inventory, cash] = await Promise.all([
      this.revenue(user, { ...query, groupBy: 'hour' }),
      this.revenue(user, { ...query, groupBy: 'day' }),
      this.items(user, query),
      features.INVENTORY ? this.inventory(user, query) : null,
      this.cash(user, query),
    ]);
    const topItems = (items as { items: { itemName: string; qty: number; revenue: number; foodCostPct: number | null }[] }).items.slice(0, 5);
    const foodRows = (items as { items: { foodCostPct: number | null; missingCost: boolean }[] }).items.filter(
      (i) => i.foodCostPct != null,
    );
    const foodCostPct =
      foodRows.length === 0 ? null : foodRows.reduce((s, i) => s + (i.foodCostPct || 0), 0) / foodRows.length;
    return this.hideCost(user, {
      revenueHour,
      revenueDay,
      topItems,
      foodCostPct,
      inventory,
      cash,
      modules: { inventory: features.INVENTORY, cash: true },
    });
  }

  async exportFile(
    user: AuthUser,
    type: 'revenue' | 'items' | 'inventory' | 'cash',
    format: 'csv' | 'excel',
    query: RangeQuery,
  ) {
    let headers: string[] = [];
    let rows: unknown[][] = [];
    if (type === 'revenue') {
      const data = await this.revenue(user, query);
      headers = ['Nhóm', 'Số bill', 'Doanh thu', 'VAT', 'Giảm giá'];
      rows = data.groups.map((g) => [g.key, g.bills, g.revenue, g.vat, g.discount]);
    } else if (type === 'items') {
      if (!COST_VIEW_ROLES.includes(user.roleCode)) {
        throw new ForbiddenException('Thu ngân không xem được giá vốn và lợi nhuận');
      }
      const data = (await this.items(user, query)) as {
        items: {
          itemName: string;
          variantName: string;
          qty: number;
          revenue: number;
          cogs: number;
          grossProfit: number | null;
          foodCostPct: number | null;
          costNote: string | null;
        }[];
      };
      headers = ['Món', 'Size', 'SL', 'Doanh thu', 'Giá vốn', 'Lợi nhuận gộp', 'Food Cost %', 'Ghi chú'];
      rows = data.items.map((i) => [
        i.itemName,
        i.variantName,
        i.qty,
        i.revenue,
        i.cogs,
        i.grossProfit,
        i.foodCostPct,
        i.costNote,
      ]);
    } else if (type === 'inventory') {
      const data = await this.inventory(user, query);
      headers = ['Kho', 'Nguyên liệu', 'Tồn đầu', 'Nhập', 'Xuất', 'Hao hụt', 'Tồn cuối', 'Khớp thẻ kho'];
      rows = data.rows.map((r) => [r.warehouse, r.ingredient, r.opening, r.inbound, r.outbound, r.waste, r.closing, r.matched ? 'Khớp' : 'Lệch']);
    } else {
      const data = await this.cash(user, query);
      headers = ['Ca', 'Chi nhánh', 'Đầu ca', 'Tiền mặt', 'VietQR', 'Thu', 'Chi', 'Hoàn', 'Cuối ca dự kiến', 'Cuối ca đếm', 'Chênh lệch'];
      rows = data.shifts.map((s) => [
        s.shiftId,
        s.branch,
        s.openingCash,
        s.cashSales,
        s.vietqr,
        s.cashIn,
        s.cashOut,
        s.refunds,
        s.expectedCash,
        s.countedCash,
        s.difference,
      ]);
    }
    if (format === 'excel') {
      return {
        filename: `${type}.xls`,
        contentType: 'application/vnd.ms-excel; charset=utf-8',
        body: toExcelXml(type, headers, rows),
      };
    }
    return {
      filename: `${type}.csv`,
      contentType: 'text/csv; charset=utf-8',
      body: toCsv(headers, rows),
    };
  }

  /** FN-1504 — bar/kitchen speed by station and item */
  async kitchenSpeed(user: AuthUser, q: { from: string; to: string; branchId?: string }) {
    const branchWhere = this.branchFilter(user, q.branchId);
    const from = new Date(q.from);
    const to = new Date(`${q.to}T23:59:59.999Z`);
    const lines = await this.prisma.kitchenTicketLine.findMany({
      where: {
        tenantId: user.tenantId,
        doneAt: { gte: from, lte: to },
        ticket: { tenantId: user.tenantId, ...branchWhere },
      },
      include: {
        orderLine: { select: { itemName: true, slaMinutes: true, kitchenSentAt: true } },
        ticket: { include: { station: true } },
      },
    });
    const byStation = new Map<
      string,
      { station: string; count: number; avgPrepMin: number; late: number; remakes: number }
    >();
    const byItem = new Map<string, { itemName: string; count: number; late: number }>();
    for (const l of lines) {
      if (!l.acceptedAt || !l.doneAt) continue;
      const prepMin = (l.doneAt.getTime() - l.acceptedAt.getTime()) / 60_000;
      const sla = l.orderLine.slaMinutes ?? 15;
      const sent = l.orderLine.kitchenSentAt ?? l.acceptedAt;
      const totalMin = (l.doneAt.getTime() - sent.getTime()) / 60_000;
      const isLate = totalMin > sla;
      const key = l.ticket.station.code;
      const cur = byStation.get(key) ?? {
        station: l.ticket.station.name,
        count: 0,
        avgPrepMin: 0,
        late: 0,
        remakes: 0,
      };
      cur.count++;
      cur.avgPrepMin += prepMin;
      if (isLate) cur.late++;
      byStation.set(key, cur);
      const itemKey = l.orderLine.itemName;
      const ic = byItem.get(itemKey) ?? { itemName: itemKey, count: 0, late: 0 };
      ic.count++;
      if (isLate) ic.late++;
      byItem.set(itemKey, ic);
    }
    const stations = [...byStation.values()].map((s) => ({
      station: s.station,
      count: s.count,
      avgPrepMin: s.count ? Math.round((s.avgPrepMin / s.count) * 10) / 10 : 0,
      latePct: s.count ? Math.round((s.late / s.count) * 1000) / 10 : 0,
      remakes: s.remakes,
    }));
    const items = [...byItem.values()].map((i) => ({
      ...i,
      latePct: i.count ? Math.round((i.late / i.count) * 1000) / 10 : 0,
    }));
    const remakes = await this.prisma.orderLine.count({
      where: {
        tenantId: user.tenantId,
        remakeOfLineId: { not: null },
        createdAt: { gte: from, lte: to },
        order: { tenantId: user.tenantId, ...branchWhere },
      },
    });
    return { from: q.from, to: q.to, stations, items, remakeCount: remakes, sampleSize: lines.length };
  }
}
