const VN_TZ = 'Asia/Ho_Chi_Minh';

export function vnDateKey(d = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: VN_TZ }).format(d);
}

function addDays(ymd: string, delta: number): string {
  const [y, m, day] = ymd.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, day + delta));
  return t.toISOString().slice(0, 10);
}

function weekdayIndexVn(ymd: string): number {
  const [y, m, day] = ymd.split('-').map(Number);
  const label = new Intl.DateTimeFormat('en-US', { timeZone: VN_TZ, weekday: 'short' }).format(
    new Date(Date.UTC(y, m - 1, day, 12)),
  );
  const map: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return map[label] ?? 0;
}

/** Business-date range hints from Vietnamese user text (Asia/Ho_Chi_Minh). */
export function resolveRangeFromMessage(message: string): { from: string; to: string } {
  const today = vnDateKey();
  const m = message
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (/thang nay|trong thang/.test(m)) {
    return { from: `${today.slice(0, 7)}-01`, to: today };
  }
  if (/tuan nay|trong tuan/.test(m)) {
    const wd = weekdayIndexVn(today);
    const monday = addDays(today, -((wd + 6) % 7));
    return { from: monday, to: today };
  }
  return { from: today, to: today };
}