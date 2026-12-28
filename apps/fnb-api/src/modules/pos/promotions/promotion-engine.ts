import { PromotionType } from '@prisma/client';
import { zonedParts } from '../../../common/business-day';

export type EngineLine = {
  id: string;
  menuItemId: string;
  variantId: string | null;
  categoryId: string | null;
  qty: number;
  unitPrice: number;
  /** Sum of option/topping deltas per unit; promotions never discount toppings. */
  optionDelta: number;
  lineTotal: number;
  comboId: string | null;
};

export type EngineRule = { menuItemId: string | null; variantId: string | null; categoryId: string | null };

export type EnginePromotion = {
  id: string;
  code: string;
  name: string;
  type: PromotionType;
  value: number;
  priority: number;
  exclusive: boolean;
  requiresVoucher: boolean;
  minSubtotal: number;
  maxDiscount: number | null;
  buyQty: number | null;
  getQty: number | null;
  branchIds: string[] | null;
  orderTypes: string[] | null;
  daysOfWeek: number[] | null;
  startTime: string | null;
  endTime: string | null;
  startAt: Date;
  endAt: Date;
  rules: EngineRule[];
};

export type EngineContext = {
  branchId: string;
  orderType: string;
  now: Date;
  timeZone: string;
  voucher: { id: string; promotionId: string } | null;
  manualDiscount: number;
};

export type AppliedPromotion = {
  promotionId: string;
  voucherId: string | null;
  code: string;
  name: string;
  exclusive: boolean;
  amount: number;
  allocation: Record<string, number>;
};

export type EngineResult = {
  applied: AppliedPromotion[];
  lineDiscounts: Record<string, number>;
  total: number;
  skipped: { code: string; reason: string }[];
};

function toMinutes(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + (m || 0);
}

function inTimeWindow(minutes: number, start: string | null, end: string | null) {
  if (!start || !end) return true;
  const s = toMinutes(start);
  const e = toMinutes(end);
  return s <= e ? minutes >= s && minutes < e : minutes >= s || minutes < e;
}

function weekday(date: Date, timeZone: string) {
  const day = zonedParts(date, timeZone).date;
  return new Date(`${day}T00:00:00Z`).getUTCDay();
}

export function ineligibleReason(p: EnginePromotion, lines: EngineLine[], ctx: EngineContext): string | null {
  if (ctx.now < p.startAt || ctx.now > p.endAt) return 'Ngoài thời gian chạy CTKM';
  if (p.branchIds?.length && !p.branchIds.includes(ctx.branchId)) return 'Không áp dụng cho chi nhánh này';
  if (p.orderTypes?.length && !p.orderTypes.includes(ctx.orderType)) return 'Không áp dụng cho kênh bán này';
  if (p.daysOfWeek?.length && !p.daysOfWeek.includes(weekday(ctx.now, ctx.timeZone))) return 'Không áp dụng hôm nay';
  const parts = zonedParts(ctx.now, ctx.timeZone);
  if (!inTimeWindow(parts.hour * 60 + parts.minute, p.startTime, p.endTime)) return 'Ngoài khung giờ áp dụng';
  if (p.requiresVoucher && ctx.voucher?.promotionId !== p.id) return 'Cần mã voucher';
  const subtotal = lines.reduce((s, l) => s + l.lineTotal, 0);
  if (subtotal < p.minSubtotal) return `Bill tối thiểu ${p.minSubtotal}`;
  return null;
}

export function scopedLines(p: EnginePromotion, lines: EngineLine[]) {
  const eligible = lines.filter((l) => !l.comboId);
  if (!p.rules.length) return eligible;
  return eligible.filter((l) =>
    p.rules.some(
      (r) =>
        (r.menuItemId ? r.menuItemId === l.menuItemId : true) &&
        (r.variantId ? r.variantId === l.variantId : true) &&
        (r.categoryId ? r.categoryId === l.categoryId : true) &&
        (r.menuItemId || r.variantId || r.categoryId),
    ),
  );
}

/** Largest-remainder split of `amount` proportional to `weights`, never exceeding each weight. */
export function allocate(amount: number, weights: Record<string, number>) {
  const total = Object.values(weights).reduce((s, w) => s + w, 0);
  const out: Record<string, number> = {};
  if (amount <= 0 || total <= 0) return out;
  const capped = Math.min(amount, total);
  const raw = Object.entries(weights).map(([id, w]) => {
    const exact = (capped * w) / total;
    return { id, w, base: Math.floor(exact), frac: exact - Math.floor(exact) };
  });
  let rest = capped - raw.reduce((s, r) => s + r.base, 0);
  raw.sort((a, b) => b.frac - a.frac || b.w - a.w || a.id.localeCompare(b.id));
  for (const r of raw) {
    const extra = rest > 0 && r.base < r.w ? 1 : 0;
    rest -= extra;
    if (r.base + extra > 0) out[r.id] = r.base + extra;
  }
  return out;
}

