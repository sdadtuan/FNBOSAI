import { BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { businessDate } from './business-day';

type PeriodClient = Pick<PrismaService, 'branch' | 'accountingPeriod'>;

export async function accountingPeriodOf(
  prisma: PeriodClient,
  tenantId: string,
  branchId: string,
  date: Date | string,
) {
  const branch = await prisma.branch.findFirst({
    where: { id: branchId, tenantId },
  });
  const when = typeof date === 'string' ? new Date(date) : date;
  const timezone = branch?.timezone || 'Asia/Ho_Chi_Minh';
  const cutoff = branch?.businessDayCutoff || '00:00';
  return businessDate(when, timezone, cutoff).slice(0, 7);
}

export async function assertPeriodOpenForBranch(
  prisma: PeriodClient,
  tenantId: string,
  branchId: string,
  date: Date | string,
) {
  const period = await accountingPeriodOf(prisma, tenantId, branchId, date);
  const locked = await prisma.accountingPeriod.findFirst({
    where: { tenantId, period, status: 'CLOSED' },
  });
  if (locked) throw new BadRequestException('Kỳ kế toán đã khoá, không ghi lùi ngày');
  return period;
}

export async function isPeriodClosedForBranch(
  prisma: PeriodClient,
  tenantId: string,
  branchId: string,
  date: Date | string,
) {
  const period = await accountingPeriodOf(prisma, tenantId, branchId, date);
  const locked = await prisma.accountingPeriod.findFirst({
    where: { tenantId, period, status: 'CLOSED' },
  });
  return Boolean(locked);
}
