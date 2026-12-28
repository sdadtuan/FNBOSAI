export function vnToday() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function monthStart(day: string) {
  return `${day.slice(0, 7)}-01`;
}

/** Compact VND for tiles: 12,5tr / 850k. */
export function compactVnd(n: number) {
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) return `${(n / 1_000_000_000).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} tỷ`;
  if (abs >= 1_000_000) return `${(n / 1_000_000).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}tr`;
  if (abs >= 1_000) return `${Math.round(n / 1_000).toLocaleString('vi-VN')}k`;
  return n.toLocaleString('vi-VN');
}

export function pctText(n: number | null | undefined, digits = 1) {
  return n == null ? '—' : `${n.toLocaleString('vi-VN', { maximumFractionDigits: digits })}%`;
}
