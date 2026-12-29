import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Branch, KpiMetric, KpiPeriodType, MenuQuadrant } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../core/audit/audit.service';
import { AuthUser, CHAIN_PNL_ROLES, COST_VIEW_ROLES } from '../../common/types';
import { assertBranchAccess, scopedBranchIds } from '../../common/branch-scope';
import { toNumber } from '../../common/money';
import { addDays, businessDate, zonedParts } from '../../common/business-day';
import { toCsv, toExcelXml } from '../../common/export-safe';
import { REVENUE_METHOD } from '../reports/reports.service';
import { FinanceService } from '../finance/finance.service';
import { HrmService } from '../hrm/hrm.service';
import { InventoryService } from '../inventory/inventory.service';
import { EntitlementsService } from '../saas/entitlements.service';
import { excludeSplitBillChildrenWhere } from '../../common/revenue-scope';
import { allocate } from '../pos/promotions/promotion-engine';
import {
  classifyMenu,
  CUMULATIVE_METRICS,
  elapsedFraction,
  kpiProgress,
  MenuSales,
  periodRange,
  QUADRANT_LABELS,
} from './analytics';
import { UpsertKpiTargetDto } from './dto';

const METRICS: KpiMetric[] = ['REVENUE', 'ORDERS', 'AOV', 'GROSS_PROFIT'];
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const CHANNEL_LABELS: Record<string, string> = {
  DINE_IN: 'Tại quán',
  TAKEAWAY: 'Mang đi',
};

type SalesSummary = {
  revenue: number;
  bills: number;
  netSales: number;
  cogs: number;
  grossProfit: number;
  discount: number;
  voided: number;
};

type SaleLine = {
  id: string;
  menuItemId: string;
  itemName: string;
  qty: number;
  lineTotal: unknown;
  discountAmount: unknown;
  costTotal: unknown;
  bomSnapshot: unknown;
  options: { optionId: string }[];
};

type SaleOrder = {
  id: string;
  branchId: string;
  createdById: string;
  orderType: string;
  status: string;
  paidAt: Date | null;
  stockPosted: boolean;
  grandTotal: unknown;
  subtotal: unknown;
  discountTotal: unknown;
  manualDiscount: unknown;
  businessDay: string;
  lines: SaleLine[];
  discounts: { promotionId: string | null; amount: unknown }[];
};

type SaleRefund = {
  amount: unknown;
  approvedAt: Date;
  order: { branchId: string; grandTotal: unknown; subtotal: unknown; discountTotal: unknown };
};

const num = (v: unknown) => toNumber(v as never);
const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 10000) / 100 : 0);

function assertRange(from?: string, to?: string) {
  if (!from || !to || !ISO_DAY.test(from) || !ISO_DAY.test(to) || from > to) {
    throw new BadRequestException('Khoảng ngày không hợp lệ (from/to dạng YYYY-MM-DD, from ≤ to)');
  }
  return { from, to };
}