/** Discount per line for one promotion, given what is still discountable on each line. */
export function computeAllocation(p: EnginePromotion, lines: EngineLine[], remaining: Record<string, number>) {
  const scope = scopedLines(p, lines).filter((l) => (remaining[l.id] ?? 0) > 0);
  const weights = Object.fromEntries(scope.map((l) => [l.id, remaining[l.id]]));
  let allocation: Record<string, number> = {};
  if (p.type === 'PERCENT') {
    const base = Object.values(weights).reduce((s, w) => s + w, 0);
    let amount = Math.round((base * p.value) / 100);
    if (p.maxDiscount !== null) amount = Math.min(amount, p.maxDiscount);
    allocation = allocate(amount, weights);
  } else if (p.type === 'AMOUNT') {
    allocation = allocate(Math.round(p.value), weights);
  } else if (p.type === 'FIXED_PRICE') {
    for (const l of scope) {
      const perUnit = Math.max(0, l.unitPrice - l.optionDelta - p.value);
      const amount = Math.min(perUnit * l.qty, remaining[l.id]);
      if (amount > 0) allocation[l.id] = amount;
    }
  } else if (p.type === 'BUY_X_GET_Y') {
    const buy = p.buyQty ?? 0;
    const get = p.getQty ?? 0;
    if (buy > 0 && get > 0) {
      const units = scope.flatMap((l) =>
        Array.from({ length: l.qty }, () => ({ lineId: l.id, price: l.unitPrice - l.optionDelta })),
      );
      const free = Math.floor(units.length / (buy + get)) * get;
      units.sort((a, b) => a.price - b.price || a.lineId.localeCompare(b.lineId));
      for (const u of units.slice(0, free)) allocation[u.lineId] = (allocation[u.lineId] ?? 0) + u.price;
      for (const id of Object.keys(allocation)) allocation[id] = Math.min(allocation[id], remaining[id]);
    }
  }
  if (p.maxDiscount !== null && p.type !== 'PERCENT') {
    const sum = Object.values(allocation).reduce((s, v) => s + v, 0);
    if (sum > p.maxDiscount) allocation = allocate(p.maxDiscount, allocation);
  }
  return allocation;
}

const sumOf = (a: Record<string, number>) => Object.values(a).reduce((s, v) => s + v, 0);

/**
 * BR-03 / FN-0602: candidates are ranked by priority (then larger discount). An exclusive
 * promotion at the top applies alone; otherwise all non-exclusive ones stack in order and
 * exclusive ones are skipped. Exclusive promotions never combine with a manual discount.
 */
export function evaluatePromotions(
  lines: EngineLine[],
  promotions: EnginePromotion[],
  ctx: EngineContext,
): EngineResult {
  const skipped: EngineResult['skipped'] = [];
  const full = Object.fromEntries(lines.map((l) => [l.id, l.lineTotal]));
  const candidates: { p: EnginePromotion; amount: number }[] = [];
  for (const p of promotions) {
    const reason = ineligibleReason(p, lines, ctx);
    if (reason) {
      if (p.requiresVoucher && ctx.voucher?.promotionId === p.id) skipped.push({ code: p.code, reason });
      continue;
    }
    const amount = sumOf(computeAllocation(p, lines, full));
    if (amount <= 0) {
      skipped.push({ code: p.code, reason: 'Không có món phù hợp' });
      continue;
    }
    if (p.exclusive && ctx.manualDiscount > 0) {
      skipped.push({ code: p.code, reason: 'CTKM loại trừ không cộng dồn với giảm giá tay' });
      continue;
    }
    candidates.push({ p, amount });
  }
  candidates.sort(
    (a, b) => b.p.priority - a.p.priority || b.amount - a.amount || a.p.code.localeCompare(b.p.code),
  );

  let selected: EnginePromotion[] = [];
  if (candidates.length) {
    if (candidates[0].p.exclusive) {
      selected = [candidates[0].p];
      for (const c of candidates.slice(1)) {
        skipped.push({ code: c.p.code, reason: `Không cộng dồn với CTKM loại trừ ${candidates[0].p.code}` });
      }
    } else {
      for (const c of candidates) {
        if (c.p.exclusive) skipped.push({ code: c.p.code, reason: 'CTKM loại trừ không cộng dồn với CTKM khác' });
        else selected.push(c.p);
      }
    }
  }

  const subtotal = lines.reduce((s, l) => s + l.lineTotal, 0);
  let budget = Math.max(0, subtotal - ctx.manualDiscount);
  const remaining = { ...full };
  const applied: AppliedPromotion[] = [];
  for (const p of selected) {
    let allocation = computeAllocation(p, lines, remaining);
    let amount = sumOf(allocation);
    if (amount > budget) {
      allocation = allocate(budget, allocation);
      amount = sumOf(allocation);
    }
    if (amount <= 0) continue;
    for (const [id, v] of Object.entries(allocation)) remaining[id] -= v;
    budget -= amount;
    applied.push({
      promotionId: p.id,
      voucherId: ctx.voucher?.promotionId === p.id ? ctx.voucher.id : null,
      code: p.code,
      name: p.name,
      exclusive: p.exclusive,
      amount,
      allocation,
    });
  }
  const lineDiscounts: Record<string, number> = {};
  for (const a of applied) {
    for (const [id, v] of Object.entries(a.allocation)) lineDiscounts[id] = (lineDiscounts[id] ?? 0) + v;
  }
  return { applied, lineDiscounts, total: sumOf(lineDiscounts), skipped };
}
