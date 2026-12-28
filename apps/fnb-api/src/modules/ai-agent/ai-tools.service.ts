import { Injectable } from '@nestjs/common';
import { AuthUser } from '../../common/types';
import { toNumber } from '../../common/money';
import { ReportsService } from '../reports/reports.service';
import { FinanceService } from '../finance/finance.service';
import { HrmService } from '../hrm/hrm.service';
import { BusinessService } from '../business/business.service';
import { assertTool, AiToolName, resolveBranchScope } from './ai-access';

export type AiSource = {
  report: string;
  period: string;
  branchId?: string | null;
  href: string;
};

export type AiToolResult = {
  tool: AiToolName;
  hasData: boolean;
  summary: string;
  data: unknown;
  sources: AiSource[];
};

@Injectable()
export class AiToolsService {
  constructor(
    private readonly reports: ReportsService,
    private readonly finance: FinanceService,
    private readonly hrm: HrmService,
    private readonly business: BusinessService,
  ) {}

  private today() {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
  }

  private monthKey(d = this.today()) {
    return d.slice(0, 7);
  }

  async run(user: AuthUser, tool: AiToolName, branchId?: string | null, from?: string, to?: string): Promise<AiToolResult> {
    assertTool(user, tool);
    const scope = resolveBranchScope(user, branchId);
    const rangeFrom = from ?? this.today();
    const rangeTo = to ?? rangeFrom;
    const period = `${rangeFrom} → ${rangeTo}`;
    const branchQ = scope ?? undefined;

    switch (tool) {
      case 'revenue': {
        const data = await this.reports.revenue(user, { from: rangeFrom, to: rangeTo, branchId: branchQ, groupBy: 'day' });
        const revenue = Number(data.current?.revenue ?? 0);
        const bills = Number(data.current?.bills ?? 0);
        const hasData = revenue > 0 || bills > 0;
        return {
          tool,
          hasData,
          summary: hasData
            ? `Doanh thu ${revenue.toLocaleString('vi-VN')} ₫ trên ${bills} bill (${period}).`
            : 'chưa có dữ liệu',
          data: { revenue, bills, groups: data.groups },
          sources: [{ report: 'Doanh thu', period, branchId: scope ?? null, href: '/admin/reports' }],
        };
      }
      case 'top_items': {
        const data = (await this.reports.items(user, { from: rangeFrom, to: rangeTo, branchId: branchQ })) as {
          items: { itemName: string; qty: number; revenue: number }[];
        };
        const top = data.items.slice(0, 5);
        const hasData = top.length > 0 && top.some((i) => i.qty > 0);
        return {
          tool,
          hasData,
          summary: hasData
            ? `Top món: ${top.map((i) => `${i.itemName} (${i.qty} ly, ${i.revenue.toLocaleString('vi-VN')} ₫)`).join('; ')}.`
            : 'chưa có dữ liệu',
          data: { items: top },
          sources: [{ report: 'Món bán chạy', period, branchId: scope ?? null, href: '/admin/reports' }],
        };
      }
      case 'cash': {
        const data = await this.reports.cash(user, { from: rangeFrom, to: rangeTo, branchId: branchQ });
        const shifts = data.shifts ?? [];
        const hasData = shifts.length > 0;
        const worst = shifts.find((s) => s.difference != null && Math.abs(s.difference) > 0);
        return {
          tool,
          hasData,
          summary: hasData
            ? `Có ${shifts.length} ca; ${worst ? `lệch quỹ lớn nhất ${worst.difference?.toLocaleString('vi-VN')} ₫ tại ${worst.branch}.` : 'không có lệch quỹ ghi nhận.'}`
            : 'chưa có dữ liệu',
          data,
          sources: [{ report: 'Đối soát quỹ ca', period, branchId: scope ?? null, href: '/admin/reports' }],
        };
      }
      case 'inventory': {
        const data = await this.reports.inventory(user, { from: rangeFrom, to: rangeTo, branchId: branchQ });
        const rows = data.rows ?? [];
        const hasData = rows.length > 0;
        return {
          tool,
          hasData,
          summary: hasData ? `Có ${rows.length} dòng tồn kho trong kỳ.` : 'chưa có dữ liệu',
          data,
          sources: [{ report: 'Nhập–xuất–tồn', period, branchId: scope ?? null, href: '/admin/inventory' }],
        };
      }
      case 'food_cost': {
        const data = (await this.reports.items(user, { from: rangeFrom, to: rangeTo, branchId: branchQ })) as {
          items: { foodCostPct: number | null; revenue: number }[];
        };
        const withFc = data.items.filter((i) => i.foodCostPct != null);
        const hasData = withFc.length > 0;
        const avg = hasData ? withFc.reduce((s, i) => s + (i.foodCostPct ?? 0), 0) / withFc.length : 0;
        return {
          tool,
          hasData,
          summary: hasData ? `Food Cost % trung bình ${avg.toFixed(1)}% (${period}).` : 'chưa có dữ liệu',
          data: { avgFoodCostPct: avg },
          sources: [{ report: 'Food Cost %', period, branchId: scope ?? null, href: '/admin/reports' }],
        };
      }
      case 'pnl': {
        const pnl = scope
          ? await this.finance.branchPnl(user, scope, rangeFrom, rangeTo)
          : await this.finance.chainPnl(user, rangeFrom, rangeTo);
        const lines = (pnl as { lines?: { amount: number }[] }).lines ?? [];
        const net = lines[9]?.amount ?? 0;
        const hasData = Math.abs(net) > 0 || lines.some((l) => Math.abs(l.amount) > 0);
        return {
          tool,
          hasData,
          summary: hasData ? `Lãi ròng ước tính ${net.toLocaleString('vi-VN')} ₫ (tạm tính nếu kỳ chưa chốt).` : 'chưa có dữ liệu',
          data: pnl,
          sources: [{ report: 'P&L', period, branchId: scope ?? null, href: '/admin/finance/pnl' }],
        };
      }
      case 'labor_cost': {
        if (!scope) {
          return {
            tool,
            hasData: false,
            summary: 'Vui lòng chọn chi nhánh để xem Labor Cost; quản lý chi nhánh không xem lương toàn chuỗi.',
            data: null,
            sources: [],
          };
        }
        const data = await this.hrm.laborCost(user, scope, rangeFrom, rangeTo);
        const pct = Number((data as { laborCostPct?: number }).laborCostPct ?? 0);
        const hasData = pct > 0 || Number((data as { revenue?: number }).revenue ?? 0) > 0;
        return {
          tool,
          hasData,
          summary: hasData ? `Labor Cost % ≈ ${pct.toFixed(1)}% (${period}).` : 'chưa có dữ liệu',
          data,
          sources: [{ report: 'Labor Cost', period, branchId: scope, href: '/admin/hrm/labor-cost' }],
        };
      }
      case 'kpi': {
        const pk = this.monthKey(rangeFrom);
        const data = await this.business.kpi(user, { periodType: 'MONTH', periodKey: pk, branchId: scope });
        const rev = (data as { chain?: { metrics?: { metric: string; actual: number }[] } }).chain?.metrics?.find(
          (m) => m.metric === 'REVENUE',
        );
        const hasData = (rev?.actual ?? 0) > 0;
        return {
          tool,
          hasData,
          summary: hasData ? `KPI doanh thu tháng ${pk}: thực đạt ${(rev?.actual ?? 0).toLocaleString('vi-VN')} ₫.` : 'chưa có dữ liệu',
          data,
          sources: [{ report: 'KPI', period: pk, branchId: scope ?? null, href: '/admin/kpi' }],
        };
      }
      case 'menu_engineering': {
        const data = await this.business.menuEngineering(user, { from: rangeFrom, to: rangeTo, branchId: scope, persist: false });
        const hasData = (data.items?.length ?? 0) > 0;
        return {
          tool,
          hasData,
          summary: hasData
            ? `Menu Engineering: ${data.counts?.STAR ?? 0} ngôi sao, ${data.counts?.DOG ?? 0} nên bỏ (${period}).`
            : 'chưa có dữ liệu',
          data: { counts: data.counts, items: data.items?.slice(0, 5) },
          sources: [{ report: 'Menu Engineering', period, branchId: scope ?? null, href: '/admin/menu-engineering' }],
        };
      }
      default:
        return { tool, hasData: false, summary: 'chưa có dữ liệu', data: null, sources: [] };
    }
  }
}