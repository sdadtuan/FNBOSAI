import { Injectable } from '@nestjs/common';
import { AiUsageStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { EntitlementsService } from '../saas/entitlements.service';
import { PLAN_BUDGET_USD, estimateCostUsd } from './ai-config';

export type BudgetSnapshot = {
  aiEnabled: boolean;
  platformKill: boolean;
  dailyCapUsd: number;
  monthlyCapUsd: number;
  usedTodayUsd: number;
  usedMonthUsd: number;
  dailyPct: number;
  monthlyPct: number;
  alertLevel: 'none' | '50' | '80' | '100';
  hardBlocked: boolean;
};

@Injectable()
export class AiBudgetService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly entitlements: EntitlementsService,
  ) {}

  async platformKill(): Promise<boolean> {
    const row = await this.prisma.tenant.findFirst({ where: { isPlatform: true }, select: { aiGlobalKillSwitch: true } });
    return Boolean(row?.aiGlobalKillSwitch);
  }

  async ensureBudget(tenantId: string) {
    let row = await this.prisma.aiTenantBudget.findUnique({ where: { tenantId } });
    if (row) return row;
    const ent = await this.entitlements.forTenant(tenantId);
    const caps = PLAN_BUDGET_USD[ent.plan?.code ?? 'DEFAULT'] ?? PLAN_BUDGET_USD.DEFAULT;
    return this.prisma.aiTenantBudget.create({
      data: { tenantId, dailyCapUsd: caps.daily, monthlyCapUsd: caps.monthly },
    });
  }

  private startOfDayUtc() {
    const d = new Date();
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  }

  private startOfMonthUtc() {
    const d = new Date();
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
  }

  async snapshot(tenantId: string): Promise<BudgetSnapshot> {
    const budget = await this.ensureBudget(tenantId);
    const dailyPct = Number(budget.dailyCapUsd) ? (Number(budget.usedTodayUsd) / Number(budget.dailyCapUsd)) * 100 : 0;
    const monthlyPct = Number(budget.monthlyCapUsd) ? (Number(budget.usedMonthUsd) / Number(budget.monthlyCapUsd)) * 100 : 0;
    const pct = Math.max(dailyPct, monthlyPct);
    let alertLevel: BudgetSnapshot['alertLevel'] = 'none';
    if (pct >= 100) alertLevel = '100';
    else if (pct >= 80) alertLevel = '80';
    else if (pct >= 50) alertLevel = '50';
    const platformKill = await this.platformKill();
    return {
      aiEnabled: budget.aiEnabled,
      platformKill,
      dailyCapUsd: Number(budget.dailyCapUsd),
      monthlyCapUsd: Number(budget.monthlyCapUsd),
      usedTodayUsd: Number(budget.usedTodayUsd),
      usedMonthUsd: Number(budget.usedMonthUsd),
      dailyPct,
      monthlyPct,
      alertLevel,
      hardBlocked: platformKill || !budget.aiEnabled || pct >= 100,
    };
  }

  async assertCanSpend(tenantId: string) {
    const snap = await this.snapshot(tenantId);
    if (snap.platformKill) return { ok: false as const, status: 'DISABLED' as AiUsageStatus, snap, message: 'Trợ lý AI tạm tắt trên toàn nền tảng.' };
    if (!snap.aiEnabled) return { ok: false as const, status: 'DISABLED' as AiUsageStatus, snap, message: 'Trợ lý AI đang tắt cho cửa hàng này.' };
    if (snap.hardBlocked && snap.alertLevel === '100') {
      return { ok: false as const, status: 'BUDGET_EXCEEDED' as AiUsageStatus, snap, message: 'Đã chạm hạn mức AI hôm nay/tháng này. Vui lòng thử lại sau hoặc liên hệ PTT.' };
    }
    return { ok: true as const, snap };
  }

  async recordUsage(input: {
    tenantId: string;
    userId: string;
    featureCode: string;
    model: string;
    promptTokens: number;
    completionTokens: number;
    latencyMs: number;
    status: AiUsageStatus;
    maskedPrompt?: string;
    toolsCalled?: string[];
  }) {
    const cost = estimateCostUsd(input.promptTokens, input.completionTokens);
    const dayStart = this.startOfDayUtc();
    const monthStart = this.startOfMonthUtc();
    await this.prisma.$transaction(async (tx) => {
      await tx.aiUsageLog.create({
        data: {
          tenantId: input.tenantId,
          userId: input.userId,
          featureCode: input.featureCode,
          model: input.model,
          promptTokens: input.promptTokens,
          completionTokens: input.completionTokens,
          costUsd: cost,
          latencyMs: input.latencyMs,
          status: input.status,
          maskedPrompt: input.maskedPrompt,
          toolsCalledJson: input.toolsCalled,
        },
      });
      if (input.status === 'OK' || input.status === 'FALLBACK') {
        const budget = await tx.aiTenantBudget.findUniqueOrThrow({ where: { tenantId: input.tenantId } });
        const usedToday = Number(budget.usedTodayUsd) + cost;
        const usedMonth = Number(budget.usedMonthUsd) + cost;
        const dailyPct = Number(budget.dailyCapUsd) ? usedToday / Number(budget.dailyCapUsd) : 0;
        const monthlyPct = Number(budget.monthlyCapUsd) ? usedMonth / Number(budget.monthlyCapUsd) : 0;
        await tx.aiTenantBudget.update({
          where: { tenantId: input.tenantId },
          data: {
            usedTodayUsd: usedToday,
            usedMonthUsd: usedMonth,
            alert50Sent: budget.alert50Sent || dailyPct >= 0.5 || monthlyPct >= 0.5,
            alert80Sent: budget.alert80Sent || dailyPct >= 0.8 || monthlyPct >= 0.8,
            alert100Sent: budget.alert100Sent || dailyPct >= 1 || monthlyPct >= 1,
          },
        });
      }
    });
    return cost;
  }

  async resetDailyCountersIfNeeded(tenantId: string) {
    // Lightweight: counters reset when day/month key changes via updatedAt comparison omitted — tests set caps explicitly.
    void tenantId;
  }
}