import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../core/audit/audit.service';
import { AuthService } from '../core/auth/auth.service';
import { EntitlementsService } from '../saas/entitlements.service';
import { AuthUser, SALARY_VIEW_ROLES } from '../../common/types';
import { assertBranchAccess, scopedBranchIds } from '../../common/branch-scope';
import { toNumber } from '../../common/money';
import { assertPeriodOpenForBranch } from '../../common/accounting-period';
import { addCalendarDays, hhmmToMinutes, monthBoundsInTz, timeLabelInTz, workDateInTz, zonedLocalToUtc } from './attendance-time';
import { analyzeShiftAttendance, computeLinePay, expectedStandardHoursInMonth } from './payroll-engine';

function shiftsOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string) {
  const as = hhmmToMinutes(aStart);
  const ae = hhmmToMinutes(aEnd);
  const bs = hhmmToMinutes(bStart);
  const be = hhmmToMinutes(bEnd);
  if (as == null || ae == null || bs == null || be == null) return false;
  return as < be && bs < ae;
}

function atBranchLocal(workDate: string, hhmm: string) {
  return new Date(`${workDate}T${hhmm}:00+07:00`);
}

function lastDayOfPeriod(period: string) {
  const [y, m] = period.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${period}-${String(last).padStart(2, '0')}`;
}

function nextPeriodOf(period: string) {
  const [y, m] = period.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

type Punch = { employeeId: string; direction: string; punchedAt: Date; lateMinutes: number; earlyMinutes: number };

function pairAttendanceDays(logs: Punch[], tz: string) {
  const sorted = [...logs].sort((a, b) => a.punchedAt.getTime() - b.punchedAt.getTime());
  const pairs: Array<{ workDate: string; inn: Punch; out: Punch }> = [];
  let open: Punch | null = null;
  for (const log of sorted) {
    if (log.direction === 'IN') {
      open = log;
      continue;
    }
    if (log.direction === 'OUT' && open) {
      pairs.push({ workDate: workDateInTz(open.punchedAt, tz), inn: open, out: log });
      open = null;
    }
  }
  return pairs;
}

@Injectable()
export class HrmService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    private readonly entitlements: EntitlementsService,
  ) {}

  private assertSalaryView(user: AuthUser) {
    if (!SALARY_VIEW_ROLES.includes(user.roleCode)) {
      throw new ForbiddenException('Không được xem mức lương');
    }
  }

  private async assertEmployeeVisible(user: AuthUser, branchIds: string[]) {
    const ids = scopedBranchIds(user);
    if (!ids) return;
    if (!branchIds.some((id) => ids.includes(id))) {
      throw new ForbiddenException('Bạn không được thao tác trên chi nhánh này');
    }
  }

  private async assertTenantBranch(user: AuthUser, branchId: string) {
    const branch = await this.prisma.branch.findFirst({ where: { id: branchId, tenantId: user.tenantId } });
    if (!branch) throw new NotFoundException('Không tìm thấy chi nhánh');
    assertBranchAccess(user, branchId);
    return branch;
  }

  private hideSalary<T extends Record<string, unknown>>(user: AuthUser, row: T) {
    if (SALARY_VIEW_ROLES.includes(user.roleCode)) return row;
    const clone = { ...row };
    delete clone.hourlyRate;
    delete clone.shiftRate;
    delete clone.monthlyRate;
    delete clone.allowance;
    delete clone.bankAccount;
    return clone;
  }

  async upsertProfile(
    user: AuthUser,
    dto: {
      employeeId: string;
      contractType: 'FULL_TIME' | 'PART_TIME';
      payType: 'HOURLY' | 'SHIFT' | 'MONTHLY';
      hourlyRate?: number;
      shiftRate?: number;
      monthlyRate?: number;
      allowance?: number;
      bankAccount?: string;
      hiredAt?: string;
    },
  ) {
    this.assertSalaryView(user);
    const emp = await this.prisma.employee.findFirst({
      where: { id: dto.employeeId, tenantId: user.tenantId },
      include: { employeeBranches: true },
    });
    if (!emp) throw new NotFoundException('Không tìm thấy nhân viên');
    await this.assertEmployeeVisible(user, emp.employeeBranches.map((b) => b.branchId));
    const existing = await this.prisma.employeeProfile.findUnique({ where: { employeeId: dto.employeeId } });
    const data = {
      contractType: dto.contractType,
      payType: dto.payType,
      hourlyRate: dto.hourlyRate ?? 0,
      shiftRate: dto.shiftRate ?? 0,
      monthlyRate: dto.monthlyRate ?? 0,
      allowance: dto.allowance ?? 0,
      bankAccount: dto.bankAccount,
      hiredAt: dto.hiredAt ? new Date(dto.hiredAt) : null,
    };
    const saved = existing
      ? await this.prisma.employeeProfile.update({ where: { id: existing.id }, data })
      : await this.prisma.employeeProfile.create({
          data: {
            tenantId: user.tenantId,
            employeeId: dto.employeeId,
            qrToken: randomBytes(16).toString('hex'),
            ...data,
          },
        });
    await this.audit.append({
      tenantId: user.tenantId,
      actorId: user.sub,
      action: 'HRM_PROFILE_SAVE',
      entityType: 'EmployeeProfile',
      entityId: saved.id,
    });
    return saved;
  }

  async getProfile(user: AuthUser, employeeId: string) {
    this.assertSalaryView(user);
    const row = await this.prisma.employeeProfile.findFirst({
      where: { employeeId, tenantId: user.tenantId },
      include: { employee: { select: { id: true, fullName: true, roleCode: true } } },
    });
    if (!row) throw new NotFoundException('Chưa có hồ sơ lương');
    const links = await this.prisma.employeeBranch.findMany({ where: { employeeId, tenantId: user.tenantId } });
    await this.assertEmployeeVisible(user, links.map((b) => b.branchId));
    return row;
  }

  async listProfiles(user: AuthUser) {
    const ids = scopedBranchIds(user);
    const rows = await this.prisma.employeeProfile.findMany({
      where: {
        tenantId: user.tenantId,
        ...(ids ? { employee: { employeeBranches: { some: { branchId: { in: ids } } } } } : {}),
      },
      include: { employee: { select: { id: true, fullName: true, roleCode: true } } },
    });
    return rows.map((r) => {
      const hidden = this.hideSalary(user, r as unknown as Record<string, unknown>);
      if (!SALARY_VIEW_ROLES.includes(user.roleCode)) delete hidden.qrToken;
      return hidden;
    });
  }

  async issueQr(user: AuthUser, employeeId: string) {
    this.assertSalaryView(user);
    const profile = await this.prisma.employeeProfile.findFirst({
      where: { employeeId, tenantId: user.tenantId },
    });
    if (!profile) throw new NotFoundException('Chưa có hồ sơ lương');
    const links = await this.prisma.employeeBranch.findMany({ where: { employeeId, tenantId: user.tenantId } });
    await this.assertEmployeeVisible(user, links.map((b) => b.branchId));
    const qrToken = randomBytes(16).toString('hex');
    const saved = await this.prisma.employeeProfile.update({
      where: { id: profile.id },
      data: { qrToken },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      actorId: user.sub,
      action: 'HRM_QR_ISSUE',
      entityType: 'EmployeeProfile',
      entityId: saved.id,
    });
    return { employeeId, qrToken: saved.qrToken };
  }

  async createShiftTemplate(
    user: AuthUser,
    dto: { branchId: string; name: string; startTime: string; endTime: string; breakMinutes?: number; minStaff?: number },
  ) {
    await this.assertTenantBranch(user, dto.branchId);
    if (hhmmToMinutes(dto.startTime) == null || hhmmToMinutes(dto.endTime) == null) {
      throw new BadRequestException('Giờ ca không hợp lệ');
    }
    return this.prisma.shiftTemplate.create({
      data: {
        tenantId: user.tenantId,
        branchId: dto.branchId,
        name: dto.name,
        startTime: dto.startTime,
        endTime: dto.endTime,
        breakMinutes: dto.breakMinutes ?? 0,
        minStaff: dto.minStaff ?? 1,
      },
    });
  }

  async listShiftTemplates(user: AuthUser, branchId?: string) {
    if (branchId) await this.assertTenantBranch(user, branchId);
    const ids = scopedBranchIds(user);
    return this.prisma.shiftTemplate.findMany({
      where: { tenantId: user.tenantId, ...(branchId ? { branchId } : ids ? { branchId: { in: ids } } : {}) },
    });
  }

  async assignRoster(
    user: AuthUser,
    dto: { branchId: string; workDate: string; assignments: Array<{ employeeId: string; shiftTemplateId: string }> },
  ) {
    await this.assertTenantBranch(user, dto.branchId);
    const created = [];
    const warnings: string[] = [];
    for (const row of dto.assignments) {
      const emp = await this.prisma.employee.findFirst({
        where: { id: row.employeeId, tenantId: user.tenantId, employeeBranches: { some: { branchId: dto.branchId } } },
      });
      if (!emp) throw new BadRequestException('Nhân viên không thuộc chi nhánh');
      const template = await this.prisma.shiftTemplate.findFirst({
        where: { id: row.shiftTemplateId, tenantId: user.tenantId, branchId: dto.branchId },
      });
      if (!template) throw new BadRequestException('Mẫu ca không thuộc chi nhánh');
      const sameDay = await this.prisma.rosterAssignment.findMany({
        where: {
          tenantId: user.tenantId,
          employeeId: row.employeeId,
          workDate: new Date(dto.workDate),
          shiftTemplateId: { not: row.shiftTemplateId },
        },
        include: { shiftTemplate: true },
      });
      for (const other of sameDay) {
        if (shiftsOverlap(template.startTime, template.endTime, other.shiftTemplate.startTime, other.shiftTemplate.endTime)) {
          warnings.push(`Trùng ca ${emp.fullName} ngày ${dto.workDate}: ${template.name} và ${other.shiftTemplate.name}`);
        }
      }
      created.push(
        await this.prisma.rosterAssignment.upsert({
          where: {
            tenantId_employeeId_workDate_shiftTemplateId: {
              tenantId: user.tenantId,
              employeeId: row.employeeId,
              workDate: new Date(dto.workDate),
              shiftTemplateId: row.shiftTemplateId,
            },
          },
          update: {},
          create: {
            tenantId: user.tenantId,
            branchId: dto.branchId,
            employeeId: row.employeeId,
            shiftTemplateId: row.shiftTemplateId,
            workDate: new Date(dto.workDate),
          },
        }),
      );
      const staffed = await this.prisma.rosterAssignment.count({
        where: { tenantId: user.tenantId, branchId: dto.branchId, workDate: new Date(dto.workDate), shiftTemplateId: row.shiftTemplateId },
      });
      if (staffed < (template.minStaff ?? 1)) {
        warnings.push(`Thiếu người ca ${template.name} ngày ${dto.workDate}: ${staffed}/${template.minStaff ?? 1}`);
      }
    }
    return { created, warnings };
  }

  async swapRoster(user: AuthUser, dto: { assignmentId: string; withAssignmentId: string }) {
    const a = await this.prisma.rosterAssignment.findFirst({
      where: { id: dto.assignmentId, tenantId: user.tenantId },
      include: { shiftTemplate: true },
    });
    const b = await this.prisma.rosterAssignment.findFirst({
      where: { id: dto.withAssignmentId, tenantId: user.tenantId },
      include: { shiftTemplate: true },
    });
    if (!a || !b) throw new NotFoundException('Không tìm thấy ca để đổi');
    await this.assertTenantBranch(user, a.branchId);
    await this.assertTenantBranch(user, b.branchId);
    if (a.branchId !== b.branchId) throw new BadRequestException('Chỉ đổi ca trong cùng chi nhánh');
    const empA = await this.prisma.employee.findFirst({
      where: { id: a.employeeId, tenantId: user.tenantId, employeeBranches: { some: { branchId: b.branchId } } },
    });
    const empB = await this.prisma.employee.findFirst({
      where: { id: b.employeeId, tenantId: user.tenantId, employeeBranches: { some: { branchId: a.branchId } } },
    });
    if (!empA || !empB) throw new BadRequestException('Nhân viên không thuộc chi nhánh');
    const [updatedA, updatedB] = await this.prisma.$transaction([
      this.prisma.rosterAssignment.update({ where: { id: a.id }, data: { employeeId: b.employeeId } }),
      this.prisma.rosterAssignment.update({ where: { id: b.id }, data: { employeeId: a.employeeId } }),
    ]);
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: a.branchId,
      actorId: user.sub,
      action: 'HRM_ROSTER_SWAP',
      entityType: 'RosterAssignment',
      entityId: a.id,
      afterJson: { withAssignmentId: b.id },
    });
    return { assignments: [updatedA, updatedB] };
  }

  async listRoster(user: AuthUser, branchId: string, from: string, to: string) {
    await this.assertTenantBranch(user, branchId);
    return this.prisma.rosterAssignment.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        workDate: { gte: new Date(from), lte: new Date(to) },
      },
      include: { employee: { select: { fullName: true } }, shiftTemplate: true },
    });
  }

  async copyRosterWeek(user: AuthUser, dto: { branchId: string; fromWeekStart: string; toWeekStart: string }) {
    await this.assertTenantBranch(user, dto.branchId);
    const from = new Date(dto.fromWeekStart);
    const to = new Date(from);
    to.setUTCDate(to.getUTCDate() + 6);
    const rows = await this.prisma.rosterAssignment.findMany({
      where: { tenantId: user.tenantId, branchId: dto.branchId, workDate: { gte: from, lte: to } },
    });
    const delta = (new Date(dto.toWeekStart).getTime() - from.getTime()) / 86400000;
    const created = [];
    for (const row of rows) {
      const next = new Date(row.workDate);
      next.setUTCDate(next.getUTCDate() + delta);
      created.push(
        await this.prisma.rosterAssignment.upsert({
          where: {
            tenantId_employeeId_workDate_shiftTemplateId: {
              tenantId: user.tenantId,
              employeeId: row.employeeId,
              workDate: next,
              shiftTemplateId: row.shiftTemplateId,
            },
          },
          update: {},
          create: {
            tenantId: user.tenantId,
            branchId: dto.branchId,
            employeeId: row.employeeId,
            shiftTemplateId: row.shiftTemplateId,
            workDate: next,
          },
        }),
      );
    }
    return { created: created.length };
  }

  private async payRule(tenantId: string) {
    return (
      (await this.prisma.payRule.findUnique({ where: { tenantId } })) ??
      (await this.prisma.payRule.create({ data: { tenantId } }))
    );
  }

  async savePayRule(
    user: AuthUser,
    dto: {
      overtimeMultiplier?: number;
      latePenaltyPerMin?: number;
      lateGraceMinutes?: number;
      laborCostTargetPct?: number;
      latePenaltyMaxVnd?: number;
      standardHoursMonth?: number;
    },
  ) {
    this.assertSalaryView(user);
    const data = {
      overtimeMultiplier: dto.overtimeMultiplier,
      latePenaltyPerMin: dto.latePenaltyPerMin,
      lateGraceMinutes: dto.lateGraceMinutes,
      laborCostTargetPct: dto.laborCostTargetPct,
      latePenaltyMax: dto.latePenaltyMaxVnd,
      standardHoursMonth: dto.standardHoursMonth,
    };
    const saved = await this.prisma.payRule.upsert({
      where: { tenantId: user.tenantId },
      update: data,
      create: { tenantId: user.tenantId, ...data },
    });
    return { ...saved, latePenaltyMaxVnd: saved.latePenaltyMax, standardHoursMonth: saved.standardHoursMonth };
  }

  async getPayRule(user: AuthUser) {
    this.assertSalaryView(user);
    const rule = await this.payRule(user.tenantId);
    return { ...rule, latePenaltyMaxVnd: rule.latePenaltyMax, standardHoursMonth: rule.standardHoursMonth };
  }

  private standardHoursFor(rule: { standardHoursMonth: Prisma.Decimal | number | string | null }, year: number, month: number) {
    const configured = rule.standardHoursMonth == null ? 0 : toNumber(rule.standardHoursMonth);
    return configured > 0 ? configured : expectedStandardHoursInMonth(year, month);
  }

  async clock(dto: {
    tenantCode: string;
    branchId: string;
    deviceId: string;
    deviceToken: string;
    method: 'PIN' | 'QR';
    employeeId?: string;
    pin?: string;
    qrToken?: string;
    direction: 'IN' | 'OUT';
    punchedAt?: string;
  }) {
    const tenant = await this.prisma.tenant.findUnique({ where: { code: dto.tenantCode } });
    if (!tenant) throw new UnauthorizedException('Mã thương hiệu không hợp lệ');
    await this.auth.assertRegisteredDevice(tenant.id, dto.branchId, dto.deviceId, dto.deviceToken);
    await this.entitlements.assertPublicWrite(tenant.id, 'HRM');
    let employeeId = dto.employeeId;
    if (dto.method === 'QR') {
      const profile = await this.prisma.employeeProfile.findFirst({
        where: { tenantId: tenant.id, qrToken: dto.qrToken },
      });
      if (!profile) throw new UnauthorizedException('QR không hợp lệ');
      employeeId = profile.employeeId;
    }
    if (!employeeId) throw new BadRequestException('Thiếu nhân viên');
    const employee = await this.prisma.employee.findFirst({
      where: {
        id: employeeId,
        tenantId: tenant.id,
        isActive: true,
        employeeBranches: { some: { branchId: dto.branchId } },
      },
    });
    if (!employee) throw new UnauthorizedException('Nhân viên không thuộc chi nhánh');
    if (dto.direction !== 'IN' && dto.direction !== 'OUT') {
      throw new BadRequestException('Hướng chấm công không hợp lệ');
    }
    const branch = await this.prisma.branch.findFirst({ where: { id: dto.branchId, tenantId: tenant.id } });
    if (!branch) throw new UnauthorizedException('Chi nhánh không hợp lệ');
    if (dto.method === 'PIN') {
      await this.auth.verifyClockPin({
        tenantId: tenant.id,
        branchId: dto.branchId,
        deviceId: dto.deviceId,
        employee,
        pin: dto.pin,
      });
    }
    const punchedAt = dto.punchedAt && process.env.NODE_ENV === 'test' ? new Date(dto.punchedAt) : new Date();
    const tz = branch.timezone || tenant.timezone;
    const workDate = workDateInTz(punchedAt, tz);
    const rule = await this.payRule(tenant.id);
    const roster = await this.prisma.rosterAssignment.findFirst({
      where: { tenantId: tenant.id, employeeId, workDate: new Date(workDate) },
      include: { shiftTemplate: true },
    });
    let lateMinutes = 0;
    let earlyMinutes = 0;
    if (roster) {
      const analyzed = analyzeShiftAttendance({
        checkIn: dto.direction === 'IN' ? timeLabelInTz(punchedAt, tz) : '',
        checkOut: dto.direction === 'OUT' ? timeLabelInTz(punchedAt, tz) : '',
        shiftStart: roster.shiftTemplate.startTime,
        shiftEnd: roster.shiftTemplate.endTime,
        breakMinutes: roster.shiftTemplate.breakMinutes,
        lateGraceMinutes: rule.lateGraceMinutes,
        latePenaltyPerMin: toNumber(rule.latePenaltyPerMin),
        latePenaltyMax: toNumber(rule.latePenaltyMax),
      });
      lateMinutes = dto.direction === 'IN' ? analyzed.lateMinutes : 0;
      earlyMinutes = dto.direction === 'OUT' ? analyzed.earlyMinutes : 0;
    }
    return this.prisma.attendanceLog.create({
      data: {
        tenantId: tenant.id,
        branchId: dto.branchId,
        employeeId,
        deviceId: dto.deviceId,
        direction: dto.direction,
        method: dto.method,
        punchedAt,
        lateMinutes,
        earlyMinutes,
      },
    });
  }

  async listAttendance(user: AuthUser, branchId: string, from: string, to: string) {
    await this.assertTenantBranch(user, branchId);
    return this.prisma.attendanceLog.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        punchedAt: { gte: new Date(`${from}T00:00:00.000Z`), lte: new Date(`${to}T23:59:59.999Z`) },
      },
      include: { employee: { select: { fullName: true } } },
      orderBy: { punchedAt: 'desc' },
    });
  }

  async requestAdjustment(
    user: AuthUser,
    dto: { employeeId: string; workDate: string; reason: string; requestedIn?: string; requestedOut?: string },
  ) {
    const emp = await this.prisma.employee.findFirst({
      where: { id: dto.employeeId, tenantId: user.tenantId },
      include: { employeeBranches: true },
    });
    if (!emp) throw new NotFoundException('Không tìm thấy nhân viên');
    if (user.sub !== dto.employeeId) {
      if (!['OWNER', 'CHAIN_MANAGER', 'BRANCH_MANAGER', 'ACCOUNTANT_HR'].includes(user.roleCode)) {
        throw new ForbiddenException('Nhân viên chỉ gửi bổ sung công cho chính mình');
      }
      const ids = scopedBranchIds(user);
      if (ids && !emp.employeeBranches.some((b) => ids.includes(b.branchId))) {
        throw new ForbiddenException('Chỉ gửi bổ sung công trong chi nhánh được phân quyền');
      }
    }
    return this.prisma.attendanceAdjustment.create({
      data: {
        tenantId: user.tenantId,
        employeeId: dto.employeeId,
        workDate: new Date(dto.workDate),
        reason: dto.reason,
        requestedIn: dto.requestedIn,
        requestedOut: dto.requestedOut,
        requestedBy: user.sub,
      },
    });
  }

  async listAdjustments(user: AuthUser) {
    const ids = scopedBranchIds(user);
    const rows = await this.prisma.attendanceAdjustment.findMany({
      where: { tenantId: user.tenantId },
      orderBy: { createdAt: 'desc' },
    });
    if (!ids) return rows;
    const allowed = await this.prisma.employeeBranch.findMany({
      where: { tenantId: user.tenantId, branchId: { in: ids } },
      select: { employeeId: true },
    });
    const empIds = new Set(allowed.map((r) => r.employeeId));
    return rows.filter((r) => empIds.has(r.employeeId) || r.employeeId === user.sub);
  }

  async approveAdjustment(user: AuthUser, id: string) {
    const row = await this.prisma.attendanceAdjustment.findFirst({ where: { id, tenantId: user.tenantId } });
    if (!row) throw new NotFoundException('Không tìm thấy yêu cầu');
    const workDate = row.workDate.toISOString().slice(0, 10);
    const roster = await this.prisma.rosterAssignment.findFirst({
      where: { tenantId: user.tenantId, employeeId: row.employeeId, workDate: row.workDate },
      include: { shiftTemplate: true, employee: { include: { employeeBranches: true } } },
    });
    const branchId = roster?.branchId ?? (await this.prisma.employeeBranch.findFirst({
      where: { employeeId: row.employeeId, tenantId: user.tenantId },
    }))?.branchId;
    if (!branchId) throw new BadRequestException('Nhân viên chưa gán chi nhánh');
    await this.assertTenantBranch(user, branchId);
    const start = row.requestedIn ?? roster?.shiftTemplate.startTime ?? '08:00';
    const end = row.requestedOut ?? roster?.shiftTemplate.endTime ?? '17:00';
    const branch = await this.prisma.branch.findFirstOrThrow({ where: { id: branchId } });
    const from = zonedLocalToUtc(workDate, '00:00', branch.timezone);
    const overnight = hhmmToMinutes(end) != null && hhmmToMinutes(start) != null && (hhmmToMinutes(end) as number) <= (hhmmToMinutes(start) as number);
    const to = zonedLocalToUtc(overnight ? addCalendarDays(workDate, 1) : workDate, '23:59', branch.timezone);
    const inAt = zonedLocalToUtc(workDate, start, branch.timezone);
    const outAt = zonedLocalToUtc(overnight ? addCalendarDays(workDate, 1) : workDate, end, branch.timezone);

    let newlyApproved = false;
    const approved = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.attendanceAdjustment.updateMany({
        where: { id, tenantId: user.tenantId, status: 'PENDING' },
        data: { status: 'APPROVED', approvedBy: user.sub },
      });
      if (claimed.count === 0) {
        return tx.attendanceAdjustment.findFirstOrThrow({ where: { id } });
      }
      newlyApproved = true;
      const existing = await tx.attendanceLog.findMany({
        where: { tenantId: user.tenantId, employeeId: row.employeeId, punchedAt: { gte: from, lte: to } },
      });
      const upsertPunch = async (direction: 'IN' | 'OUT', punchedAt: Date) => {
        const current = existing.find((l) => l.direction === direction);
        if (!current) {
          await tx.attendanceLog.create({
            data: {
              tenantId: user.tenantId,
              branchId,
              employeeId: row.employeeId,
              deviceId: null,
              direction,
              method: 'MANUAL',
              punchedAt,
            },
          });
          return;
        }
        if (current.punchedAt.getTime() === punchedAt.getTime()) return;
        await tx.attendanceLogRevision.create({
          data: {
            tenantId: user.tenantId,
            attendanceLogId: current.id,
            adjustmentId: id,
            previousPunchedAt: current.punchedAt,
            newPunchedAt: punchedAt,
          },
        });
        await tx.attendanceLog.update({ where: { id: current.id }, data: { punchedAt, method: 'MANUAL' } });
      };
      await upsertPunch('IN', inAt);
      await upsertPunch('OUT', outAt);
      return tx.attendanceAdjustment.findFirstOrThrow({ where: { id } });
    });

    const period = workDate.slice(0, 7);
    const sheet = await this.prisma.timesheet.findUnique({
      where: { tenantId_branchId_period: { tenantId: user.tenantId, branchId, period } },
    });
    if (newlyApproved && sheet?.status === 'APPROVED') {
      const nextPeriod = nextPeriodOf(period);
      const lockedRun = await this.prisma.payrollRun.findFirst({
        where: { tenantId: user.tenantId, branchId, period, status: 'LOCKED' },
        include: { lines: true },
      });
      if (lockedRun) {
        const oldLabor = toNumber(lockedRun.lines.find((l) => l.employeeId === row.employeeId)?.laborCost ?? 0);
        const newLabor = await this.estimateEmployeeLabor(user.tenantId, branchId, row.employeeId, period);
        const amount = Math.round(newLabor - oldLabor);
        await this.prisma.payrollAdjustment
          .create({
            data: {
              tenantId: user.tenantId,
              payrollRunId: lockedRun.id,
              employeeId: row.employeeId,
              period: nextPeriod,
              amount,
              reason: `BR-19 bổ sung công ${workDate}: ${row.reason}`,
              createdById: user.sub,
            },
          })
          .catch(() => undefined);
      }
    }
    await this.audit.append({
      tenantId: user.tenantId,
      branchId,
      actorId: user.sub,
      action: 'HRM_ADJUSTMENT_APPROVE',
      entityType: 'AttendanceAdjustment',
      entityId: id,
    });
    return approved;
  }

  private async estimateEmployeeLabor(tenantId: string, branchId: string, employeeId: string, period: string) {
    const branch = await this.prisma.branch.findFirstOrThrow({ where: { id: branchId, tenantId } });
    const bounds = monthBoundsInTz(period, branch.timezone);
    const logs = await this.prisma.attendanceLog.findMany({
      where: { tenantId, branchId, employeeId, punchedAt: { gte: bounds.from, lt: bounds.nextDay } },
      orderBy: { punchedAt: 'asc' },
    });
    const rule = await this.payRule(tenantId);
    let workHours = 0;
    let overtimeHours = 0;
    let lateMinutes = 0;
    let shiftCount = 0;
    for (const pair of pairAttendanceDays(logs, branch.timezone)) {
      if (!pair.workDate.startsWith(period)) continue;
      const roster = await this.prisma.rosterAssignment.findFirst({
        where: { tenantId, employeeId, workDate: new Date(pair.workDate) },
        include: { shiftTemplate: true },
      });
      const analyzed = analyzeShiftAttendance({
        checkIn: timeLabelInTz(pair.inn.punchedAt, branch.timezone),
        checkOut: timeLabelInTz(pair.out.punchedAt, branch.timezone),
        shiftStart: roster?.shiftTemplate.startTime ?? '08:00',
        shiftEnd: roster?.shiftTemplate.endTime ?? '17:00',
        breakMinutes: roster?.shiftTemplate.breakMinutes ?? 0,
        lateGraceMinutes: rule.lateGraceMinutes,
        latePenaltyPerMin: toNumber(rule.latePenaltyPerMin),
        latePenaltyMax: toNumber(rule.latePenaltyMax),
      });
      workHours += analyzed.workedHours;
      overtimeHours += analyzed.overtimeHours;
      lateMinutes += analyzed.lateMinutes;
      shiftCount += 1;
    }
    const profile = await this.prisma.employeeProfile.findUnique({ where: { employeeId } });
    if (!profile) return 0;
    const [year, month] = period.split('-').map(Number);
    const paid = computeLinePay({
      payType: profile.payType,
      hourlyRate: toNumber(profile.hourlyRate),
      shiftRate: toNumber(profile.shiftRate),
      monthlyRate: toNumber(profile.monthlyRate),
      workHours,
      shiftCount,
      overtimeHours,
      overtimeMultiplier: toNumber(rule.overtimeMultiplier),
      allowance: toNumber(profile.allowance),
      bonus: 0,
      penalty: Math.min(lateMinutes * toNumber(rule.latePenaltyPerMin), toNumber(rule.latePenaltyMax)),
      advance: 0,
      year,
      month,
      standardHours: this.standardHoursFor(rule, year, month),
    });
    return paid.laborCost;
  }

  async generateTimesheet(user: AuthUser, dto: { branchId: string; period: string }) {
    await this.assertTenantBranch(user, dto.branchId);
    const existing = await this.prisma.timesheet.findUnique({
      where: { tenantId_branchId_period: { tenantId: user.tenantId, branchId: dto.branchId, period: dto.period } },
      include: { lines: true },
    });
    if (existing?.status === 'APPROVED') throw new BadRequestException('Bảng công đã duyệt không được sửa');
    const branch = await this.prisma.branch.findFirstOrThrow({ where: { id: dto.branchId, tenantId: user.tenantId } });
    const tz = branch.timezone;
    const bounds = monthBoundsInTz(dto.period, tz);
    const logs = await this.prisma.attendanceLog.findMany({
      where: { tenantId: user.tenantId, branchId: dto.branchId, punchedAt: { gte: bounds.from, lt: bounds.nextDay } },
      orderBy: { punchedAt: 'asc' },
    });
    const rule = await this.payRule(user.tenantId);
    const byEmp = new Map<string, typeof logs>();
    for (const log of logs) {
      const list = byEmp.get(log.employeeId) ?? [];
      list.push(log);
      byEmp.set(log.employeeId, list);
    }
    const lines = [];
    for (const [employeeId, empLogs] of byEmp) {
      let workHours = 0;
      let overtimeHours = 0;
      let lateMinutes = 0;
      let earlyMinutes = 0;
      let shiftCount = 0;
      for (const pair of pairAttendanceDays(empLogs, tz)) {
        if (!pair.workDate.startsWith(dto.period)) continue;
        const roster = await this.prisma.rosterAssignment.findFirst({
          where: { tenantId: user.tenantId, employeeId, workDate: new Date(pair.workDate) },
          include: { shiftTemplate: true },
        });
        const analyzed = analyzeShiftAttendance({
          checkIn: timeLabelInTz(pair.inn.punchedAt, tz),
          checkOut: timeLabelInTz(pair.out.punchedAt, tz),
          shiftStart: roster?.shiftTemplate.startTime ?? '08:00',
          shiftEnd: roster?.shiftTemplate.endTime ?? '17:00',
          breakMinutes: roster?.shiftTemplate.breakMinutes ?? 0,
          lateGraceMinutes: rule.lateGraceMinutes,
          latePenaltyPerMin: toNumber(rule.latePenaltyPerMin),
          latePenaltyMax: toNumber(rule.latePenaltyMax),
        });
        workHours += analyzed.workedHours;
        overtimeHours += analyzed.overtimeHours;
        lateMinutes += analyzed.lateMinutes;
        earlyMinutes += analyzed.earlyMinutes;
        shiftCount += 1;
      }
      if (shiftCount === 0 && !empLogs.some((l) => workDateInTz(l.punchedAt, tz).startsWith(dto.period))) continue;
      lines.push({ tenantId: user.tenantId, employeeId, workHours, shiftCount, overtimeHours, lateMinutes, earlyMinutes });
    }
    if (existing) {
      await this.prisma.timesheetLine.deleteMany({ where: { timesheetId: existing.id } });
      await this.prisma.timesheetLine.createMany({ data: lines.map((l) => ({ ...l, timesheetId: existing.id })) });
      return this.prisma.timesheet.findUniqueOrThrow({ where: { id: existing.id }, include: { lines: true } });
    }
    return this.prisma.timesheet.create({
      data: {
        tenantId: user.tenantId,
        branchId: dto.branchId,
        period: dto.period,
        lines: { create: lines },
      },
      include: { lines: true },
    });
  }

  async listTimesheets(user: AuthUser, branchId?: string, period?: string) {
    if (branchId) await this.assertTenantBranch(user, branchId);
    const ids = scopedBranchIds(user);
    const sheets = await this.prisma.timesheet.findMany({
      where: {
        tenantId: user.tenantId,
        ...(branchId ? { branchId } : ids ? { branchId: { in: ids } } : {}),
        ...(period ? { period } : {}),
      },
      include: { lines: true },
    });
    const enriched = [];
    for (const sheet of sheets) {
      const branch = await this.prisma.branch.findFirst({ where: { id: sheet.branchId } });
      const bounds = monthBoundsInTz(sheet.period, branch?.timezone);
      const from = bounds.from;
      const to = bounds.to;
      const lines = [];
      for (const line of sheet.lines) {
        const rosterDays = await this.prisma.rosterAssignment.count({
          where: {
            tenantId: user.tenantId,
            employeeId: line.employeeId,
            branchId: sheet.branchId,
            workDate: { gte: from, lt: to },
          },
        });
        lines.push({ ...line, absenceDays: Math.max(0, rosterDays - line.shiftCount) });
      }
      enriched.push({ ...sheet, lines });
    }
    return enriched;
  }

  async approveTimesheet(user: AuthUser, id: string) {
    const row = await this.prisma.timesheet.findFirst({ where: { id, tenantId: user.tenantId } });
    if (!row) throw new NotFoundException('Không tìm thấy bảng công');
    assertBranchAccess(user, row.branchId);
    if (row.status === 'APPROVED') throw new BadRequestException('Bảng công đã duyệt');
    const updated = await this.prisma.timesheet.update({
      where: { id },
      data: { status: 'APPROVED', approvedBy: user.sub },
      include: { lines: true },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: row.branchId,
      actorId: user.sub,
      action: 'HRM_TIMESHEET_APPROVE',
      entityType: 'Timesheet',
      entityId: id,
    });
    return updated;
  }

  async updateTimesheet(
    user: AuthUser,
    id: string,
    dto?: { reason?: string; lines?: Array<{ employeeId: string; workHours?: number; shiftCount?: number; overtimeHours?: number }> },
  ) {
    const row = await this.prisma.timesheet.findFirst({ where: { id, tenantId: user.tenantId }, include: { lines: true } });
    if (!row) throw new NotFoundException('Không tìm thấy bảng công');
    assertBranchAccess(user, row.branchId);
    if (row.status === 'APPROVED') throw new BadRequestException('Bảng công đã duyệt không được sửa');
    if (!dto?.reason?.trim()) throw new BadRequestException('Sửa bảng công nháp bắt buộc có lý do');
    const before = row.lines.map((l) => ({
      employeeId: l.employeeId,
      workHours: toNumber(l.workHours),
      shiftCount: l.shiftCount,
      overtimeHours: toNumber(l.overtimeHours),
    }));
    if (dto?.lines?.length) {
      for (const line of dto.lines) {
        if (line.workHours != null && line.workHours < 0) throw new BadRequestException('Giờ công không hợp lệ');
        await this.prisma.timesheetLine.updateMany({
          where: { timesheetId: id, employeeId: line.employeeId, tenantId: user.tenantId },
          data: {
            ...(line.workHours != null ? { workHours: line.workHours } : {}),
            ...(line.shiftCount != null ? { shiftCount: line.shiftCount } : {}),
            ...(line.overtimeHours != null ? { overtimeHours: line.overtimeHours } : {}),
          },
        });
      }
    }
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: row.branchId,
      actorId: user.sub,
      action: 'HRM_TIMESHEET_PATCH',
      entityType: 'Timesheet',
      entityId: id,
      beforeJson: { lines: before, reason: dto.reason },
      afterJson: {
        reason: dto.reason,
        lines: (await this.prisma.timesheetLine.findMany({ where: { timesheetId: id } })).map((l) => ({
          employeeId: l.employeeId,
          workHours: toNumber(l.workHours),
          shiftCount: l.shiftCount,
          overtimeHours: toNumber(l.overtimeHours),
        })),
      },
    });
    return this.prisma.timesheet.findFirstOrThrow({ where: { id }, include: { lines: true } });
  }

  async createAdvance(
    user: AuthUser,
    dto: {
      employeeId: string;
      branchId: string;
      amount: number;
      cashAccountType?: 'CASH' | 'BANK' | 'QR';
      period: string;
      idempotencyKey?: string;
    },
  ) {
    this.assertSalaryView(user);
    await this.assertTenantBranch(user, dto.branchId);
    if (!(dto.amount > 0)) throw new BadRequestException('Số tiền tạm ứng phải dương');
    if (!/^\d{4}-\d{2}$/.test(dto.period)) throw new BadRequestException('Kỳ phải dạng YYYY-MM');
    if (!dto.idempotencyKey) throw new BadRequestException('Thiếu idempotencyKey');
    const emp = await this.prisma.employee.findFirst({
      where: {
        id: dto.employeeId,
        tenantId: user.tenantId,
        employeeBranches: { some: { branchId: dto.branchId, tenantId: user.tenantId } },
      },
    });
    if (!emp) throw new BadRequestException('Nhân viên không thuộc tenant hoặc chưa gán chi nhánh');
    const lockedPayroll = await this.prisma.payrollRun.findFirst({
      where: { tenantId: user.tenantId, branchId: dto.branchId, period: dto.period, status: 'LOCKED' },
    });
    if (lockedPayroll) throw new BadRequestException('Không tạm ứng vào kỳ đã chốt lương');
    if (dto.idempotencyKey) {
      const replay = await this.prisma.salaryAdvance.findFirst({
        where: { tenantId: user.tenantId, idempotencyKey: dto.idempotencyKey },
      });
      if (replay) return replay;
    }
    await assertPeriodOpenForBranch(this.prisma, user.tenantId, dto.branchId, new Date());
    const category =
      (await this.prisma.financeCategory.findFirst({ where: { tenantId: user.tenantId, name: 'Nhân sự' } })) ??
      (await this.prisma.financeCategory.create({
        data: { tenantId: user.tenantId, name: 'Nhân sự', type: 'EXPENSE', pnlLine: 'LABOR' },
      }));
    const account = await this.prisma.cashAccount.findFirst({
      where: { tenantId: user.tenantId, branchId: dto.branchId, type: dto.cashAccountType ?? 'CASH' },
    });
    if (!account) throw new BadRequestException('Chưa có quỹ tiền');
    try {
      return await this.prisma.$transaction(async (tx) => {
        const entry = await tx.cashbookEntry.create({
          data: {
            tenantId: user.tenantId,
            branchId: dto.branchId,
            cashAccountId: account.id,
            categoryId: category.id,
            direction: 'OUT',
            amount: dto.amount,
            occurredAt: new Date(),
            status: 'APPROVED',
            source: 'ADVANCE',
            period: dto.period,
            note: dto.employeeId,
            createdById: user.sub,
            approvedById: user.sub,
          },
        });
        await tx.cashAccount.update({ where: { id: account.id }, data: { balance: { decrement: dto.amount } } });
        return tx.salaryAdvance.create({
          data: {
            tenantId: user.tenantId,
            branchId: dto.branchId,
            employeeId: dto.employeeId,
            period: dto.period,
            amount: dto.amount,
            cashbookEntryId: entry.id,
            idempotencyKey: dto.idempotencyKey,
            createdById: user.sub,
          },
        });
      });
    } catch (err) {
      if (dto.idempotencyKey) {
        const replay = await this.prisma.salaryAdvance.findFirst({
          where: { tenantId: user.tenantId, idempotencyKey: dto.idempotencyKey },
        });
        if (replay) return replay;
      }
      throw err;
    }
  }

  private async assertPeriodOpen(tenantId: string, date: Date, branchId?: string) {
    if (branchId) {
      await assertPeriodOpenForBranch(this.prisma, tenantId, branchId, date);
      return;
    }
    const period = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
    const locked = await this.prisma.accountingPeriod.findFirst({ where: { tenantId, period, status: 'CLOSED' } });
    if (locked) throw new BadRequestException('Kỳ kế toán đã khoá, không ghi lùi ngày');
  }

  async computePayroll(
    user: AuthUser,
    dto: { branchId: string; period: string; bonuses?: Array<{ employeeId: string; amount: number }> },
  ) {
    this.assertSalaryView(user);
    await this.assertTenantBranch(user, dto.branchId);
    const sheet = await this.prisma.timesheet.findUnique({
      where: { tenantId_branchId_period: { tenantId: user.tenantId, branchId: dto.branchId, period: dto.period } },
      include: { lines: true },
    });
    if (!sheet || sheet.status !== 'APPROVED') throw new BadRequestException('Chỉ tính lương từ bảng công đã duyệt');
    const existing = await this.prisma.payrollRun.findUnique({
      where: { tenantId_branchId_period: { tenantId: user.tenantId, branchId: dto.branchId, period: dto.period } },
    });
    if (existing?.status === 'LOCKED') throw new BadRequestException('Bảng lương đã chốt không được sửa');
    if (existing?.status === 'SUBMITTED') throw new BadRequestException('Bảng lương đang chờ duyệt, không được tính lại');
    const rule = await this.payRule(user.tenantId);
    const [year, month] = dto.period.split('-').map(Number);
    const lines = [];
    for (const line of sheet.lines) {
      const profile = await this.prisma.employeeProfile.findUnique({ where: { employeeId: line.employeeId } });
      if (!profile) continue;
      const advances = await this.prisma.salaryAdvance.findMany({
        where: { tenantId: user.tenantId, employeeId: line.employeeId, period: dto.period },
      });
      const advance = advances.reduce((s, a) => s + toNumber(a.amount), 0);
      const adjustments = await this.prisma.payrollAdjustment.findMany({
        where: { tenantId: user.tenantId, employeeId: line.employeeId, period: dto.period },
      });
      const adjTotal = adjustments.reduce((s, a) => s + toNumber(a.amount), 0);
      const bonus = (dto.bonuses?.find((b) => b.employeeId === line.employeeId)?.amount ?? 0) + adjTotal;
      const rawPenalty = line.lateMinutes * toNumber(rule.latePenaltyPerMin);
      const penalty = Math.min(rawPenalty, toNumber(rule.latePenaltyMax));
      const paid = computeLinePay({
        payType: profile.payType,
        hourlyRate: toNumber(profile.hourlyRate),
        shiftRate: toNumber(profile.shiftRate),
        monthlyRate: toNumber(profile.monthlyRate),
        workHours: toNumber(line.workHours),
        shiftCount: line.shiftCount,
        overtimeHours: toNumber(line.overtimeHours),
        overtimeMultiplier: toNumber(rule.overtimeMultiplier),
        allowance: toNumber(profile.allowance),
        bonus,
        penalty,
        advance,
        year,
        month,
        standardHours: this.standardHoursFor(rule, year, month),
      });
      lines.push({
        tenantId: user.tenantId,
        employeeId: line.employeeId,
        basePay: paid.basePay,
        overtimePay: paid.overtimePay,
        allowance: toNumber(profile.allowance),
        bonus,
        penalty,
        advance,
        laborCost: paid.laborCost,
        netPay: paid.netPay,
      });
    }
    const laborCost = lines.reduce((s, l) => s + l.laborCost, 0);
    await this.prisma.payrollAdjustment.updateMany({
      where: { tenantId: user.tenantId, period: dto.period, appliedAt: null },
      data: { appliedAt: new Date() },
    });
    if (existing) {
      await this.prisma.payrollLine.deleteMany({ where: { payrollRunId: existing.id } });
      await this.prisma.payrollLine.createMany({ data: lines.map((l) => ({ ...l, payrollRunId: existing.id })) });
      return this.prisma.payrollRun.update({
        where: { id: existing.id },
        data: { laborCost, status: 'DRAFT' },
        include: { lines: true },
      });
    }
    return this.prisma.payrollRun.create({
      data: {
        tenantId: user.tenantId,
        branchId: dto.branchId,
        period: dto.period,
        laborCost,
        lines: { create: lines },
      },
      include: { lines: true },
    });
  }

  async returnPayrollDraft(user: AuthUser, id: string) {
    if (!['OWNER', 'ACCOUNTANT_HR'].includes(user.roleCode)) {
      throw new ForbiddenException('Không được trả bảng lương về nháp');
    }
    const row = await this.prisma.payrollRun.findFirst({ where: { id, tenantId: user.tenantId } });
    if (!row) throw new NotFoundException('Không tìm thấy bảng lương');
    await this.assertTenantBranch(user, row.branchId);
    if (row.status === 'LOCKED') throw new BadRequestException('Bảng lương đã chốt không được sửa');
    const updated = await this.prisma.payrollRun.update({
      where: { id },
      data: { status: 'DRAFT' },
      include: { lines: true },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: row.branchId,
      actorId: user.sub,
      action: 'PAYROLL_RETURN_DRAFT',
      entityType: 'PayrollRun',
      entityId: id,
    });
    return updated;
  }

  async listPayroll(user: AuthUser, branchId?: string, period?: string) {
    this.assertSalaryView(user);
    if (branchId) await this.assertTenantBranch(user, branchId);
    const ids = scopedBranchIds(user);
    return this.prisma.payrollRun.findMany({
      where: {
        tenantId: user.tenantId,
        ...(branchId ? { branchId } : ids ? { branchId: { in: ids } } : {}),
        ...(period ? { period } : {}),
      },
      include: { lines: true },
    });
  }

  async submitPayroll(user: AuthUser, id: string) {
    this.assertSalaryView(user);
    const row = await this.prisma.payrollRun.findFirst({ where: { id, tenantId: user.tenantId } });
    if (!row) throw new NotFoundException('Không tìm thấy bảng lương');
    await this.assertTenantBranch(user, row.branchId);
    if (row.status === 'LOCKED') throw new BadRequestException('Bảng lương đã chốt');
    return this.prisma.payrollRun.update({ where: { id }, data: { status: 'SUBMITTED' }, include: { lines: true } });
  }

  async lockPayroll(user: AuthUser, id: string) {
    if (user.roleCode !== 'OWNER') throw new ForbiddenException('Chỉ chủ quán được chốt lương');
    const row = await this.prisma.payrollRun.findFirst({ where: { id, tenantId: user.tenantId }, include: { lines: true } });
    if (!row) throw new NotFoundException('Không tìm thấy bảng lương');
    await this.assertTenantBranch(user, row.branchId);
    if (row.status === 'LOCKED') return row;
    const locked = await this.prisma.payrollRun.update({
      where: { id },
      data: { status: 'LOCKED', lockedAt: new Date(), lockedBy: user.sub },
      include: { lines: true },
    });
    const existingEvent = await this.prisma.outboxEvent.findFirst({
      where: { tenantId: user.tenantId, eventType: 'PayrollLocked', payloadJson: { path: ['payrollRunId'], equals: id } },
    });
    if (!existingEvent) {
      await this.prisma.outboxEvent.create({
        data: {
          tenantId: user.tenantId,
          eventType: 'PayrollLocked',
          payloadJson: { payrollRunId: id, branchId: row.branchId, period: row.period, laborCost: toNumber(row.laborCost) },
        },
      });
    }
    await this.applyPayrollLocked(user.tenantId, id);
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: row.branchId,
      actorId: user.sub,
      action: 'PAYROLL_LOCK',
      entityType: 'PayrollRun',
      entityId: id,
    });
    return locked;
  }

  async applyPayrollLocked(tenantId: string, payrollRunId: string) {
    const run = await this.prisma.payrollRun.findFirst({ where: { id: payrollRunId, tenantId } });
    if (!run || run.status !== 'LOCKED') return;
    await this.prisma.outboxEvent.updateMany({
      where: { tenantId, eventType: 'PayrollLocked', payloadJson: { path: ['payrollRunId'], equals: payrollRunId } },
      data: { status: 'SENT', sentAt: new Date() },
    });
  }

  async payPayroll(user: AuthUser, id: string, cashAccountType: 'CASH' | 'BANK' | 'QR' = 'BANK') {
    this.assertSalaryView(user);
    const run = await this.prisma.payrollRun.findFirst({
      where: { id, tenantId: user.tenantId },
      include: { lines: true },
    });
    if (!run) throw new NotFoundException('Không tìm thấy bảng lương');
    if (run.status !== 'LOCKED') throw new BadRequestException('Chỉ trả lương sau khi chốt');
    await this.assertTenantBranch(user, run.branchId);
    const amount = run.lines.reduce((s, l) => s + toNumber(l.netPay), 0);
    if (amount <= 0) return { alreadyPaid: false, amount: 0 };
    await this.assertPeriodOpen(user.tenantId, new Date(), run.branchId);
    const category =
      (await this.prisma.financeCategory.findFirst({ where: { tenantId: user.tenantId, name: 'Nhân sự' } })) ??
      (await this.prisma.financeCategory.create({
        data: { tenantId: user.tenantId, name: 'Nhân sự', type: 'EXPENSE', pnlLine: 'LABOR' },
      }));
    const account = await this.prisma.cashAccount.findFirst({
      where: { tenantId: user.tenantId, branchId: run.branchId, type: cashAccountType },
    });
    if (!account) throw new BadRequestException('Chưa có quỹ tiền');
    try {
      const paid = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM payroll_runs WHERE id = ${id} FOR UPDATE`;
        const existingPay = await tx.payrollPayment.findUnique({ where: { payrollRunId: id } });
        if (existingPay) {
          return { alreadyPaid: true, cashbookEntryId: existingPay.cashbookEntryId, amount: toNumber(existingPay.amount) };
        }
        const existing = await tx.cashbookEntry.findFirst({
          where: { tenantId: user.tenantId, source: 'PAYROLL', note: run.id, status: 'APPROVED' },
        });
        if (existing) {
          await tx.payrollPayment.create({
            data: {
              tenantId: user.tenantId,
              payrollRunId: id,
              cashbookEntryId: existing.id,
              amount: existing.amount,
              cashAccountType,
              createdById: user.sub,
            },
          }).catch(() => undefined);
          return { alreadyPaid: true, cashbookEntryId: existing.id, amount: toNumber(existing.amount) };
        }
        const created = await tx.cashbookEntry.create({
          data: {
            tenantId: user.tenantId,
            branchId: run.branchId,
            cashAccountId: account.id,
            categoryId: category.id,
            direction: 'OUT',
            amount,
            occurredAt: new Date(),
            status: 'APPROVED',
            source: 'PAYROLL',
            period: run.period,
            note: run.id,
            createdById: user.sub,
            approvedById: user.sub,
          },
        });
        await tx.cashAccount.update({ where: { id: account.id }, data: { balance: { decrement: amount } } });
        await tx.payrollPayment.create({
          data: {
            tenantId: user.tenantId,
            payrollRunId: id,
            cashbookEntryId: created.id,
            amount,
            cashAccountType,
            createdById: user.sub,
          },
        });
        return { alreadyPaid: false, cashbookEntryId: created.id, amount };
      });
      if (!paid.alreadyPaid) {
        await this.audit.append({
          tenantId: user.tenantId,
          branchId: run.branchId,
          actorId: user.sub,
          action: 'PAYROLL_PAY',
          entityType: 'PayrollRun',
          entityId: run.id,
          afterJson: { amount, cashAccountType },
        });
      }
      return paid;
    } catch (err) {
      const replay = await this.prisma.payrollPayment.findUnique({ where: { payrollRunId: id } });
      if (replay) return { alreadyPaid: true, cashbookEntryId: replay.cashbookEntryId, amount: toNumber(replay.amount) };
      throw err;
    }
  }

  async updatePayroll(user: AuthUser, id: string, dto?: { bonuses?: Array<{ employeeId: string; amount: number }> }) {
    const row = await this.prisma.payrollRun.findFirst({ where: { id, tenantId: user.tenantId }, include: { lines: true } });
    if (!row) throw new NotFoundException('Không tìm thấy bảng lương');
    await this.assertTenantBranch(user, row.branchId);
    if (row.status === 'LOCKED') throw new BadRequestException('Bảng lương đã chốt không được sửa');
    if (row.status !== 'DRAFT') throw new BadRequestException('Chỉ sửa bảng lương nháp');
    if (dto?.bonuses?.length) {
      for (const bonus of dto.bonuses) {
        const line = row.lines.find((l) => l.employeeId === bonus.employeeId);
        if (!line) continue;
        const laborCost = toNumber(line.laborCost) - toNumber(line.bonus) + bonus.amount;
        const netPay = laborCost - toNumber(line.advance);
        await this.prisma.payrollLine.update({
          where: { id: line.id },
          data: { bonus: bonus.amount, laborCost, netPay },
        });
      }
      const lines = await this.prisma.payrollLine.findMany({ where: { payrollRunId: id } });
      await this.prisma.payrollRun.update({
        where: { id },
        data: { laborCost: lines.reduce((s, l) => s + toNumber(l.laborCost), 0) },
      });
    }
    return this.prisma.payrollRun.findFirstOrThrow({ where: { id }, include: { lines: true } });
  }

  async adjustPayroll(
    user: AuthUser,
    dto: { payrollRunId: string; employeeId: string; amount: number; reason: string; period: string },
  ) {
    this.assertSalaryView(user);
    const run = await this.prisma.payrollRun.findFirst({ where: { id: dto.payrollRunId, tenantId: user.tenantId } });
    if (!run) throw new NotFoundException('Không tìm thấy bảng lương');
    await this.assertTenantBranch(user, run.branchId);
    if (run.status !== 'LOCKED') throw new BadRequestException('Chỉ điều chỉnh bảng lương đã chốt');
    if (!/^\d{4}-\d{2}$/.test(dto.period) || dto.period <= run.period) {
      throw new BadRequestException('Điều chỉnh sau chốt phải thuộc kỳ sau');
    }
    const laterLocked = await this.prisma.payrollRun.findFirst({
      where: { tenantId: user.tenantId, branchId: run.branchId, period: dto.period, status: 'LOCKED' },
    });
    if (laterLocked) throw new BadRequestException('Kỳ điều chỉnh đã chốt');
    const existing = await this.prisma.payrollAdjustment.findFirst({
      where: {
        tenantId: user.tenantId,
        payrollRunId: dto.payrollRunId,
        employeeId: dto.employeeId,
        period: dto.period,
        reason: dto.reason,
      },
    });
    if (existing) return existing;
    const created = await this.prisma.payrollAdjustment.create({
      data: {
        tenantId: user.tenantId,
        payrollRunId: dto.payrollRunId,
        employeeId: dto.employeeId,
        period: dto.period,
        amount: dto.amount,
        reason: dto.reason,
        createdById: user.sub,
      },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      actorId: user.sub,
      action: 'PAYROLL_ADJUST',
      entityType: 'PayrollRun',
      entityId: dto.payrollRunId,
      afterJson: { period: dto.period, amount: dto.amount },
    });
    return created;
  }

  async laborCost(user: AuthUser, branchId: string, from: string, to: string) {
    await this.assertTenantBranch(user, branchId);
    const period = from.slice(0, 7);
    const locked = await this.prisma.payrollRun.findFirst({
      where: { tenantId: user.tenantId, branchId, period, status: 'LOCKED' },
    });
    const orders = await this.prisma.order.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        status: { in: ['PAID', 'REFUNDED'] },
        paidAt: { gte: new Date(`${from}T00:00:00.000Z`), lte: new Date(`${to}T23:59:59.999Z`) },
      },
    });
    const net = orders.reduce((s, o) => s + toNumber(o.subtotal) - toNumber(o.discountTotal), 0);
    const fullMonth = from === `${period}-01` && to === lastDayOfPeriod(period);
    let labor = 0;
    let provisional = true;
    if (locked && fullMonth) {
      labor = toNumber(locked.laborCost);
      provisional = false;
    } else {
      labor = await this.provisionalLabor(user.tenantId, branchId, from, to);
    }
    const rule = await this.payRule(user.tenantId);
    const laborCostPct = net ? (labor / net) * 100 : 0;
    const targetPct = toNumber(rule.laborCostTargetPct);
    return {
      laborCost: labor,
      netRevenue: net,
      laborCostPct,
      targetPct,
      overTarget: laborCostPct > targetPct,
      provisional,
      label: provisional ? 'tạm tính' : 'đã chốt',
    };
  }

  async payslips(user: AuthUser, runId: string) {
    this.assertSalaryView(user);
    const run = await this.prisma.payrollRun.findFirst({
      where: { id: runId, tenantId: user.tenantId },
      include: { lines: { include: { employee: { select: { fullName: true } } } } },
    });
    if (!run) throw new NotFoundException('Không tìm thấy bảng lương');
    await this.assertTenantBranch(user, run.branchId);
    if (run.status !== 'LOCKED') throw new BadRequestException('Chỉ phát hành phiếu lương sau khi chốt');
    return run.lines.map((line) => ({
      payrollRunId: run.id,
      period: run.period,
      employeeId: line.employeeId,
      fullName: line.employee.fullName,
      basePay: toNumber(line.basePay),
      overtimePay: toNumber(line.overtimePay),
      allowance: toNumber(line.allowance),
      bonus: toNumber(line.bonus),
      penalty: toNumber(line.penalty),
      advance: toNumber(line.advance),
      netPay: toNumber(line.netPay),
    }));
  }

  async myPayslip(user: AuthUser, period?: string) {
    const runLine = await this.prisma.payrollLine.findFirst({
      where: {
        tenantId: user.tenantId,
        employeeId: user.sub,
        payrollRun: { status: 'LOCKED', ...(period ? { period } : {}) },
      },
      include: { payrollRun: true, employee: { select: { fullName: true } } },
      orderBy: { payrollRun: { period: 'desc' } },
    });
    if (!runLine) throw new NotFoundException('Chưa có phiếu lương');
    return {
      payrollRunId: runLine.payrollRunId,
      period: runLine.payrollRun.period,
      employeeId: runLine.employeeId,
      fullName: runLine.employee.fullName,
      basePay: toNumber(runLine.basePay),
      overtimePay: toNumber(runLine.overtimePay),
      allowance: toNumber(runLine.allowance),
      bonus: toNumber(runLine.bonus),
      penalty: toNumber(runLine.penalty),
      advance: toNumber(runLine.advance),
      netPay: toNumber(runLine.netPay),
    };
  }

  async provisionalLabor(tenantId: string, branchId: string, from: string, to: string) {
    return this.laborForBranches(tenantId, [branchId], from, to);
  }

  async laborForBranches(tenantId: string, branchIds: string[], from: string, to: string) {
    const branch = await this.prisma.branch.findFirst({ where: { id: branchIds[0], tenantId } });
    const tz = branch?.timezone || 'Asia/Ho_Chi_Minh';
    const rangeFrom = zonedLocalToUtc(from, '00:00', tz);
    const rangeTo = zonedLocalToUtc(addCalendarDays(to, 1), '00:00', tz);
    const logs = await this.prisma.attendanceLog.findMany({
      where: {
        tenantId,
        branchId: { in: branchIds },
        punchedAt: { gte: rangeFrom, lt: rangeTo },
      },
    });
    const byEmp = new Map<string, typeof logs>();
    for (const log of logs) {
      const list = byEmp.get(log.employeeId) ?? [];
      list.push(log);
      byEmp.set(log.employeeId, list);
    }
    const [year, month] = from.slice(0, 7).split('-').map(Number);
    const countedMonthly = new Set<string>();
    let total = 0;
    for (const [employeeId, empLogs] of byEmp) {
      const profile = await this.prisma.employeeProfile.findUnique({ where: { employeeId } });
      if (!profile) continue;
      let hours = 0;
      let shifts = 0;
      for (const pair of pairAttendanceDays(empLogs, tz)) {
        if (pair.workDate < from || pair.workDate > to) continue;
        const analyzed = analyzeShiftAttendance({
          checkIn: timeLabelInTz(pair.inn.punchedAt, tz),
          checkOut: timeLabelInTz(pair.out.punchedAt, tz),
          shiftStart: '08:00',
          shiftEnd: '17:00',
          breakMinutes: 0,
          lateGraceMinutes: 5,
          latePenaltyPerMin: 0,
        });
        hours += analyzed.workedHours;
        shifts += 1;
      }
      if (profile.payType === 'MONTHLY') {
        if (branchIds.length > 1) {
          if (countedMonthly.has(employeeId)) continue;
          countedMonthly.add(employeeId);
        }
      }
      const paid = computeLinePay({
        payType: profile.payType,
        hourlyRate: toNumber(profile.hourlyRate),
        shiftRate: toNumber(profile.shiftRate),
        monthlyRate: toNumber(profile.monthlyRate),
        workHours: hours,
        shiftCount: shifts,
        overtimeHours: 0,
        overtimeMultiplier: 1.5,
        allowance: profile.payType === 'MONTHLY' && branchIds.length > 1 && countedMonthly.has(employeeId) ? toNumber(profile.allowance) : toNumber(profile.allowance),
        bonus: 0,
        penalty: 0,
        advance: 0,
        year,
        month,
      });
      total += paid.laborCost;
    }
    const adjustments = await this.prisma.payrollAdjustment.findMany({
      where: { tenantId, period: from.slice(0, 7) },
    });
    if (from.endsWith('-01') && to === lastDayOfPeriod(from.slice(0, 7))) {
      total += adjustments.reduce((s, a) => s + toNumber(a.amount), 0);
    }
    return total;
  }

  async lockedLaborForPnl(tenantId: string, branchIds: string[], from: string, to: string) {
    const period = from.slice(0, 7);
    const fullMonth = from === `${period}-01` && to === lastDayOfPeriod(period);
    if (!fullMonth) return null;
    const runs = await this.prisma.payrollRun.findMany({
      where: { tenantId, branchId: { in: branchIds }, period, status: 'LOCKED' },
    });
    if (!runs.length) return null;
    return runs.reduce((s, r) => s + toNumber(r.laborCost), 0);
  }

  async kpi(user: AuthUser, branchId: string, from: string, to: string) {
    await this.assertTenantBranch(user, branchId);
    const orders = await this.prisma.order.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        status: { in: ['PAID', 'REFUNDED', 'VOIDED'] },
        createdAt: { gte: new Date(`${from}T00:00:00.000Z`), lte: new Date(`${to}T23:59:59.999Z`) },
      },
    });
    const byEmp = new Map<string, { revenue: number; bills: number; voids: number }>();
    for (const order of orders) {
      const row = byEmp.get(order.createdById) ?? { revenue: 0, bills: 0, voids: 0 };
      if (order.status === 'VOIDED') row.voids += 1;
      else {
        row.bills += 1;
        row.revenue += toNumber(order.grandTotal);
      }
      byEmp.set(order.createdById, row);
    }
    return [...byEmp.entries()].map(([employeeId, row]) => ({
      employeeId,
      revenue: row.revenue,
      aov: row.bills ? row.revenue / row.bills : 0,
      voidRate: row.bills + row.voids ? (row.voids / (row.bills + row.voids)) * 100 : 0,
    }));
  }
}
