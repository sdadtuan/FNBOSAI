import { classifyMenu, elapsedFraction, kpiProgress } from '../src/modules/business/analytics';
import {
  allocate,
  EngineContext,
  EngineLine,
  EnginePromotion,
  evaluatePromotions,
} from '../src/modules/pos/promotions/promotion-engine';
import { annualValue, subscriptionState } from '../src/modules/saas/subscription-state';
import { featureForPath } from '../src/modules/saas/features';
import { validateMenuCsv } from '../src/modules/pos/menu/menu-io';

const DAY = 86_400_000;

function promo(p: Partial<EnginePromotion> & Pick<EnginePromotion, 'code' | 'type' | 'value'>): EnginePromotion {
  return {
    id: p.code,
    name: p.code,
    priority: 0,
    exclusive: false,
    requiresVoucher: false,
    minSubtotal: 0,
    maxDiscount: null,
    buyQty: null,
    getQty: null,
    branchIds: null,
    orderTypes: null,
    daysOfWeek: null,
    startTime: null,
    endTime: null,
    startAt: new Date(Date.now() - DAY),
    endAt: new Date(Date.now() + DAY),
    rules: [],
    ...p,
  };
}

const lines: EngineLine[] = [
  { id: 'L1', menuItemId: 'TEA', variantId: 'M', categoryId: 'C1', qty: 2, unitPrice: 44000, optionDelta: 8000, lineTotal: 88000, comboId: null },
  { id: 'L2', menuItemId: 'CF', variantId: 'M', categoryId: 'C2', qty: 1, unitPrice: 30000, optionDelta: 0, lineTotal: 30000, comboId: null },
];
const ctx: EngineContext = {
  branchId: 'B1',
  orderType: 'TAKEAWAY',
  now: new Date(),
  timeZone: 'Asia/Ho_Chi_Minh',
  voucher: null,
  manualDiscount: 0,
};

