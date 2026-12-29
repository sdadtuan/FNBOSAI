export type KitchenLineStatus = 'NEW' | 'HELD' | 'SENT' | 'IN_PROGRESS' | 'DONE' | 'SERVED' | 'VOIDED';

const VOID_WASTE: Record<KitchenLineStatus, number> = {
  NEW: 0,
  HELD: 0,
  SENT: 0,
  IN_PROGRESS: 0.5,
  DONE: 1,
  SERVED: 1,
  VOIDED: 0,
};

export function wasteRatioForStatus(status: KitchenLineStatus): number {
  return VOID_WASTE[status] ?? 0;
}

/** BY_HEAD / equal split — remainder VNĐ goes to last parts (server rule). */
export function splitAmountsEqual(total: number, parts: number): number[] {
  if (parts < 2 || total < 0) return [];
  const base = Math.floor(total / parts);
  let remainder = total - base * parts;
  const out: number[] = [];
  for (let i = 0; i < parts; i++) {
    const bump = remainder > 0 ? 1 : 0;
    if (bump) remainder -= 1;
    out.push(base + bump);
  }
  return out;
}

export function sumMatchesTotal(parts: number[], total: number): boolean {
  return parts.reduce((s, n) => s + n, 0) === total;
}

export function friendlyApiError(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err) {
    const code = (err as { code?: string }).code;
    if (code === 'SUBSCRIPTION_READ_ONLY') return 'Thuê bao chỉ xem — không thể thao tác bán hàng.';
    if (code === 'FEATURE_DISABLED') return 'Gói thuê bao chưa bật tính năng bàn & KDS.';
  }
  if (err instanceof Error) return err.message;
  return 'Có lỗi xảy ra, vui lòng thử lại.';
}

export const VOID_REASONS = ['Khách đổi ý', 'Nhầm món', 'Hết nguyên liệu', 'Lỗi chế biến', 'Khác'];