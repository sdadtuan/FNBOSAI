import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../../../common/types';
import { LoginDto, PinLoginDto } from './dto';

const PIN_MAX_FAILS = 5;
const PIN_LOCK_MINUTES = 15;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
  ) {}

  private sign(user: AuthUser) {
    return this.jwt.sign({
      sub: user.sub,
      tenantId: user.tenantId,
      roleCode: user.roleCode,
      branchIds: user.branchIds,
    });
  }

  async login(dto: LoginDto, ip?: string) {
    const employee = await this.prisma.employee.findFirst({
      where: { email: dto.email, isActive: true },
      include: { employeeBranches: true, tenant: true },
    });
    if (!employee?.passwordHash || employee.tenant.status !== 'ACTIVE') {
      throw new UnauthorizedException('Email hoặc mật khẩu không đúng');
    }
    const ok = await bcrypt.compare(dto.password, employee.passwordHash);
    if (!ok) {
      await this.audit.append({
        tenantId: employee.tenantId,
        actorId: employee.id,
        action: 'AUTH_LOGIN_FAIL',
        entityType: 'Employee',
        entityId: employee.id,
        ipAddress: ip,
      });
      throw new UnauthorizedException('Email hoặc mật khẩu không đúng');
    }
    const user: AuthUser = {
      sub: employee.id,
      tenantId: employee.tenantId,
      roleCode: employee.roleCode,
      branchIds: employee.employeeBranches.map((b) => b.branchId),
    };
    await this.audit.append({
      tenantId: employee.tenantId,
      actorId: employee.id,
      action: 'AUTH_LOGIN_SUCCESS',
      entityType: 'Employee',
      entityId: employee.id,
      ipAddress: ip,
    });
    return {
      accessToken: this.sign(user),
      user: {
        id: employee.id,
        fullName: employee.fullName,
        email: employee.email,
        roleCode: employee.roleCode,
        tenantId: employee.tenantId,
        tenantCode: employee.tenant.code,
        tenantName: employee.tenant.name,
        branchIds: user.branchIds,
      },
    };
  }

  async pinContext(tenantCode: string) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { code: tenantCode },
      include: {
        branches: {
          where: { status: 'ACTIVE' },
          orderBy: { name: 'asc' },
          select: { id: true, code: true, name: true },
        },
      },
    });
    if (!tenant || tenant.status !== 'ACTIVE') {
      throw new UnauthorizedException('Mã thương hiệu không hợp lệ');
    }
    const employees = await this.prisma.employee.findMany({
      where: { tenantId: tenant.id, isActive: true, pinHash: { not: null } },
      select: {
        id: true,
        fullName: true,
        roleCode: true,
        pinLockedUntil: true,
        employeeBranches: { select: { branchId: true } },
      },
      orderBy: { fullName: 'asc' },
    });
    return {
      tenant: { code: tenant.code, name: tenant.name },
      branches: tenant.branches,
      employees: employees.map((e) => ({
        id: e.id,
        fullName: e.fullName,
        roleCode: e.roleCode,
        branchIds: e.employeeBranches.map((b) => b.branchId),
        pinLockedUntil: e.pinLockedUntil,
      })),
    };
  }

  async pinLogin(dto: PinLoginDto, ip?: string) {
    const tenant = await this.prisma.tenant.findUnique({ where: { code: dto.tenantCode } });
    if (!tenant || tenant.status !== 'ACTIVE') {
      throw new UnauthorizedException('Mã thương hiệu không hợp lệ');
    }
    const branch = await this.prisma.branch.findFirst({
      where: { id: dto.branchId, tenantId: tenant.id, status: 'ACTIVE' },
    });
    if (!branch) {
      throw new UnauthorizedException('Chi nhánh không hợp lệ');
    }

    const candidates = await this.prisma.employee.findMany({
      where: {
        tenantId: tenant.id,
        isActive: true,
        pinHash: { not: null },
        employeeBranches: { some: { branchId: branch.id, tenantId: tenant.id } },
        ...(dto.employeeId ? { id: dto.employeeId } : {}),
      },
      include: { employeeBranches: true },
    });

    if (dto.employeeId && candidates.length === 0) {
      throw new UnauthorizedException('Nhân viên không thuộc chi nhánh này');
    }

    let matched = null as (typeof candidates)[number] | null;
    for (const emp of candidates) {
      if (emp.pinHash && (await bcrypt.compare(dto.pin, emp.pinHash))) {
        matched = emp;
        break;
      }
    }

    const target =
      matched ??
      (dto.employeeId ? candidates[0] : null);

    if (target?.pinLockedUntil && target.pinLockedUntil > new Date()) {
      await this.audit.append({
        tenantId: tenant.id,
        branchId: branch.id,
        actorId: target.id,
        action: 'PIN_LOGIN_LOCKED',
        entityType: 'Employee',
        entityId: target.id,
        ipAddress: ip,
        afterJson: { pinLockedUntil: target.pinLockedUntil.toISOString() },
      });
      throw new ForbiddenException(
        `PIN đã bị khoá đến ${target.pinLockedUntil.toLocaleString('vi-VN')}. Vui lòng thử lại sau hoặc nhờ quản lý mở khoá.`,
      );
    }

    if (!matched) {
      if (target) {
        await this.registerPinFailure(target, branch.id, ip);
      }
      throw new UnauthorizedException('PIN không đúng');
    }

    await this.prisma.employee.update({
      where: { id: matched.id },
      data: { pinFailedAttempts: 0, pinLockedUntil: null },
    });

    const user: AuthUser = {
      sub: matched.id,
      tenantId: matched.tenantId,
      roleCode: matched.roleCode,
      branchIds: matched.employeeBranches.map((b) => b.branchId),
    };
    await this.audit.append({
      tenantId: tenant.id,
      branchId: branch.id,
      actorId: matched.id,
      action: 'PIN_LOGIN_SUCCESS',
      entityType: 'Employee',
      entityId: matched.id,
      ipAddress: ip,
    });
    return {
      accessToken: this.sign(user),
      user: {
        id: matched.id,
        fullName: matched.fullName,
        roleCode: matched.roleCode,
        tenantId: matched.tenantId,
        tenantCode: tenant.code,
        tenantName: tenant.name,
        branchIds: user.branchIds,
        branchId: branch.id,
      },
    };
  }

  private async registerPinFailure(
    employee: { id: string; tenantId: string; pinFailedAttempts: number },
    branchId: string,
    ip?: string,
  ) {
    const attempts = employee.pinFailedAttempts + 1;
    const locked = attempts >= PIN_MAX_FAILS;
    const pinLockedUntil = locked
      ? new Date(Date.now() + PIN_LOCK_MINUTES * 60 * 1000)
      : null;
    await this.prisma.employee.update({
      where: { id: employee.id },
      data: {
        pinFailedAttempts: attempts,
        pinLockedUntil,
      },
    });
    await this.audit.append({
      tenantId: employee.tenantId,
      branchId,
      actorId: employee.id,
      action: locked ? 'PIN_LOCKED' : 'PIN_LOGIN_FAIL',
      entityType: 'Employee',
      entityId: employee.id,
      ipAddress: ip,
      afterJson: { pinFailedAttempts: attempts, pinLockedUntil },
    });
    if (locked) {
      throw new ForbiddenException(
        'Nhập sai PIN 5 lần liên tiếp. PIN bị khoá 15 phút.',
      );
    }
  }
}
