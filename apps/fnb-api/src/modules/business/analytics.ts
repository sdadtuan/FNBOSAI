import { KpiMetric, KpiPeriodType, MenuQuadrant } from '@prisma/client';

export const CUMULATIVE_METRICS: KpiMetric[] = ['REVENUE', 'ORDERS', 'GROSS_PROFIT'];

export function daysInMonth(periodKey: string) {
  const [y, m] = periodKey.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function periodRange(periodType: KpiPeriodType, periodKey: string) {
  if (periodType === 'DAY') return { from: periodKey, to: periodKey };
  const last = daysInMonth(periodKey);
  return { from: `${periodKey}-01`, to: `${periodKey}-${String(last).padStart(2, '0')}` };
}

/**
 * Share of the KPI period already elapsed (0..1), measured in business days for MONTH
 * (today counts as elapsed) and in minutes since the business-day cutoff for DAY.
 */
export function elapsedFraction(
  periodType: KpiPeriodType,
  periodKey: string,
  asOfBusinessDate: string,
  minutesIntoBusinessDay: number,
) {
  const { from, to } = periodRange(periodType, periodKey);
  if (asOfBusinessDate < from) return 0;
  if (asOfBusinessDate > to) return 1;
  if (periodType === 'DAY') return Math.min(1, Math.max(0, minutesIntoBusinessDay / 1440));
  const day = Number(asOfBusinessDate.slice(8, 10));
  return day / daysInMonth(periodKey);
}

export type KpiProgress = {
  metric: KpiMetric;
  target: number | null;
  actual: number;
  pct: number | null;
  forecast: number | null;
  forecastPct: number | null;
  expectedPct: number;
  status: 'NO_TARGET' | 'ACHIEVED' | 'ON_TRACK' | 'BEHIND';
};

const round = (n: number, digits = 2) => {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
};

/** FN-1902: % achieved and end-of-period forecast at the current pace. */
export function kpiProgress(input: {
  metric: KpiMetric;
  target: number | null;
  actual: number;
  elapsed: number;
}): KpiProgress {
  const { metric, target, actual, elapsed } = input;
  const cumulative = CUMULATIVE_METRICS.includes(metric);
  let forecast: number | null;
  if (!cumulative) forecast = actual;
  else if (elapsed >= 1) forecast = actual;
  else if (elapsed <= 0) forecast = null;
  else forecast = round(actual / elapsed, 0);

  const pct = target ? round((actual / target) * 100) : null;
  const forecastPct = target && forecast !== null ? round((forecast / target) * 100) : null;
  const expectedPct = cumulative ? round(Math.min(1, elapsed) * 100) : 100;
  let status: KpiProgress['status'] = 'NO_TARGET';
  if (target) {
    if (pct !== null && pct >= 100) status = 'ACHIEVED';
    else if (forecastPct !== null && forecastPct >= 100) status = 'ON_TRACK';
    else status = elapsed > 0 ? 'BEHIND' : 'ON_TRACK';
  }
  return { metric, target, actual, pct, forecast, forecastPct, expectedPct, status };
}

export const QUADRANT_LABELS: Record<MenuQuadrant, string> = {
  STAR: 'Ngôi sao',
  PLOWHORSE: 'Bò sữa',
  PUZZLE: 'Dấu hỏi',
  DOG: 'Nên bỏ',
};

/** FN-1904: suggestions only — the owner decides. */
export const QUADRANT_SUGGESTIONS: Record<MenuQuadrant, string> = {
  STAR: 'Giữ chất lượng ổn định, đặt vị trí nổi bật trên menu và màn POS.',
  PLOWHORSE: 'Bán chạy nhưng lãi thấp: xem lại giá bán, định lượng BOM hoặc gợi ý topping để tăng biên lãi.',
  PUZZLE: 'Lãi cao nhưng bán ít: đẩy combo, gợi ý bán kèm, chạy marketing để tăng sản lượng.',
  DOG: 'Bán ít, lãi thấp: cân nhắc thay thế hoặc loại khỏi menu.',
};

export type MenuSales = {
  menuItemId: string;
  itemName: string;
  qty: number;
  revenue: number;
  cost: number;
  missingCost?: boolean;
};

export type MenuEngineeringRow = MenuSales & {
  unitMargin: number;
  totalMargin: number;
  quadrant: MenuQuadrant;
  quadrantLabel: string;
  suggestion: string;
};

/**
 * FN-1903: popularity threshold = mean quantity per item; profitability threshold =
 * quantity-weighted mean unit margin (Σ margin ÷ Σ qty) for the period.
 */
export function classifyMenu(items: MenuSales[]) {
  const sold = items.filter((i) => i.qty > 0);
  const totalQty = sold.reduce((s, i) => s + i.qty, 0);
  const totalMargin = sold.reduce((s, i) => s + (i.revenue - i.cost), 0);
  const avgQty = sold.length ? totalQty / sold.length : 0;
  const avgMargin = totalQty ? totalMargin / totalQty : 0;
  const rows: MenuEngineeringRow[] = sold.map((i) => {
    const unitMargin = (i.revenue - i.cost) / i.qty;
    const popular = i.qty >= avgQty;
    const profitable = unitMargin >= avgMargin;
    const quadrant: MenuQuadrant = popular
      ? profitable ? 'STAR' : 'PLOWHORSE'
      : profitable ? 'PUZZLE' : 'DOG';
    return {
      ...i,
      unitMargin: round(unitMargin),
      totalMargin: round(i.revenue - i.cost),
      quadrant,
      quadrantLabel: QUADRANT_LABELS[quadrant],
      suggestion: QUADRANT_SUGGESTIONS[quadrant],
    };
  });
  rows.sort((a, b) => b.totalMargin - a.totalMargin);
  return { avgQty: round(avgQty, 4), avgMargin: round(avgMargin), items: rows };
}