@Injectable()
export class BusinessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly finance: FinanceService,
    private readonly hrm: HrmService,
    private readonly inventory: InventoryService,
    private readonly entitlements: EntitlementsService,
  ) {}

  private async scopeBranches(user: AuthUser, branchId?: string): Promise<Branch[]> {
    if (branchId) assertBranchAccess(user, branchId);
    const scoped = scopedBranchIds(user);
    const branches = await this.prisma.branch.findMany({
      where: {
        tenantId: user.tenantId,
        ...(branchId ? { id: branchId } : scoped ? { id: { in: scoped } } : {}),
      },
      orderBy: { code: 'asc' },
    });
    if (branchId && !branches.length) throw new NotFoundException('Không tìm thấy chi nhánh');
    return branches;
  }

  /** Orders/refunds whose business date (branch timezone + cutoff) falls inside [from, to]. */
  private async loadSales(
    tenantId: string,
    branches: Branch[],
    from: string,
    to: string,
    until?: Date,
  ): Promise<{ orders: SaleOrder[]; refunds: SaleRefund[] }> {
    const branchMap = new Map(branches.map((b) => [b.id, b]));
    const ids = branches.map((b) => b.id);
    const windowFrom = new Date(`${addDays(from, -1)}T00:00:00.000Z`);
    const windowTo = new Date(`${addDays(to, 2)}T23:59:59.999Z`);
    const upper = until && until < windowTo ? until : windowTo;
    const rows = await this.prisma.order.findMany({
      where: {
        tenantId,
        branchId: { in: ids },
        ...excludeSplitBillChildrenWhere,
        status: { in: ['PAID', 'REFUNDED', 'VOIDED'] },
        paidAt: { gte: windowFrom, lte: upper },
      },
      include: {
        lines: { include: { options: { select: { optionId: true } } } },
        discounts: { select: { promotionId: true, amount: true } },
      },
    });
    const refunds = await this.prisma.orderVoidRefund.findMany({
      where: {
        tenantId,
        type: 'REFUND',
        order: { branchId: { in: ids } },
        approvedAt: { gte: windowFrom, lte: upper },
      },
      include: { order: true },
    });
    const dayOf = (branchId: string, at: Date | null) => {
      const b = branchMap.get(branchId);
      if (!b || !at) return null;
      const day = businessDate(at, b.timezone, b.businessDayCutoff);
      return day >= from && day <= to ? day : null;
    };
    const orders: SaleOrder[] = [];
    for (const o of rows) {
      const businessDay = dayOf(o.branchId, o.paidAt);
      if (businessDay) orders.push({ ...o, businessDay } as unknown as SaleOrder);
    }
    return {
      orders,
      refunds: refunds.filter((r) => dayOf(r.order.branchId, r.approvedAt) !== null),
    };
  }

  private summarize(orders: SaleOrder[], refunds: SaleRefund[]): SalesSummary {
    const sold = orders.filter((o) => o.status === 'PAID' || o.status === 'REFUNDED');
    const refundTotal = refunds.reduce((s, r) => s + num(r.amount), 0);
    const refundNet = refunds.reduce((s, r) => {
      const grand = num(r.order.grandTotal) || 1;
      const base = num(r.order.subtotal) - num(r.order.discountTotal);
      return s + Math.round((num(r.amount) * base) / grand);
    }, 0);
    const netSales = sold.reduce((s, o) => s + num(o.subtotal) - num(o.discountTotal), 0) - refundNet;
    const cogs = sold.reduce((s, o) => s + o.lines.reduce((ls, l) => ls + num(l.costTotal), 0), 0);
    return {
      revenue: sold.reduce((s, o) => s + num(o.grandTotal), 0) - refundTotal,
      bills: sold.length,
      netSales,
      cogs: Math.round(cogs),
      grossProfit: Math.round(netSales - cogs),
      discount: sold.reduce((s, o) => s + num(o.discountTotal), 0),
      voided: orders.filter((o) => o.status === 'VOIDED').length,
    };
  }

  private metricValue(metric: KpiMetric, s: SalesSummary) {
    if (metric === 'REVENUE') return s.revenue;
    if (metric === 'ORDERS') return s.bills;
    if (metric === 'GROSS_PROFIT') return s.grossProfit;
    return s.bills ? Math.round(s.revenue / s.bills) : 0;
  }

  // ---------- KPI (FN-1901, FN-1902) ----------

  private assertPeriodKey(periodType: KpiPeriodType, periodKey: string) {
    const ok = periodType === 'DAY' ? ISO_DAY.test(periodKey) : /^\d{4}-\d{2}$/.test(periodKey);
    if (!ok) throw new BadRequestException(periodType === 'DAY' ? 'Kỳ ngày dạng YYYY-MM-DD' : 'Kỳ tháng dạng YYYY-MM');
  }

  async listKpiTargets(user: AuthUser, q: { branchId?: string; periodKey?: string }) {
    const branches = await this.scopeBranches(user, q.branchId);
    return this.prisma.kpiTarget.findMany({
      where: {
        tenantId: user.tenantId,
        branchId: { in: branches.map((b) => b.id) },
        ...(q.periodKey ? { periodKey: q.periodKey } : {}),
      },
      orderBy: [{ periodKey: 'desc' }, { metric: 'asc' }],
    });
  }

  async upsertKpiTarget(user: AuthUser, dto: UpsertKpiTargetDto) {
    this.assertPeriodKey(dto.periodType, dto.periodKey);
    await this.scopeBranches(user, dto.branchId);
    if (dto.ownerEmployeeId) {
      const emp = await this.prisma.employee.findFirst({ where: { id: dto.ownerEmployeeId, tenantId: user.tenantId } });
      if (!emp) throw new BadRequestException('Quản lý phụ trách không thuộc tenant');
    }
    const where = {
      tenantId_branchId_periodType_periodKey_metric: {
        tenantId: user.tenantId,
        branchId: dto.branchId,
        periodType: dto.periodType,
        periodKey: dto.periodKey,
        metric: dto.metric,
      },
    };
    const before = await this.prisma.kpiTarget.findUnique({ where });
    const row = await this.prisma.kpiTarget.upsert({
      where,
      update: { targetValue: dto.targetValue, ownerEmployeeId: dto.ownerEmployeeId ?? null },
      create: {
        tenantId: user.tenantId,
        branchId: dto.branchId,
        periodType: dto.periodType,
        periodKey: dto.periodKey,
        metric: dto.metric,
        targetValue: dto.targetValue,
        ownerEmployeeId: dto.ownerEmployeeId ?? null,
        createdById: user.sub,
      },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: dto.branchId,
      actorId: user.sub,
      action: before ? 'KPI_TARGET_UPDATE' : 'KPI_TARGET_CREATE',
      entityType: 'KpiTarget',
      entityId: row.id,
      beforeJson: before ? { targetValue: num(before.targetValue) } : null,
      afterJson: { periodType: dto.periodType, periodKey: dto.periodKey, metric: dto.metric, targetValue: dto.targetValue },
    });
    return row;
  }

  async deleteKpiTarget(user: AuthUser, id: string) {
    const row = await this.prisma.kpiTarget.findFirst({ where: { id, tenantId: user.tenantId } });
    if (!row) throw new NotFoundException('Không tìm thấy chỉ tiêu KPI');
    await this.scopeBranches(user, row.branchId);
    await this.prisma.kpiTarget.delete({ where: { id } });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: row.branchId,
      actorId: user.sub,
      action: 'KPI_TARGET_DELETE',
      entityType: 'KpiTarget',
      entityId: id,
      beforeJson: { periodKey: row.periodKey, metric: row.metric, targetValue: num(row.targetValue) },
    });
    return { ok: true };
  }

  async kpi(user: AuthUser, q: { branchId?: string; periodType?: KpiPeriodType; periodKey?: string; asOf?: string }) {
    const asOf = q.asOf ? new Date(q.asOf) : new Date();
    if (Number.isNaN(asOf.getTime())) throw new BadRequestException('asOf không hợp lệ');
    const branches = await this.scopeBranches(user, q.branchId);
    const periodType: KpiPeriodType = q.periodType === 'DAY' ? 'DAY' : 'MONTH';
    const tz = branches[0]?.timezone ?? 'Asia/Ho_Chi_Minh';
    const cutoff = branches[0]?.businessDayCutoff ?? '00:00';
    const today = businessDate(asOf, tz, cutoff);
    const periodKey = q.periodKey || (periodType === 'DAY' ? today : today.slice(0, 7));
    this.assertPeriodKey(periodType, periodKey);
    const { from, to } = periodRange(periodType, periodKey);

    const targets = await this.prisma.kpiTarget.findMany({
      where: { tenantId: user.tenantId, branchId: { in: branches.map((b) => b.id) }, periodType, periodKey },
    });
    const { orders, refunds } = await this.loadSales(user.tenantId, branches, from, to, asOf);

    const rows = branches.map((branch) => {
      const summary = this.summarize(
        orders.filter((o) => o.branchId === branch.id),
        refunds.filter((r) => r.order.branchId === branch.id),
      );
      const bDay = businessDate(asOf, branch.timezone, branch.businessDayCutoff);
      const [cutH, cutM] = branch.businessDayCutoff.split(':').map(Number);
      const parts = zonedParts(asOf, branch.timezone);
      const minutesInto = (parts.hour * 60 + parts.minute - (cutH * 60 + (cutM || 0)) + 1440) % 1440;
      const elapsed = elapsedFraction(periodType, periodKey, bDay, minutesInto);
      const metrics = METRICS.map((metric) => {
        const t = targets.find((x) => x.branchId === branch.id && x.metric === metric);
        return kpiProgress({
          metric,
          target: t ? num(t.targetValue) : null,
          actual: this.metricValue(metric, summary),
          elapsed,
        });
      });
      return {
        branchId: branch.id,
        branchName: branch.name,
        elapsedPct: Math.round(elapsed * 10000) / 100,
        elapsed,
        summary,
        metrics,
        behind: metrics.some((m) => m.status === 'BEHIND'),
      };
    });

    const elapsedAll = rows.length ? Math.max(...rows.map((r) => r.elapsed)) : 0;
    const total = this.summarize(orders, refunds);
    const chain = METRICS.map((metric) => {
      const branchTargets = targets.filter((t) => t.metric === metric);
      const target =
        CUMULATIVE_METRICS.includes(metric) && branchTargets.length
          ? branchTargets.reduce((s, t) => s + num(t.targetValue), 0)
          : null;
      return kpiProgress({ metric, target, actual: this.metricValue(metric, total), elapsed: elapsedAll });
    });
    return {
      periodType,
      periodKey,
      from,
      to,
      asOf,
      methodology: `${REVENUE_METHOD} Dự báo cuối kỳ = thực đạt ÷ phần kỳ đã trôi qua (tháng tính theo ngày kinh doanh, ngày tính theo phút kể từ giờ cắt ngày).`,
      branches: rows.map(({ elapsed: _e, ...r }) => r),
      chain,
      alerts: rows
        .filter((r) => r.behind)
        .map((r) => ({ branchId: r.branchId, branchName: r.branchName, message: `${r.branchName} đang chậm tiến độ KPI` })),
    };
  }

  // ---------- Menu Engineering (FN-1903, FN-1904) ----------

  async menuEngineering(user: AuthUser, q: { branchId?: string; from?: string; to?: string; persist?: boolean }) {
    const { from, to } = assertRange(q.from, q.to);
    const branches = await this.scopeBranches(user, q.branchId);
    const { orders } = await this.loadSales(user.tenantId, branches, from, to);
    const byItem = new Map<string, MenuSales>();
    for (const order of orders) {
      // Fully refunded bills (REFUNDED) sold nothing; partial refunds stay PAID and still count.
      if (order.status !== 'PAID') continue;
      const afterPromo = Object.fromEntries(
        order.lines.map((l) => [l.id, Math.max(0, num(l.lineTotal) - num(l.discountAmount))]),
      );
      // The manual discount is order-level; spread it over lines by their value after promotions.
      const manualShare = allocate(Math.round(num(order.manualDiscount)), afterPromo);
      for (const line of order.lines) {
        const row = byItem.get(line.menuItemId) ?? {
          menuItemId: line.menuItemId,
          itemName: line.itemName,
          qty: 0,
          revenue: 0,
          cost: 0,
          missingCost: false,
        };
        row.qty += line.qty;
        row.revenue += afterPromo[line.id] - (manualShare[line.id] ?? 0);
        if (!order.stockPosted && line.bomSnapshot == null) row.missingCost = true;
        row.cost += num(line.costTotal);
        byItem.set(line.menuItemId, row);
      }
    }
    const result = classifyMenu([...byItem.values()]);
    const periodKey = `${from}~${to}`;
    if (q.persist === true) {
      const branchId = q.branchId ?? null;
      await this.prisma.$transaction([
        this.prisma.menuEngineeringResult.deleteMany({ where: { tenantId: user.tenantId, branchId, periodKey } }),
        this.prisma.menuEngineeringResult.createMany({
          data: result.items.map((i) => ({
            tenantId: user.tenantId,
            branchId,
            periodKey,
            menuItemId: i.menuItemId,
            itemName: i.itemName,
            qtySold: i.qty,
            revenue: Math.round(i.revenue),
            cost: i.cost,
            unitMargin: i.unitMargin,
            quadrant: i.quadrant,
            avgQty: result.avgQty,
            avgMargin: result.avgMargin,
          })),
        }),
      ]);
    }
    const counts = Object.fromEntries(
      (Object.keys(QUADRANT_LABELS) as MenuQuadrant[]).map((k) => [k, result.items.filter((i) => i.quadrant === k).length]),
    ) as Record<MenuQuadrant, number>;
    return {
      from,
      to,
      branchId: q.branchId ?? null,
      methodology:
        'Sản lượng = tổng số ly/món bán trên bill đã thanh toán (bỏ bill đã hoàn toàn phần). Doanh thu ròng dòng = giá dòng − khuyến mãi phân bổ − giảm giá tay phân bổ theo giá trị dòng. Biên lãi/món = (doanh thu ròng − giá vốn BOM snapshot) ÷ sản lượng. Ngưỡng: trung bình sản lượng/món và biên lãi bình quân gia quyền theo sản lượng.',
      avgQty: result.avgQty,
      avgMargin: result.avgMargin,
      counts,
      missingCostItems: result.items.filter((i) => i.missingCost).map((i) => i.itemName),
      items: result.items,
    };
  }

  // ---------- AOV & bill structure (FN-1906) ----------

  async billStructure(user: AuthUser, q: { branchId?: string; from?: string; to?: string }) {
    const { from, to } = assertRange(q.from, q.to);
    const branches = await this.scopeBranches(user, q.branchId);
    const { orders } = await this.loadSales(user.tenantId, branches, from, to);
    const sold = orders.filter((o) => o.status === 'PAID' || o.status === 'REFUNDED');
    const toppingOptions = await this.prisma.option.findMany({
      where: { tenantId: user.tenantId, optionGroup: { kind: 'TOPPING' } },
      select: { id: true },
    });
    const toppingIds = new Set(toppingOptions.map((o) => o.id));
    const branchMap = new Map(branches.map((b) => [b.id, b]));

    type Bucket = { bills: number; revenue: number };
    const add = (map: Map<string, Bucket>, key: string, revenue: number) => {
      const cur = map.get(key) ?? { bills: 0, revenue: 0 };
      cur.bills += 1;
      cur.revenue += revenue;
      map.set(key, cur);
    };
    const byBranch = new Map<string, Bucket>();
    const byHour = new Map<string, Bucket>();
    const byChannel = new Map<string, Bucket>();
    let withTopping = 0;
    let multiItem = 0;
    let withPromotion = 0;
    let cups = 0;
    for (const o of sold) {
      const revenue = num(o.grandTotal);
      const b = branchMap.get(o.branchId)!;
      add(byBranch, o.branchId, revenue);
      add(byHour, String(zonedParts(o.paidAt!, b.timezone).hour).padStart(2, '0'), revenue);
      add(byChannel, o.orderType, revenue);
      const qty = o.lines.reduce((s, l) => s + l.qty, 0);
      cups += qty;
      if (o.lines.some((l) => l.options.some((op) => toppingIds.has(op.optionId)))) withTopping++;
      if (qty >= 2) multiItem++;
      if (o.discounts.length) withPromotion++;
    }
    const revenue = sold.reduce((s, o) => s + num(o.grandTotal), 0);
    const fmt = (map: Map<string, Bucket>, label: (k: string) => string) =>
      [...map.entries()]
        .map(([key, v]) => ({
          key,
          label: label(key),
          bills: v.bills,
          revenue: v.revenue,
          aov: v.bills ? Math.round(v.revenue / v.bills) : 0,
        }))
        .sort((a, b) => a.key.localeCompare(b.key));
    return {
      from,
      to,
      bills: sold.length,
      revenue,
      aov: sold.length ? Math.round(revenue / sold.length) : 0,
      itemsPerBill: sold.length ? Math.round((cups / sold.length) * 100) / 100 : 0,
      toppingRatePct: pct(withTopping, sold.length),
      attachRatePct: pct(multiItem, sold.length),
      promotionBillRatePct: pct(withPromotion, sold.length),
      byBranch: fmt(byBranch, (k) => branchMap.get(k)?.name ?? k),
      byHour: fmt(byHour, (k) => `${k}:00`),
      byChannel: fmt(byChannel, (k) => CHANNEL_LABELS[k] ?? k),
      definitions: {
        toppingRate: 'Tỷ lệ bill có ít nhất một topping',
        attachRate: 'Tỷ lệ bill có từ 2 ly/món trở lên (bán kèm)',
      },
    };
  }

  // ---------- Staff performance (FN-1503) ----------

  async staffPerformance(user: AuthUser, q: { branchId?: string; from?: string; to?: string }) {
    const { from, to } = assertRange(q.from, q.to);
    const branches = await this.scopeBranches(user, q.branchId);
    const { orders } = await this.loadSales(user.tenantId, branches, from, to);
    const rows = new Map<string, { bills: number; revenue: number; voids: number; discount: number }>();
    for (const o of orders) {
      const r = rows.get(o.createdById) ?? { bills: 0, revenue: 0, voids: 0, discount: 0 };
      if (o.status === 'VOIDED') r.voids++;
      else {
        r.bills++;
        r.revenue += num(o.grandTotal);
        r.discount += num(o.manualDiscount);
      }
      rows.set(o.createdById, r);
    }
    const employees = await this.prisma.employee.findMany({
      where: { tenantId: user.tenantId, id: { in: [...rows.keys()] } },
      select: { id: true, fullName: true, roleCode: true },
    });
    const names = new Map(employees.map((e) => [e.id, e]));
    const tipRows = await this.prisma.tip.groupBy({
      by: ['employeeId'],
      where: {
        tenantId: user.tenantId,
        createdAt: { gte: new Date(from), lte: new Date(`${to}T23:59:59.999Z`) },
        ...(q.branchId ? { branchId: q.branchId } : {}),
      },
      _sum: { amount: true },
    });
    const tipsByEmp = new Map(
      tipRows.filter((t) => t.employeeId).map((t) => [t.employeeId!, Number(t._sum.amount ?? 0)]),
    );
    return {
      from,
      to,
      tipNote: 'Tip ghi nhận qua POS nhà hàng; không tính vào doanh thu hay P&L.',
      rows: [...rows.entries()]
        .map(([employeeId, r]) => ({
          employeeId,
          fullName: names.get(employeeId)?.fullName ?? '—',
          roleCode: names.get(employeeId)?.roleCode ?? null,
          bills: r.bills,
          revenue: r.revenue,
          aov: r.bills ? Math.round(r.revenue / r.bills) : 0,
          voids: r.voids,
          voidRatePct: pct(r.voids, r.bills + r.voids),
          manualDiscount: r.discount,
          tips: tipsByEmp.get(employeeId) ?? 0,
        }))
        .sort((a, b) => b.revenue - a.revenue),
    };
  }

  // ---------- Promotion effectiveness, basic (FN-1905) ----------

  async promotionEffectiveness(user: AuthUser, q: { branchId?: string; from?: string; to?: string }) {
    const { from, to } = assertRange(q.from, q.to);
    const branches = await this.scopeBranches(user, q.branchId);
    const tz = branches[0]?.timezone ?? 'Asia/Ho_Chi_Minh';
    const promos = await this.prisma.promotion.findMany({
      where: {
        tenantId: user.tenantId,
        startAt: { lte: new Date(`${addDays(to, 1)}T00:00:00.000Z`) },
        endAt: { gte: new Date(`${addDays(from, -1)}T00:00:00.000Z`) },
      },
      orderBy: { startAt: 'desc' },
    });
    const out = [];
    for (const p of promos) {
      const pStart = zonedParts(p.startAt, tz).date;
      const pEnd = zonedParts(p.endAt, tz).date;
      const runFrom = pStart > from ? pStart : from;
      const runTo = pEnd < to ? pEnd : to;
      if (runFrom > runTo) continue;
      const days = Math.round((Date.parse(`${runTo}T00:00:00Z`) - Date.parse(`${runFrom}T00:00:00Z`)) / 86_400_000) + 1;
      const baseTo = addDays(runFrom, -1);
      const baseFrom = addDays(baseTo, -(days - 1));
      const run = await this.loadSales(user.tenantId, branches, runFrom, runTo);
      const base = await this.loadSales(user.tenantId, branches, baseFrom, baseTo);
      const used = run.orders.filter((o) => o.status !== 'VOIDED' && o.discounts.some((d) => d.promotionId === p.id));
      const cost = used.reduce(
        (s, o) => s + o.discounts.filter((d) => d.promotionId === p.id).reduce((ds, d) => ds + num(d.amount), 0),
        0,
      );
      const view = (s: SalesSummary) => ({
        revenuePerDay: Math.round(s.revenue / days),
        billsPerDay: Math.round((s.bills / days) * 100) / 100,
        aov: s.bills ? Math.round(s.revenue / s.bills) : 0,
        grossMarginPct: pct(s.grossProfit, s.netSales),
      });
      const during = view(this.summarize(run.orders, run.refunds));
      const baseline = view(this.summarize(base.orders, base.refunds));
      out.push({
        promotionId: p.id,
        code: p.code,
        name: p.name,
        type: p.type,
        runFrom,
        runTo,
        baseFrom,
        baseTo,
        usageBills: used.length,
        promotionCost: cost,
        promotionRevenue: used.reduce((s, o) => s + num(o.grandTotal), 0),
        during,
        baseline,
        upliftRevenuePct: baseline.revenuePerDay
          ? pct(during.revenuePerDay - baseline.revenuePerDay, baseline.revenuePerDay)
          : null,
      });
    }
    return {
      from,
      to,
      methodology:
        'So sánh trung bình/ngày trong thời gian chạy CTKM với kỳ nền cùng độ dài ngay trước đó. Chi phí CTKM = tổng giảm giá đã áp trên bill.',
      promotions: out,
    };
  }

  // ---------- Owner dashboard (FN-1908) ----------

  async ownerDashboard(user: AuthUser, q: { branchId?: string; date?: string }) {
    const branches = await this.scopeBranches(user, q.branchId);
    const ent = await this.entitlements.forTenant(user.tenantId);
    const tz = branches[0]?.timezone ?? 'Asia/Ho_Chi_Minh';
    const cutoff = branches[0]?.businessDayCutoff ?? '00:00';
    const today = q.date && ISO_DAY.test(q.date) ? q.date : businessDate(new Date(), tz, cutoff);
    const yesterday = addDays(today, -1);
    const weekFrom = addDays(today, -6);
    const monthFrom = `${today.slice(0, 7)}-01`;

    const week = await this.loadSales(user.tenantId, branches, weekFrom, today);
    const branchMap = new Map(branches.map((b) => [b.id, b]));
    const dayOrders = (d: string) => week.orders.filter((o) => o.businessDay === d);
    const dayRefunds = (d: string) =>
      week.refunds.filter((r) => {
        const b = branchMap.get(r.order.branchId)!;
        return businessDate(r.approvedAt, b.timezone, b.businessDayCutoff) === d;
      });
    const todaySummary = this.summarize(dayOrders(today), dayRefunds(today));
    const yesterdaySummary = this.summarize(dayOrders(yesterday), dayRefunds(yesterday));
    const series = Array.from({ length: 7 }, (_, i) => {
      const d = addDays(weekFrom, i);
      const s = this.summarize(dayOrders(d), dayRefunds(d));
      return { date: d, revenue: s.revenue, bills: s.bills };
    });

    const items = new Map<string, { itemName: string; qty: number; revenue: number }>();
    for (const o of dayOrders(today)) {
      if (o.status === 'VOIDED') continue;
      for (const l of o.lines) {
        const r = items.get(l.menuItemId) ?? { itemName: l.itemName, qty: 0, revenue: 0 };
        r.qty += l.qty;
        r.revenue += num(l.lineTotal) - num(l.discountAmount);
        items.set(l.menuItemId, r);
      }
    }

    const kpi = ent.features.BUSINESS
      ? await this.kpi(user, { branchId: q.branchId, periodType: 'MONTH', periodKey: today.slice(0, 7) })
      : null;
    const kpiRevenue = kpi?.chain.find((m) => m.metric === 'REVENUE') ?? null;

    const canCost = COST_VIEW_ROLES.includes(user.roleCode);
    let pnl: {
      foodCostPct: number;
      laborCostPct: number | null;
      provisionalProfit: number;
      netSales: number;
      laborProvisional: boolean;
    } | null = null;
    if (ent.features.FINANCE && canCost && (q.branchId || CHAIN_PNL_ROLES.includes(user.roleCode))) {
      const raw = q.branchId
        ? await this.finance.branchPnl(user, q.branchId, monthFrom, today)
        : await this.finance.chainPnl(user, monthFrom, today);
      const net = raw.lines[2].amount;
      pnl = {
        foodCostPct: Math.round(raw.foodCostPct * 100) / 100,
        laborCostPct: ent.features.HRM ? pct(raw.lines[5].amount, net) : null,
        provisionalProfit: raw.lines[9].amount,
        netSales: net,
        laborProvisional: raw.laborProvisional,
      };
    }
    let labor: { laborCostPct: number; targetPct: number; overTarget: boolean; provisional: boolean } | null = null;
    if (ent.features.HRM && canCost && branches.length) {
      let cost = 0;
      let net = 0;
      let provisional = false;
      let targetPct = 0;
      for (const b of branches) {
        const l = await this.hrm.laborCost(user, b.id, monthFrom, today);
        cost += l.laborCost;
        net += l.netRevenue;
        provisional = provisional || l.provisional;
        targetPct = l.targetPct;
      }
      const lp = pct(cost, net);
      labor = { laborCostPct: lp, targetPct, overTarget: lp > targetPct, provisional };
    }
    const lowStock = ent.features.INVENTORY
      ? ((await this.inventory.lowStock(user, q.branchId)) as Array<{
          ingredient: { name: string };
          warehouse: { name: string };
          qtyBase: unknown;
        }>)
      : null;

    return {
      date: today,
      branchId: q.branchId ?? null,
      features: ent.features,
      subscription: {
        state: ent.state,
        readOnly: ent.readOnly,
        plan: ent.plan?.name ?? null,
        endAt: ent.subscription?.endAt ?? null,
      },
      today: {
        revenue: todaySummary.revenue,
        bills: todaySummary.bills,
        aov: todaySummary.bills ? Math.round(todaySummary.revenue / todaySummary.bills) : 0,
        discount: todaySummary.discount,
        vsYesterdayPct: yesterdaySummary.revenue
          ? pct(todaySummary.revenue - yesterdaySummary.revenue, yesterdaySummary.revenue)
          : null,
      },
      series,
      kpi: kpiRevenue ? { ...kpiRevenue, alerts: kpi?.alerts ?? [] } : null,
      pnl,
      labor,
      lowStock: lowStock
        ? {
            count: lowStock.length,
            items: lowStock
              .slice(0, 5)
              .map((s) => ({ name: s.ingredient.name, warehouse: s.warehouse.name, qty: Number(s.qtyBase) })),
          }
        : null,
      topItems: [...items.values()].sort((a, b) => b.qty - a.qty).slice(0, 5),
      methodology: REVENUE_METHOD,
    };
  }

  // ---------- Export (FN-1508) ----------

  async exportFile(
    user: AuthUser,
    type: string,
    format: string,
    q: { branchId?: string; from?: string; to?: string; periodKey?: string; periodType?: KpiPeriodType },
  ) {
    let headers: string[];
    let rows: unknown[][];
    if (type === 'kpi') {
      const data = await this.kpi(user, q);
      headers = ['Chi nhánh', 'Chỉ tiêu', 'Mục tiêu', 'Thực đạt', '% đạt', 'Dự báo cuối kỳ', 'Trạng thái'];
      rows = data.branches.flatMap((b) =>
        b.metrics.map((m) => [b.branchName, m.metric, m.target ?? '', m.actual, m.pct ?? '', m.forecast ?? '', m.status]),
      );
    } else if (type === 'menu-engineering') {
      const data = await this.menuEngineering(user, { ...q, persist: false });
      headers = ['Món', 'Sản lượng', 'Doanh thu', 'Giá vốn', 'Biên lãi/món', 'Nhóm', 'Gợi ý'];
      rows = data.items.map((i) => [i.itemName, i.qty, i.revenue, Math.round(i.cost), i.unitMargin, i.quadrantLabel, i.suggestion]);
    } else if (type === 'bill-structure') {
      const data = await this.billStructure(user, q);
      headers = ['Nhóm', 'Khoá', 'Số bill', 'Doanh thu', 'AOV'];
      rows = [
        ...data.byBranch.map((r) => ['Chi nhánh', r.label, r.bills, r.revenue, r.aov]),
        ...data.byHour.map((r) => ['Khung giờ', r.label, r.bills, r.revenue, r.aov]),
        ...data.byChannel.map((r) => ['Kênh', r.label, r.bills, r.revenue, r.aov]),
      ];
    } else if (type === 'staff') {
      const data = await this.staffPerformance(user, q);
      headers = ['Nhân viên', 'Số bill', 'Doanh thu', 'AOV', 'Huỷ', 'Tỷ lệ huỷ %', 'Giảm tay'];
      rows = data.rows.map((r) => [r.fullName, r.bills, r.revenue, r.aov, r.voids, r.voidRatePct, r.manualDiscount]);
    } else if (type === 'promotions') {
      const data = await this.promotionEffectiveness(user, q);
      headers = ['Mã', 'Tên', 'Từ', 'Đến', 'Số bill áp', 'Chi phí KM', 'DT/ngày (chạy)', 'DT/ngày (nền)', 'Tăng trưởng %'];
      rows = data.promotions.map((p) => [
        p.code, p.name, p.runFrom, p.runTo, p.usageBills, p.promotionCost,
        p.during.revenuePerDay, p.baseline.revenuePerDay, p.upliftRevenuePct ?? '',
      ]);
    } else {
      throw new BadRequestException('Loại báo cáo không hỗ trợ');
    }
    const stamp = new Date().toISOString().slice(0, 10);
    if (format === 'xlsx' || format === 'excel') {
      return { body: toExcelXml(type, headers, rows), mime: 'application/vnd.ms-excel', filename: `${type}-${stamp}.xls` };
    }
    return { body: toCsv(headers, rows), mime: 'text/csv; charset=utf-8', filename: `${type}-${stamp}.csv` };
  }
}
