/** Adapted from RNOSAI payroll-engine.ts: late grace, worked hours, hourly math. */

import { hhmmToMinutes } from './attendance-time';

export function analyzeShiftAttendance(opts: {
  checkIn: string;
  checkOut: string;
  shiftStart: string;
  shiftEnd: string;
  breakMinutes: number;
  lateGraceMinutes: number;
  latePenaltyPerMin: number;
}) {
  const ci = hhmmToMinutes(opts.checkIn);
  const co = hhmmToMinutes(opts.checkOut);
  const ss = hhmmToMinutes(opts.shiftStart);
  const se = hhmmToMinutes(opts.shiftEnd);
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
  return {
    workedMinutes,
    workedHours: Math.round((workedMinutes / 60) * 100) / 100,
    overtimeHours: Math.round((overtimeMinutes / 60) * 100) / 100,
    lateMinutes,
    earlyMinutes,
    latePenalty: lateMinutes * Math.max(0, opts.latePenaltyPerMin),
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
}) {
  let basePay = 0;
  if (opts.payType === 'HOURLY') basePay = Math.round(opts.workHours * opts.hourlyRate);
  else if (opts.payType === 'SHIFT') basePay = Math.round(opts.shiftCount * opts.shiftRate);
  else basePay = Math.round(opts.monthlyRate);
  const hourly = opts.hourlyRate || (opts.shiftCount ? opts.shiftRate / 4 : 0);
  const overtimePay = Math.round(opts.overtimeHours * hourly * opts.overtimeMultiplier);
  const laborCost = basePay + overtimePay + opts.allowance + opts.bonus - opts.penalty;
  const netPay = laborCost - opts.advance;
  return { basePay, overtimePay, laborCost, netPay };
}
