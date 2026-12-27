import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../core/audit/audit.service';
import { AuthService } from '../core/auth/auth.service';
import { AuthUser, SALARY_VIEW_ROLES } from '../../common/types';
import { assertBranchAccess, scopedBranchIds } from '../../common/branch-scope';
import { toNumber } from '../../common/money';
import { hhmmToMinutes, timeLabelInTz, workDateInTz } from './attendance-time';
import { analyzeShiftAttendance, computeLinePay } from './payroll-engine';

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

@Injectable()
export class HrmService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
  ) {}

  private assertSalaryView(user: AuthUser) {
    if (!SALARY_VIEW_ROLES.includes(user.roleCode)) {
      throw new ForbiddenException('Không được xem mức lương');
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
    const emp = await this.prisma.employee.findFirst({ where: { id: dto.employeeId, tenantId: user.tenantId } });
    if (!emp) throw new NotFoundException('Không tìm thấy nhân viên');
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
    return row;
  }

  async listProfiles(user: AuthUser) {
    const rows = await this.prisma.employeeProfile.findMany({
      where: { tenantId: user.tenantId },
      include: { employee: { select: { id: true, fullName: true, roleCode: true } } },
    });
    return rows.map((r) => this.hideSalary(user, r as unknown as Record<string, unknown>));
  }

  async createShiftTemplate(
    user: AuthUser,
    dto: { branchId: string; name: string; startTime: string; endTime: string; breakMinutes?: number },
  ) {
    await this.assertTenantBranch(user, dto.branchId);
    return this.prisma.shiftTemplate.create({
      data: {
        tenantId: user.tenantId,
        branchId: dto.branchId,
        name: dto.name,
        startTime: dto.startTime,
        endTime: dto.endTime,
        breakMinutes: dto.breakMinutes ?? 0,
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
      if (staffed < 1) warnings.push(`Thiếu người ca ${template.name} ngày ${dto.workDate}`);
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
    dto: { overtimeMultiplier?: number; latePenaltyPerMin?: number; lateGraceMinutes?: number; laborCostTargetPct?: number },
  ) {
    this.assertSalaryView(user);
    return this.prisma.payRule.upsert({
      where: { tenantId: user.tenantId },
      update: dto,
      create: { tenantId: user.tenantId, ...dto },
    });
  }

  async getPayRule(user: AuthUser) {
    this.assertSalaryView(user);
    return this.payRule(user.tenantId);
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
    if (dto.method === 'PIN') {
      if (!employee.pinHash || !dto.pin || !(await bcrypt.compare(dto.pin, employee.pinHash))) {
        throw new UnauthorizedException('PIN không đúng');
      }
    }
    const env = process.env.NODE_ENV || 'development';
    const punchedAt = dto.punchedAt && (env === 'test' || env === 'development') ? new Date(dto.punchedAt) : new Date();
    const workDate = workDateInTz(punchedAt, tenant.timezone);
    const rule = await this.payRule(tenant.id);
    const roster = await this.prisma.rosterAssignment.findFirst({
      where: { tenantId: tenant.id, employeeId, workDate: new Date(workDate) },
      include: { shiftTemplate: true },
    });
    let lateMinutes = 0;
    let earlyMinutes = 0;
    if (roster) {
      const analyzed = analyzeShiftAttendance({
        checkIn: dto.direction === 'IN' ? timeLabelInTz(punchedAt, tenant.timezone) : '',
        checkOut: dto.direction === 'OUT' ? timeLabelInTz(punchedAt, tenant.timezone) : '',
        shiftStart: roster.shiftTemplate.startTime,
        shiftEnd: roster.shiftTemplate.endTime,
        breakMinutes: roster.shiftTemplate.breakMinutes,
        lateGraceMinutes: rule.lateGraceMinutes,
        latePenaltyPerMin: toNumber(rule.latePenaltyPerMin),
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

  async requestAdjustment(user: AuthUser, dto: { employeeId: string; workDate: string; reason: string }) {
    const emp = await this.prisma.employee.findFirst({ where: { id: dto.employeeId, tenantId: user.tenantId } });
    if (!emp) throw new NotFoundException('Không tìm thấy nhân viên');
    return this.prisma.attendanceAdjustment.create({
      data: {
        tenantId: user.tenantId,
        employeeId: dto.employeeId,
        workDate: new Date(dto.workDate),
        reason: dto.reason,
        requestedBy: user.sub,
      },
    });
  }

  async listAdjustments(user: AuthUser) {
    return this.prisma.attendanceAdjustment.findMany({
      where: { tenantId: user.tenantId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async approveAdjustment(user: AuthUser, id: string) {
    const row = await this.prisma.attendanceAdjustment.findFirst({ where: { id, tenantId: user.tenantId } });
    if (!row) throw new NotFoundException('Không tìm thấy yêu cầu');
    if (row.status === 'APPROVED') return row;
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
    const device = await this.prisma.device.findFirst({
      where: { tenantId: user.tenantId, branchId, type: 'POS', isActive: true },
    });
    if (!device) throw new BadRequestException('Chưa có thiết bị POS để ghi bổ sung công');
    const start = roster?.shiftTemplate.startTime ?? '08:00';
    const end = roster?.shiftTemplate.endTime ?? '17:00';
    const from = atBranchLocal(workDate, '00:00');
    const to = atBranchLocal(workDate, '23:59');
    const existing = await this.prisma.attendanceLog.findMany({
      where: { tenantId: user.tenantId, employeeId: row.employeeId, punchedAt: { gte: from, lte: to } },
    });
    if (!existing.some((l) => l.direction === 'IN')) {
      await this.prisma.attendanceLog.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          employeeId: row.employeeId,
          deviceId: device.id,
          direction: 'IN',
          method: 'PIN',
          punchedAt: atBranchLocal(workDate, start),
        },
      });
    }
    if (!existing.some((l) => l.direction === 'OUT')) {
      await this.prisma.attendanceLog.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          employeeId: row.employeeId,
          deviceId: device.id,
          direction: 'OUT',
          method: 'PIN',
          punchedAt: atBranchLocal(workDate, end),
        },
      });
    }
    const updated = await this.prisma.attendanceAdjustment.update({
      where: { id },
      data: { status: 'APPROVED', approvedBy: user.sub },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId,
      actorId: user.sub,
      action: 'HRM_ADJUSTMENT_APPROVE',
      entityType: 'AttendanceAdjustment',
      entityId: id,
    });
    return updated;
  }

  async generateTimesheet(user: AuthUser, dto: { branchId: string; period: string }) {
    await this.assertTenantBranch(user, dto.branchId);
    const existing = await this.prisma.timesheet.findUnique({
      where: { tenantId_branchId_period: { tenantId: user.tenantId, branchId: dto.branchId, period: dto.period } },
      include: { lines: true },
    });
    if (existing?.status === 'APPROVED') throw new BadRequestException('Bảng công đã duyệt không được sửa');
    const from = new Date(`${dto.period}-01T00:00:00.000Z`);
    const to = new Date(from);
    to.setUTCMonth(to.getUTCMonth() + 1);
    const logs = await this.prisma.attendanceLog.findMany({
      where: { tenantId: user.tenantId, branchId: dto.branchId, punchedAt: { gte: from, lt: to } },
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
      const days = new Map<string, typeof empLogs>();
      for (const log of empLogs) {
        const key = workDateInTz(log.punchedAt);
        const list = days.get(key) ?? [];
        list.push(log);
        days.set(key, list);
      }
      let workHours = 0;
      let overtimeHours = 0;
      let lateMinutes = 0;
      let earlyMinutes = 0;
      let shiftCount = 0;
      for (const [workDate, dayLogs] of days) {
        const inn = dayLogs.find((l) => l.direction === 'IN');
        const out = [...dayLogs].reverse().find((l) => l.direction === 'OUT');
        if (!inn || !out) continue;
        const roster = await this.prisma.rosterAssignment.findFirst({
          where: { tenantId: user.tenantId, employeeId, workDate: new Date(workDate) },
          include: { shiftTemplate: true },
        });
        const analyzed = analyzeShiftAttendance({
          checkIn: timeLabelInTz(inn.punchedAt),
          checkOut: timeLabelInTz(out.punchedAt),
          shiftStart: roster?.shiftTemplate.startTime ?? '08:00',
          shiftEnd: roster?.shiftTemplate.endTime ?? '17:00',
          breakMinutes: roster?.shiftTemplate.breakMinutes ?? 0,
          lateGraceMinutes: rule.lateGraceMinutes,
          latePenaltyPerMin: toNumber(rule.latePenaltyPerMin),
        });
        workHours += analyzed.workedHours;
        overtimeHours += analyzed.overtimeHours;
        lateMinutes += analyzed.lateMinutes;
        earlyMinutes += analyzed.earlyMinutes;
        shiftCount += 1;
      }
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
      const from = new Date(`${sheet.period}-01T00:00:00.000Z`);
      const to = new Date(from);
      to.setUTCMonth(to.getUTCMonth() + 1);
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

  async updateTimesheet(user: AuthUser, id: string) {
    const row = await this.prisma.timesheet.findFirst({ where: { id, tenantId: user.tenantId } });
    if (!row) throw new NotFoundException('Không tìm thấy bảng công');
    if (row.status === 'APPROVED') throw new BadRequestException('Bảng công đã duyệt không được sửa');
    return row;
  }

  async createAdvance(
    user: AuthUser,
    dto: { employeeId: string; branchId: string; amount: number; cashAccountType?: 'CASH' | 'BANK' | 'QR'; period: string },
  ) {
    this.assertSalaryView(user);
    await this.assertTenantBranch(user, dto.branchId);
    await this.assertPeriodOpen(user.tenantId, new Date());
    const category =
      (await this.prisma.financeCategory.findFirst({ where: { tenantId: user.tenantId, name: 'Nhân sự' } })) ??
      (await this.prisma.financeCategory.create({
        data: { tenantId: user.tenantId, name: 'Nhân sự', type: 'EXPENSE', pnlLine: 'LABOR' },
      }));
    const account = await this.prisma.cashAccount.findFirst({
      where: { tenantId: user.tenantId, branchId: dto.branchId, type: dto.cashAccountType ?? 'CASH' },
    });
    if (!account) throw new BadRequestException('Chưa có quỹ tiền');
    return this.prisma.$transaction(async (tx) => {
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
          createdById: user.sub,
        },
      });
    });
  }

  private async assertPeriodOpen(tenantId: string, date: Date) {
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
    const rule = await this.payRule(user.tenantId);
    const lines = [];
    for (const line of sheet.lines) {
      const profile = await this.prisma.employeeProfile.findUnique({ where: { employeeId: line.employeeId } });
      if (!profile) continue;
      const advances = await this.prisma.salaryAdvance.findMany({
        where: { tenantId: user.tenantId, employeeId: line.employeeId, period: dto.period },
      });
      const advance = advances.reduce((s, a) => s + toNumber(a.amount), 0);
      const bonus = dto.bonuses?.find((b) => b.employeeId === line.employeeId)?.amount ?? 0;
      const penalty = line.lateMinutes * toNumber(rule.latePenaltyPerMin);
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

  async listPayroll(user: AuthUser, branchId?: string, period?: string) {
    this.assertSalaryView(user);
    if (branchId) await this.assertTenantBranch(user, branchId);
    return this.prisma.payrollRun.findMany({
      where: { tenantId: user.tenantId, ...(branchId ? { branchId } : {}), ...(period ? { period } : {}) },
      include: { lines: true },
    });
  }

  async submitPayroll(user: AuthUser, id: string) {
    this.assertSalaryView(user);
    const row = await this.prisma.payrollRun.findFirst({ where: { id, tenantId: user.tenantId } });
    if (!row) throw new NotFoundException('Không tìm thấy bảng lương');
    if (row.status === 'LOCKED') throw new BadRequestException('Bảng lương đã chốt');
    return this.prisma.payrollRun.update({ where: { id }, data: { status: 'SUBMITTED' }, include: { lines: true } });
  }

  async lockPayroll(user: AuthUser, id: string) {
    if (user.roleCode !== 'OWNER') throw new ForbiddenException('Chỉ chủ quán được chốt lương');
    const row = await this.prisma.payrollRun.findFirst({ where: { id, tenantId: user.tenantId }, include: { lines: true } });
    if (!row) throw new NotFoundException('Không tìm thấy bảng lương');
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
    const existing = await this.prisma.cashbookEntry.findFirst({
      where: { tenantId: user.tenantId, source: 'PAYROLL', note: run.id, status: 'APPROVED' },
    });
    if (existing) return { alreadyPaid: true, cashbookEntryId: existing.id, amount: toNumber(existing.amount) };
    const amount = run.lines.reduce((s, l) => s + toNumber(l.netPay), 0);
    if (amount <= 0) return { alreadyPaid: false, amount: 0 };
    await this.assertPeriodOpen(user.tenantId, new Date());
    const category =
      (await this.prisma.financeCategory.findFirst({ where: { tenantId: user.tenantId, name: 'Nhân sự' } })) ??
      (await this.prisma.financeCategory.create({
        data: { tenantId: user.tenantId, name: 'Nhân sự', type: 'EXPENSE', pnlLine: 'LABOR' },
      }));
    const account = await this.prisma.cashAccount.findFirst({
      where: { tenantId: user.tenantId, branchId: run.branchId, type: cashAccountType },
    });
    if (!account) throw new BadRequestException('Chưa có quỹ tiền');
    const entry = await this.prisma.$transaction(async (tx) => {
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
      return created;
    });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: run.branchId,
      actorId: user.sub,
      action: 'PAYROLL_PAY',
      entityType: 'PayrollRun',
      entityId: run.id,
      afterJson: { amount, cashAccountType },
    });
    return { alreadyPaid: false, cashbookEntryId: entry.id, amount };
  }

  async updatePayroll(user: AuthUser, id: string) {
    const row = await this.prisma.payrollRun.findFirst({ where: { id, tenantId: user.tenantId } });
    if (!row) throw new NotFoundException('Không tìm thấy bảng lương');
    if (row.status === 'LOCKED') throw new BadRequestException('Bảng lương đã chốt không được sửa');
    return row;
  }

  async adjustPayroll(
    user: AuthUser,
    dto: { payrollRunId: string; employeeId: string; amount: number; reason: string; period: string },
  ) {
    this.assertSalaryView(user);
    const run = await this.prisma.payrollRun.findFirst({ where: { id: dto.payrollRunId, tenantId: user.tenantId } });
    if (!run) throw new NotFoundException('Không tìm thấy bảng lương');
    if (run.status !== 'LOCKED') throw new BadRequestException('Chỉ điều chỉnh bảng lương đã chốt');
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
    let labor = 0;
    let provisional = true;
    if (locked) {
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
    const logs = await this.prisma.attendanceLog.findMany({
      where: {
        tenantId,
        branchId,
        punchedAt: { gte: new Date(`${from}T00:00:00.000Z`), lte: new Date(`${to}T23:59:59.999Z`) },
      },
    });
    const byEmp = new Map<string, typeof logs>();
    for (const log of logs) {
      const list = byEmp.get(log.employeeId) ?? [];
      list.push(log);
      byEmp.set(log.employeeId, list);
    }
    let total = 0;
    for (const [employeeId, empLogs] of byEmp) {
      const profile = await this.prisma.employeeProfile.findUnique({ where: { employeeId } });
      if (!profile) continue;
      const days = new Map<string, typeof empLogs>();
      for (const log of empLogs) {
        const key = workDateInTz(log.punchedAt);
        const list = days.get(key) ?? [];
        list.push(log);
        days.set(key, list);
      }
      let hours = 0;
      let shifts = 0;
      for (const dayLogs of days.values()) {
        const inn = dayLogs.find((l) => l.direction === 'IN');
        const out = [...dayLogs].reverse().find((l) => l.direction === 'OUT');
        if (!inn || !out) continue;
        const analyzed = analyzeShiftAttendance({
          checkIn: timeLabelInTz(inn.punchedAt),
          checkOut: timeLabelInTz(out.punchedAt),
          shiftStart: '08:00',
          shiftEnd: '17:00',
          breakMinutes: 0,
          lateGraceMinutes: 5,
          latePenaltyPerMin: 0,
        });
        hours += analyzed.workedHours;
        shifts += 1;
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
        allowance: toNumber(profile.allowance),
        bonus: 0,
        penalty: 0,
        advance: 0,
      });
      total += paid.laborCost;
    }
    return total;
  }

  async lockedLaborForPnl(tenantId: string, branchIds: string[], from: string, to: string) {
    const period = from.slice(0, 7);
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
