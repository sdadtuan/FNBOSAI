import { Injectable } from '@nestjs/common';
import { AiAnomalySeverity, AiAnomalyStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthUser } from '../../common/types';
import { scopedBranchIds } from '../../common/branch-scope';
import { AiToolsService } from './ai-tools.service';

const DAY = 86_400_000;

@Injectable()
export class AiAnomalyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tools: AiToolsService,
  ) {}

  private severity(value: number, baseline: number): AiAnomalySeverity {
    const ratio = baseline > 0 ? value / baseline : value;
    if (ratio >= 4 || value >= 10) return 'CRITICAL';
    if (ratio >= 2.5) return 'HIGH';
    if (ratio >= 1.8) return 'MEDIUM';
    return 'LOW';
  }

  async scan(user: AuthUser, branchId?: string) {
    const tenantId = user.tenantId;
    const since = new Date(Date.now() - 28 * DAY);
    const todayStart = new Date();
    todayStart.setUTCHours(0, 0, 0, 0);
    const orderBranch = branchId ? { order: { branchId } } : {};
    const branchFilter = branchId ? { branchId } : {};

    const voids = await this.prisma.orderVoidRefund.groupBy({
      by: ['requestedBy'],
      where: { tenantId, approvedAt: { gte: todayStart }, ...orderBranch },
      _count: { _all: true },
      _sum: { amount: true },
    });
    const hist = await this.prisma.orderVoidRefund.groupBy({
      by: ['requestedBy'],
      where: { tenantId, approvedAt: { gte: since, lt: todayStart }, ...orderBranch },
      _count: { _all: true },
    });
    const histAvg = hist.length ? hist.reduce((s, h) => s + h._count._all, 0) / hist.length / 28 : 0;

    const created: string[] = [];
    for (const row of voids) {
      const count = row._count._all;
      const baseline = Math.max(0.1, histAvg);
      if (count < 2 && count < baseline * 1.5) continue;
      const sev = this.severity(count, baseline);
      const alert = await this.prisma.aiAnomalyAlert.create({
        data: {
          tenantId,
          branchId: branchId ?? null,
          alertType: 'REFUND_SPIKE',
          severity: sev,
          metricValue: count,
          baselineValue: baseline,
          threshold: baseline * 1.5,
          employeeId: row.requestedBy,
          explanation: `Nhân viên có ${count} lần hoàn/hủy hôm nay, nền ~${baseline.toFixed(1)} lần/ngày (4 tuần). Nên rà soát bill và ca.`,
          status: 'OPEN',
        },
      });
      created.push(alert.id);
    }

    const manualOrders = await this.prisma.order.findMany({
      where: {
        tenantId,
        paidAt: { gte: todayStart },
        manualDiscount: { gt: 0 },
        ...branchFilter,
      },
      select: { manualDiscount: true, subtotal: true, createdById: true, branchId: true },
    });
    const manualTotal = manualOrders.reduce((s, o) => s + Number(o.manualDiscount), 0);
    if (manualOrders.length >= 3 || manualTotal > 200_000) {
      const alert = await this.prisma.aiAnomalyAlert.create({
        data: {
          tenantId,
          branchId: branchId ?? manualOrders[0]?.branchId ?? null,
          alertType: 'MANUAL_DISCOUNT_SPIKE',
          severity: manualTotal > 500_000 ? 'HIGH' : 'MEDIUM',
          metricValue: manualTotal,
          baselineValue: 50_000,
          threshold: 100_000,
          explanation: `Giảm giá tay trong ngày ${manualTotal.toLocaleString('vi-VN')} ₫ trên ${manualOrders.length} bill.`,
          status: 'OPEN',
        },
      });
      created.push(alert.id);
    }

    const shifts = await this.prisma.shift.findMany({
      where: { tenantId, status: 'CLOSED', closedAt: { gte: since }, ...branchFilter },
      select: { difference: true, branchId: true },
    });
    const badShifts = shifts.filter((s) => s.difference != null && Math.abs(Number(s.difference)) > 50_000);
    if (badShifts.length >= 2) {
      const alert = await this.prisma.aiAnomalyAlert.create({
        data: {
          tenantId,
          branchId: branchId ?? badShifts[0].branchId,
          alertType: 'CASH_VARIANCE',
          severity: 'HIGH',
          metricValue: badShifts.length,
          baselineValue: 0,
          threshold: 1,
          explanation: `${badShifts.length} ca đóng có lệch quỹ > 50.000 ₫ trong 4 tuần gần đây.`,
          status: 'OPEN',
        },
      });
      created.push(alert.id);
    }

    const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
    try {
      const fc = await this.tools.run(user, 'food_cost', branchId, todayStr, todayStr);
      const avg = Number((fc.data as { avgFoodCostPct?: number } | null)?.avgFoodCostPct ?? 0);
      const fcCap = 38;
      if (fc.hasData && avg > fcCap) {
        const alert = await this.prisma.aiAnomalyAlert.create({
          data: {
            tenantId,
            branchId: branchId ?? null,
            alertType: 'FOOD_COST_HIGH',
            severity: avg > fcCap * 1.15 ? 'HIGH' : 'MEDIUM',
            metricValue: avg,
            baselineValue: fcCap,
            threshold: fcCap,
            explanation: `Food Cost % hôm nay ${avg.toFixed(1)}% vượt trần mục tiêu ${fcCap}%. Kiểm tra BOM, hao hụt và giá nguyên liệu.`,
            status: 'OPEN',
          },
        });
        created.push(alert.id);
      }
    } catch {
      /* role may not access food_cost */
    }

    const branches =
      branchId != null
        ? [branchId]
        : (await this.prisma.branch.findMany({ where: { tenantId, status: 'ACTIVE' }, select: { id: true } })).map((b) => b.id);
    for (const bid of branches.slice(0, 5)) {
      try {
        const lc = await this.tools.run(user, 'labor_cost', bid, todayStr, todayStr);
        const pct = Number((lc.data as { laborCostPct?: number } | null)?.laborCostPct ?? 0);
        const lcCap = 32;
        if (lc.hasData && pct > lcCap) {
          const alert = await this.prisma.aiAnomalyAlert.create({
            data: {
              tenantId,
              branchId: bid,
              alertType: 'LABOR_COST_HIGH',
              severity: pct > lcCap * 1.2 ? 'HIGH' : 'MEDIUM',
              metricValue: pct,
              baselineValue: lcCap,
              threshold: lcCap,
              explanation: `Labor Cost % chi nhánh ${pct.toFixed(1)}% vượt trần ${lcCap}%. Rà soát ca và bảng công.`,
              status: 'OPEN',
            },
          });
          created.push(alert.id);
        }
      } catch {
        /* skip branch */
      }
    }

    const wasteToday = await this.prisma.stockDoc.count({
      where: { tenantId, docType: 'WASTE', status: 'POSTED', postedAt: { gte: todayStart }, ...(branchId ? { branchId } : {}) },
    });
    const wasteHist = await this.prisma.stockDoc.count({
      where: {
        tenantId,
        docType: 'WASTE',
        status: 'POSTED',
        postedAt: { gte: since, lt: todayStart },
        ...(branchId ? { branchId } : {}),
      },
    });
    const wasteBaseline = Math.max(0.2, wasteHist / 28);
    if (wasteToday >= 2 && wasteToday >= wasteBaseline * 1.8) {
      const alert = await this.prisma.aiAnomalyAlert.create({
        data: {
          tenantId,
          branchId: branchId ?? null,
          alertType: 'BOM_WASTE',
          severity: this.severity(wasteToday, wasteBaseline),
          metricValue: wasteToday,
          baselineValue: wasteBaseline,
          threshold: wasteBaseline * 1.8,
          explanation: `${wasteToday} phiếu hao hụt kho hôm nay, nền ~${wasteBaseline.toFixed(1)} phiếu/ngày (4 tuần). Kiểm tra định lượng BOM và kho.`,
          status: 'OPEN',
        },
      });
      created.push(alert.id);
    }

    return { created: created.length, ids: created };
  }

  async list(user: AuthUser, q: { status?: AiAnomalyStatus; branchId?: string; severity?: AiAnomalySeverity }) {
    const scoped = scopedBranchIds(user);
    return this.prisma.aiAnomalyAlert.findMany({
      where: {
        tenantId: user.tenantId,
        ...(q.status ? { status: q.status } : {}),
        ...(q.severity ? { severity: q.severity } : {}),
        ...(q.branchId ? { branchId: q.branchId } : scoped ? { branchId: { in: scoped } } : {}),
      },
      orderBy: { detectedAt: 'desc' },
      take: 100,
    });
  }

  async setStatus(user: AuthUser, id: string, status: AiAnomalyStatus) {
    const row = await this.prisma.aiAnomalyAlert.findFirst({ where: { id, tenantId: user.tenantId } });
    if (!row) return null;
    return this.prisma.aiAnomalyAlert.update({
      where: { id },
      data: {
        status,
        acknowledgedAt: status === 'ACKNOWLEDGED' ? new Date() : row.acknowledgedAt,
        resolvedAt: status === 'RESOLVED' || status === 'DISMISSED' ? new Date() : row.resolvedAt,
      },
    });
  }
}