describe('Step 7 pure logic', () => {
  it('KPI % achieved and month-end forecast at current pace', () => {
    const elapsed = elapsedFraction('MONTH', '2026-12', '2026-12-10', 0);
    expect(elapsed).toBeCloseTo(10 / 31);
    const p = kpiProgress({ metric: 'REVENUE', target: 310_000_000, actual: 50_000_000, elapsed });
    expect(p.pct).toBeCloseTo(16.13, 2);
    expect(p.forecast).toBe(155_000_000);
    expect(p.forecastPct).toBe(50);
    expect(p.status).toBe('BEHIND');
    const done = kpiProgress({ metric: 'REVENUE', target: 100, actual: 120, elapsed: 1 });
    expect(done).toMatchObject({ pct: 120, forecast: 120, status: 'ACHIEVED' });
    expect(kpiProgress({ metric: 'AOV', target: 50000, actual: 45000, elapsed: 0.5 }).forecast).toBe(45000);
    expect(elapsedFraction('DAY', '2026-12-10', '2026-12-10', 720)).toBe(0.5);
  });

  it('Menu Engineering puts items in the 4 quadrants by mean qty and weighted mean margin', () => {
    const res = classifyMenu([
      { menuItemId: 'A', itemName: 'A', qty: 10, revenue: 500000, cost: 100000 },
      { menuItemId: 'B', itemName: 'B', qty: 10, revenue: 300000, cost: 250000 },
      { menuItemId: 'C', itemName: 'C', qty: 2, revenue: 100000, cost: 20000 },
      { menuItemId: 'D', itemName: 'D', qty: 2, revenue: 60000, cost: 50000 },
    ]);
    expect(res.avgQty).toBe(6);
    expect(res.avgMargin).toBe(22500);
    const q = Object.fromEntries(res.items.map((i) => [i.menuItemId, i.quadrant]));
    expect(q).toEqual({ A: 'STAR', B: 'PLOWHORSE', C: 'PUZZLE', D: 'DOG' });
    expect(res.items.find((i) => i.menuItemId === 'D')!.suggestion).toContain('loại khỏi menu');
  });

  it('allocate splits exactly, proportionally and never beyond what a line can absorb', () => {
    const out = allocate(1000, { a: 3000, b: 3000, c: 3000 });
    expect(Object.values(out).reduce((s, v) => s + v, 0)).toBe(1000);
    expect(allocate(5000, { a: 1000, b: 2000 })).toEqual({ a: 1000, b: 2000 });
    expect(allocate(5, { a: 30, b: 10 })).toEqual({ a: 4, b: 1 });
  });

  it('exclusive promotion applies alone; stackable ones combine in priority order (BR-03)', () => {
    const fixed = promo({ code: 'FIXED', type: 'FIXED_PRICE', value: 25000, priority: 5, rules: [{ menuItemId: 'TEA', variantId: null, categoryId: null }] });
    const amount = promo({ code: 'AMT', type: 'AMOUNT', value: 5000, priority: 1 });
    const stacked = evaluatePromotions(lines, [fixed, amount], ctx);
    // FIXED_PRICE ignores toppings: (44000 − 8000 − 25000) × 2 = 22000, then 5000 more.
    expect(stacked.applied.map((a) => [a.code, a.amount])).toEqual([['FIXED', 22000], ['AMT', 5000]]);
    expect(stacked.total).toBe(27000);

    const excl = promo({ code: 'EXCL', type: 'PERCENT', value: 10, priority: 10, exclusive: true });
    const only = evaluatePromotions(lines, [fixed, amount, excl], ctx);
    expect(only.applied.map((a) => a.code)).toEqual(['EXCL']);
    expect(only.total).toBe(11800);
    expect(only.skipped.map((s) => s.code).sort()).toEqual(['AMT', 'FIXED']);

    const lowExcl = promo({ code: 'LOWEX', type: 'PERCENT', value: 50, priority: 0, exclusive: true });
    const res = evaluatePromotions(lines, [fixed, lowExcl], ctx);
    expect(res.applied.map((a) => a.code)).toEqual(['FIXED']);

    const manual = evaluatePromotions(lines, [excl], { ...ctx, manualDiscount: 1000 });
    expect(manual.applied).toHaveLength(0);
    expect(manual.skipped[0].reason).toContain('giảm giá tay');
  });

  it('voucher, time window, branch, buy X get Y and combo lines', () => {
    const vc = promo({ code: 'VC', type: 'AMOUNT', value: 10000, requiresVoucher: true });
    expect(evaluatePromotions(lines, [vc], ctx).total).toBe(0);
    expect(evaluatePromotions(lines, [vc], { ...ctx, voucher: { id: 'V1', promotionId: 'VC' } }).applied[0].voucherId).toBe('V1');
    const other = promo({ code: 'BR2', type: 'AMOUNT', value: 10000, branchIds: ['B2'] });
    expect(evaluatePromotions(lines, [other], ctx).total).toBe(0);
    const b2g1 = promo({ code: 'B2G1', type: 'BUY_X_GET_Y', value: 0, buyQty: 2, getQty: 1 });
    // 3 units (36000, 36000, 30000 excl. toppings) → cheapest one free.
    expect(evaluatePromotions(lines, [b2g1], ctx).total).toBe(30000);
    const comboLines = lines.map((l) => ({ ...l, comboId: 'CB' }));
    expect(evaluatePromotions(comboLines, [promo({ code: 'P', type: 'PERCENT', value: 10 })], ctx).total).toBe(0);
  });

  it('subscription state, annualized value and route features', () => {
    const now = new Date('2026-12-28T00:00:00Z');
    const base = { status: 'ACTIVE' as const, graceDays: 7 };
    expect(subscriptionState(null, now)).toBe('UNMANAGED');
    expect(subscriptionState({ ...base, endAt: new Date('2027-01-01') }, now)).toBe('ACTIVE');
    expect(subscriptionState({ ...base, endAt: new Date('2026-12-25') }, now)).toBe('GRACE');
    expect(subscriptionState({ ...base, endAt: new Date('2026-12-01') }, now)).toBe('READ_ONLY');
    expect(subscriptionState({ ...base, status: 'CANCELLED', endAt: new Date('2027-06-01') }, now)).toBe('READ_ONLY');
    expect(annualValue({ billingCycle: 'MONTHLY', price: 699000 })).toBe(8388000);
    expect(annualValue({ billingCycle: 'YEARLY', price: 6990000 })).toBe(6990000);
    expect(featureForPath('/api/hrm/profiles')).toBe('HRM');
    expect(featureForPath('/api/pos/orders/abc/voucher')).toBe('PROMOTIONS');
    expect(featureForPath('/api/pos/orders/abc/pay')).toBeNull();
    expect(featureForPath('/api/business/kpi')).toBe('BUSINESS');
    expect(featureForPath('/api/business/dashboard')).toBeNull();
    expect(featureForPath('/api/reports/inventory')).toBe('INVENTORY');
    expect(featureForPath('/api/reports/cash')).toBe('FINANCE');
    expect(featureForPath('/api/reports/revenue')).toBeNull();
    expect(featureForPath('/api/reports/export', { type: 'inventory' })).toBe('INVENTORY');
    expect(featureForPath('/api/reports/export', { type: 'cash' })).toBe('FINANCE');
    expect(featureForPath('/api/reports/export', { type: 'revenue' })).toBeNull();
    expect(featureForPath('/api/pos/branches/b1/stock-warnings')).toBe('INVENTORY');
  });

  it('menu CSV validation reports row errors and blocks partial imports', () => {
    const csv = [
      'category,sku,name,size,price,isDefault,optionGroups,isActive',
      'Cà phê,CF-A,Cà phê A,M,30000,1,Mức đường,1',
      'Cà phê,CF-A,Cà phê A,L,abc,0,,1',
      'Cà phê,CF-A,Cà phê A,L,35000,0,Không có,1',
      ',bad sku!,X,M,1000,0,,1',
    ].join('\n');
    const { errors } = validateMenuCsv(csv, new Set(['Mức đường']));
    expect(errors.map((e) => `${e.row}:${e.field}`)).toEqual(
      expect.arrayContaining(['3:price', '4:optionGroups', '4:size', '5:category', '5:sku']),
    );
  });
});
