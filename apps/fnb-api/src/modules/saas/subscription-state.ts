import { BillingCycle, SubscriptionStatus } from '@prisma/client';

export type SubscriptionState = 'UNMANAGED' | 'TRIAL' | 'ACTIVE' | 'GRACE' | 'READ_ONLY';

const DAY_MS = 86_400_000;

export function graceEndsAt(endAt: Date, graceDays: number) {
  return new Date(endAt.getTime() + graceDays * DAY_MS);
}

export function subscriptionState(
  sub: { status: SubscriptionStatus; endAt: Date; graceDays: number } | null | undefined,
  now = new Date(),
): SubscriptionState {
  if (!sub) return 'UNMANAGED';
  // A cancelled contract is never in service, even before its paid period would have ended.
  if (sub.status === 'CANCELLED') return 'READ_ONLY';
  if (now <= sub.endAt) return sub.status === 'TRIAL' ? 'TRIAL' : 'ACTIVE';
  if (now <= graceEndsAt(sub.endAt, sub.graceDays)) return 'GRACE';
  return 'READ_ONLY';
}

/** Annualized contract value; yearly plans count their yearly price, monthly ×12. */
export function annualValue(sub: { billingCycle: BillingCycle; price: number }) {
  return sub.billingCycle === 'YEARLY' ? sub.price : sub.price * 12;
}

export function round2(n: number) {
  return Math.round(n * 100) / 100;
}

export function addCycle(from: Date, cycle: BillingCycle, count = 1) {
  const d = new Date(from);
  if (cycle === 'YEARLY') d.setUTCFullYear(d.getUTCFullYear() + count);
  else d.setUTCMonth(d.getUTCMonth() + count);
  return d;
}
