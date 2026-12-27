/** Adapted from RNOSAI payroll-engine.ts: late grace, overnight hours, hourlyRateVnd, late penalty cap. */

import { hhmmToMinutes } from './attendance-time';

export const DEFAULT_LATE_PENALTY_MAX_VND = 200_000;
export const DEFAULT_STANDARD_HOURS_PER_DAY = 8;

export function pythonWeekday(year: number, month: number, day: number): number {
  return (new Date(year, month - 1, day).getDay() + 6) % 7;
}

export function monthLastDay(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

export function expectedStandardHoursInMonth(year: number, month: number, standardHoursPerDay = DEFAULT_STANDARD_HOURS_PER_DAY): number {
  const last = monthLastDay(year, month);
  let total = 0;
  for (let d = 1; d <= last; d++) {
    const wd = pythonWeekday(year, month, d);
    if (wd <= 4) total += standardHoursPerDay;
  }
  return Math.max(total, 0.5);
}

export function hourlyRateVnd(baseSalaryVnd: number, year: number, month: number, standardHoursPerDay = DEFAULT_STANDARD_HOURS_PER_DAY): number {
  const denom = expectedStandardHoursInMonth(year, month, standardHoursPerDay);
  if (baseSalaryVnd <= 0 || denom <= 0) return 0;
  return baseSalaryVnd / denom;
}

export function analyzeShiftAttendance(opts: {
  checkIn: string;
  checkOut: string;
  shiftStart: string;
  shiftEnd: string;
  breakMinutes: number;
  lateGraceMinutes: number;
  latePenaltyPerMin: number;
  latePenaltyMax?: number;
}) {
  const ci = hhmmToMinutes(opts.checkIn);
  let co = hhmmToMinutes(opts.checkOut);
  const ss = hhmmToMinutes(opts.shiftStart);
  let se = hhmmToMinutes(opts.shiftEnd);
  const overnight = ss != null && se != null && se <= ss;
  if (overnight) {
    if (se != null) se += 24 * 60;
    if (co != null && ss != null && co < ss) co += 24 * 60;
  }
  const grace = Math.max(0, opts.lateGraceMinutes);
  let workedMinutes = 0;
  let lateMinutes = 0;
  let earlyMinutes = 0;
  if (ci != null && co != null && co > ci) {
    const brk = Math.max(0, Math.min(opts.breakMinutes, co - ci));
    workedMinutes = Math.max(0, co - ci - brk);
  }
  if (ci != null && ss != null && ci > ss + grace) {
    lateMinutes = ci - ss - grace;
  }
  if (co != null && se != null && co < se) {
    earlyMinutes = se - co;
  }
  const expectedMinutes = ss != null && se != null && se > ss ? Math.max(0, se - ss - opts.breakMinutes) : 0;
  const overtimeMinutes = Math.max(0, workedMinutes - expectedMinutes);
  const rawPenalty = lateMinutes * Math.max(0, opts.latePenaltyPerMin);
  const cap = opts.latePenaltyMax == null ? Number.POSITIVE_INFINITY : Math.max(0, opts.latePenaltyMax);
  return {
    workedMinutes,
    workedHours: Math.round((workedMinutes / 60) * 100) / 100,
    overtimeHours: Math.round((overtimeMinutes / 60) * 100) / 100,
    lateMinutes,
    earlyMinutes,
    latePenalty: Math.min(rawPenalty, cap),
    hasFullPunch: ci != null && co != null,
  };
}

export function computeLinePay(opts: {
  payType: 'HOURLY' | 'SHIFT' | 'MONTHLY';
  hourlyRate: number;
  shiftRate: number;
  monthlyRate: number;
  workHours: number;
  shiftCount: number;
  overtimeHours: number;
  overtimeMultiplier: number;
  allowance: number;
  bonus: number;
  penalty: number;
  advance: number;
  year?: number;
  month?: number;
  standardHours?: number;
  standardHoursPerDay?: number;
}) {
  const year = opts.year ?? 2026;
  const month = opts.month ?? 1;
  const standardHours = opts.standardHours ?? expectedStandardHoursInMonth(year, month, opts.standardHoursPerDay);
  let basePay = 0;
  if (opts.payType === 'HOURLY') basePay = Math.round(opts.workHours * opts.hourlyRate);
  else if (opts.payType === 'SHIFT') basePay = Math.round(opts.shiftCount * opts.shiftRate);
  else {
    const ratio = standardHours > 0 ? Math.min(1, Math.max(0, opts.workHours) / standardHours) : 1;
    basePay = Math.round(opts.monthlyRate * ratio);
  }
  let hourly = opts.hourlyRate;
  if (opts.payType === 'MONTHLY') {
    hourly = opts.standardHours && opts.standardHours > 0
      ? opts.monthlyRate / opts.standardHours
      : hourlyRateVnd(opts.monthlyRate, year, month, opts.standardHoursPerDay);
  } else if (!hourly) {
    hourly = opts.shiftCount ? opts.shiftRate / DEFAULT_STANDARD_HOURS_PER_DAY : 0;
  }
  const overtimePay = Math.round(opts.overtimeHours * hourly * opts.overtimeMultiplier);
  const laborCost = basePay + overtimePay + opts.allowance + opts.bonus - opts.penalty;
  const netPay = laborCost - opts.advance;
  return { basePay, overtimePay, laborCost, netPay, hourlyRateVnd: hourly };
}
