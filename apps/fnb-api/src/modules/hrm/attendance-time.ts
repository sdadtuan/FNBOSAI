/** Adapted from RNOSAI hr-attendance.util.ts: timezone date/time labels. */

const HR_ATTENDANCE_TZ = 'Asia/Ho_Chi_Minh';

export function workDateInTz(isoOrDate: string | Date, tz = HR_ATTENDANCE_TZ): string {
  const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const y = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${day}`;
}

export function timeLabelInTz(isoOrDate: string | Date, tz = HR_ATTENDANCE_TZ): string {
  const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
}

export function addCalendarDays(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m ?? 1) - 1, (d ?? 1) + days));
  return dt.toISOString().slice(0, 10);
}

export function zonedLocalToUtc(ymd: string, hhmm: string, tz = HR_ATTENDANCE_TZ): Date {
  const guess = new Date(`${ymd}T${hhmm}:00.000Z`);
  const asTz = new Date(guess.toLocaleString('en-US', { timeZone: tz }));
  const asUtc = new Date(guess.toLocaleString('en-US', { timeZone: 'UTC' }));
  return new Date(guess.getTime() - (asTz.getTime() - asUtc.getTime()));
}

export function monthBoundsInTz(period: string, tz = HR_ATTENDANCE_TZ): { from: Date; to: Date; nextDay: Date } {
  const from = zonedLocalToUtc(`${period}-01`, '00:00', tz);
  const [y, m] = period.split('-').map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  const to = zonedLocalToUtc(`${next}-01`, '00:00', tz);
  const nextDay = zonedLocalToUtc(addCalendarDays(`${next}-01`, 1), '00:00', tz);
  return { from, to, nextDay };
}

export function hhmmToMinutes(s: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec((s || '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mm = Number(m[2]);
  if (h > 23 || mm > 59) return null;
  return h * 60 + mm;
}
