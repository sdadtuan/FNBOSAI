import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes, randomUUID } from 'crypto';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../../../common/types';
import { assertBranchAccess } from '../../../common/branch-scope';
import { LoginDto, PinLoginDto, RegisterPosDeviceDto } from './dto';
import { EntitlementsService } from '../../saas/entitlements.service';

const PIN_MAX_FAILS = 5;
const PIN_LOCK_MINUTES = 15;
function rateMax() {
  return process.env.NODE_ENV === 'test' ? 5000 : 20;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
    private readonly entitlements: EntitlementsService,
  ) {}

  private sign(user: AuthUser, tokenVersion: number) {
    return this.jwt.sign({
      sub: user.sub,
      tenantId: user.tenantId,
      roleCode: user.roleCode,
      branchIds: user.branchIds,
      tokenVersion,
    });
  }

  async registerPosDevice(dto: RegisterPosDeviceDto, ip?: string, user?: AuthUser) {
    await this.assertRate(`ip:${ip || 'unknown'}:device`);
    if (!user) throw new UnauthorizedException('Cần đăng nhập để đăng ký thiết bị');
    const tenant = await this.prisma.tenant.findUnique({ where: { id: user.tenantId } });
    if (!tenant || tenant.status !== 'ACTIVE' || tenant.code !== dto.tenantCode) {
      throw new UnauthorizedException('Mã thương hiệu không hợp lệ');
    }
    const branch = await this.prisma.branch.findFirst({
      where: { id: dto.branchId, tenantId: tenant.id, status: 'ACTIVE' },
    });
    if (!branch) throw new UnauthorizedException('Chi nhánh không hợp lệ');
    assertBranchAccess(user, branch.id);
    const token = randomBytes(24).toString('hex');
    const device = await this.entitlements.withinLimit(tenant.id, 'POS_DEVICE', (tx) =>
      tx.device.create({
        data: {
          tenantId: tenant.id,
          branchId: branch.id,
          name: dto.name,
          type: 'POS',
          tokenHash: createHash('sha256').update(token).digest('hex'),
        },
      }),
    );
    await this.audit.append({
      tenantId: tenant.id,
      branchId: branch.id,
      actorId: user.sub,
      action: 'POS_DEVICE_REGISTER',
      entityType: 'Device',
      entityId: device.id,
    });
    return { deviceId: device.id, deviceToken: token };
  }

  async login(dto: LoginDto, ip?: string) {
    await this.assertRate(`ip:${ip || 'unknown'}:pwd`);
    await this.assertRate(`pwd:${dto.tenantCode}:${dto.email.toLowerCase()}`);
    const tenant = await this.prisma.tenant.findUnique({ where: { code: dto.tenantCode } });
    if (!tenant || tenant.status !== 'ACTIVE') {
      throw new UnauthorizedException('Email hoặc mật khẩu không đúng');
    }
    const employee = await this.prisma.employee.findFirst({
      where: { tenantId: tenant.id, email: dto.email, isActive: true },
      include: { employeeBranches: true, tenant: true },
    });
    if (!employee?.passwordHash) {
      throw new UnauthorizedException('Email hoặc mật khẩu không đúng');
    }
    if (employee.passwordLockedUntil && employee.passwordLockedUntil > new Date()) {
      throw new ForbiddenException('Tài khoản tạm khoá do nhập sai mật khẩu nhiều lần');
    }
    const ok = await bcrypt.compare(dto.password, employee.passwordHash);
    if (!ok) {
      await this.registerPasswordFailure(employee.id);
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
    await this.prisma.employee.update({
      where: { id: employee.id },
      data: { passwordFailedAttempts: 0, passwordLockedUntil: null },
    });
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
      accessToken: this.sign(user, employee.tokenVersion),
      user: {
        id: employee.id,
        fullName: employee.fullName,
        email: employee.email,
        roleCode: employee.roleCode,
        tenantId: employee.tenantId,
        tenantCode: employee.tenant.code,
        tenantName: employee.tenant.name,
        isPlatform: employee.tenant.isPlatform,
        branchIds: user.branchIds,
      },
    };
  }

  async pinContext(tenantCode: string, deviceId?: string, deviceToken?: string) {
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
    let employees: Array<{
      id: string;
      fullName: string;
      roleCode: string;
      branchIds: string[];
      pinLockedUntil: Date | null;
    }> = [];
    let branches: Array<{ id: string; code: string; name: string }> = [];
    if (deviceId && deviceToken) {
      const hash = createHash('sha256').update(deviceToken).digest('hex');
      const device = await this.prisma.device.findFirst({
        where: { id: deviceId, tenantId: tenant.id, type: 'POS', isActive: true, tokenHash: hash },
      });
      if (device) {
        branches = tenant.branches.filter((b) => b.id === device.branchId);
        const rows = await this.prisma.employee.findMany({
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
        employees = rows.map((e) => ({
          id: e.id,
          fullName: e.fullName,
          roleCode: e.roleCode,
          branchIds: e.employeeBranches.map((b) => b.branchId),
          pinLockedUntil: e.pinLockedUntil,
        }));
      }
    }
    return {
      tenant: { code: tenant.code, name: tenant.name },
      branches,
      employees,
    };
  }

  async pinLogin(dto: PinLoginDto, ip?: string) {
    await this.assertNotLocked(`ip:${ip || 'unknown'}:pin`);
    await this.assertNotLocked(`branch:${dto.branchId}:pin`);
    await this.assertNotLocked(`device:${dto.deviceId}:pin`);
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
    await this.assertRegisteredDevice(tenant.id, branch.id, dto.deviceId, dto.deviceToken);

    const matched = await this.prisma.employee.findFirst({
      where: {
        id: dto.employeeId,
        tenantId: tenant.id,
        isActive: true,
        pinHash: { not: null },
        employeeBranches: { some: { branchId: branch.id, tenantId: tenant.id } },
      },
      include: { employeeBranches: true },
    });
    if (!matched) {
      throw new UnauthorizedException('Nhân viên không thuộc chi nhánh này');
    }

    if (matched.pinLockedUntil && matched.pinLockedUntil > new Date()) {
      await this.audit.append({
        tenantId: tenant.id,
        branchId: branch.id,
        actorId: matched.id,
        action: 'PIN_LOGIN_LOCKED',
        entityType: 'Employee',
        entityId: matched.id,
        ipAddress: ip,
        afterJson: { pinLockedUntil: matched.pinLockedUntil.toISOString() },
      });
      throw new ForbiddenException(
        `PIN đã bị khoá đến ${matched.pinLockedUntil.toLocaleString('vi-VN')}. Vui lòng thử lại sau hoặc nhờ quản lý mở khoá.`,
      );
    }

    const pinOk = matched.pinHash ? await bcrypt.compare(dto.pin, matched.pinHash) : false;
    if (!pinOk) {
      await this.bumpRate(`ip:${ip || 'unknown'}:pin`);
      await this.bumpRate(`branch:${dto.branchId}:pin`);
      await this.bumpRate(`device:${dto.deviceId}:pin`);
      await this.registerPinFailure(matched, branch.id, ip);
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
      accessToken: this.sign(user, matched.tokenVersion),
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

  async verifyClockPin(input: {
    tenantId: string;
    branchId: string;
    deviceId: string;
    employee: { id: string; tenantId: string; pinHash: string | null; pinLockedUntil: Date | null };
    pin?: string;
    ip?: string;
  }) {
    await this.assertNotLocked(`ip:${input.ip || 'unknown'}:pin`);
    await this.assertNotLocked(`branch:${input.branchId}:pin`);
    await this.assertNotLocked(`device:${input.deviceId}:pin`);
    if (input.employee.pinLockedUntil && input.employee.pinLockedUntil > new Date()) {
      await this.audit.append({
        tenantId: input.tenantId,
        branchId: input.branchId,
        actorId: input.employee.id,
        action: 'PIN_LOGIN_LOCKED',
        entityType: 'Employee',
        entityId: input.employee.id,
        ipAddress: input.ip,
        afterJson: { pinLockedUntil: input.employee.pinLockedUntil.toISOString(), source: 'HRM_CLOCK' },
      });
      throw new ForbiddenException(
        `PIN đã bị khoá đến ${input.employee.pinLockedUntil.toLocaleString('vi-VN')}. Vui lòng thử lại sau hoặc nhờ quản lý mở khoá.`,
      );
    }
    const pinOk = input.employee.pinHash && input.pin ? await bcrypt.compare(input.pin, input.employee.pinHash) : false;
    if (!pinOk) {
      await this.bumpRate(`ip:${input.ip || 'unknown'}:pin`);
      await this.bumpRate(`branch:${input.branchId}:pin`);
      await this.bumpRate(`device:${input.deviceId}:pin`);
      await this.registerPinFailure(input.employee, input.branchId, input.ip);
      throw new UnauthorizedException('PIN không đúng');
    }
    await this.prisma.employee.update({
      where: { id: input.employee.id },
      data: { pinFailedAttempts: 0, pinLockedUntil: null },
    });
  }

  async assertRegisteredDevice(tenantId: string, branchId: string, deviceId: string, deviceToken: string) {
    const hash = createHash('sha256').update(deviceToken).digest('hex');
    const device = await this.prisma.device.findFirst({
      where: { id: deviceId, tenantId, branchId, type: 'POS', isActive: true, tokenHash: hash },
    });
    if (!device) {
      throw new ForbiddenException('Chỉ đăng nhập PIN trên thiết bị đã đăng ký');
    }
    return device;
  }

  async verifyManagerPinLimited(tenantId: string, branchId: string, pin: string, ip?: string) {
    await this.assertRate(`ip:${ip || 'unknown'}:mgr`);
    await this.assertRate(`branch:${branchId}:mgr`);
    const managers = await this.prisma.employee.findMany({
      where: {
        tenantId,
        isActive: true,
        pinHash: { not: null },
        roleCode: { in: ['OWNER', 'CHAIN_MANAGER', 'BRANCH_MANAGER'] },
        employeeBranches: { some: { branchId, tenantId } },
      },
    });
    for (const emp of managers) {
      if (emp.pinLockedUntil && emp.pinLockedUntil > new Date()) continue;
      if (emp.pinHash && (await bcrypt.compare(pin, emp.pinHash))) {
        await this.prisma.employee.update({
          where: { id: emp.id },
          data: { pinFailedAttempts: 0, pinLockedUntil: null },
        });
        return emp;
      }
    }
    await this.bumpRate(`branch:${branchId}:mgr-fail`);
    throw new ForbiddenException('PIN quản lý không đúng');
  }

  private async registerPinFailure(
    employee: { id: string; tenantId: string },
    branchId: string,
    ip?: string,
  ) {
    const rows = await this.prisma.$queryRaw<Array<{ pin_failed_attempts: number; pin_locked_until: Date | null }>>`
      UPDATE employees
      SET pin_failed_attempts = pin_failed_attempts + 1,
          pin_locked_until = CASE
            WHEN pin_failed_attempts + 1 >= ${PIN_MAX_FAILS}
            THEN NOW() + (${PIN_LOCK_MINUTES} || ' minutes')::interval
            ELSE pin_locked_until
          END
      WHERE id = ${employee.id}
      RETURNING pin_failed_attempts, pin_locked_until
    `;
    const attempts = Number(rows[0]?.pin_failed_attempts ?? PIN_MAX_FAILS);
    const locked = attempts >= PIN_MAX_FAILS;
    await this.audit.append({
      tenantId: employee.tenantId,
      branchId,
      actorId: employee.id,
      action: locked ? 'PIN_LOCKED' : 'PIN_LOGIN_FAIL',
      entityType: 'Employee',
      entityId: employee.id,
      ipAddress: ip,
      afterJson: { pinFailedAttempts: attempts, pinLockedUntil: rows[0]?.pin_locked_until },
    });
    if (locked) {
      throw new ForbiddenException(
        'Nhập sai PIN 5 lần liên tiếp. PIN bị khoá 15 phút.',
      );
    }
  }

  private async registerPasswordFailure(employeeId: string) {
    await this.prisma.$executeRaw`
      UPDATE employees
      SET password_failed_attempts = password_failed_attempts + 1,
          password_locked_until = CASE
            WHEN password_failed_attempts + 1 >= ${PIN_MAX_FAILS}
            THEN NOW() + (${PIN_LOCK_MINUTES} || ' minutes')::interval
            ELSE password_locked_until
          END
      WHERE id = ${employeeId}
    `;
  }

  async assertPrintAuthorized(input: {
    authorization?: string;
    deviceId?: string;
    deviceToken?: string;
    branchId?: string;
    payloadBytes: number;
    ip?: string;
  }) {
    if (input.payloadBytes > 32_000) {
      throw new BadRequestException('Lệnh in vượt quá kích thước cho phép');
    }
    const failScope = `print-fail:${input.deviceId || input.ip || 'unknown'}`;
    await this.assertNotLocked(failScope);
    try {
      if (input.authorization?.startsWith('Bearer ')) {
        const token = input.authorization.slice(7);
        try {
          const payload = this.jwt.verify(token) as AuthUser & { tokenVersion?: number };
          const employee = await this.prisma.employee.findFirst({
            where: { id: payload.sub, tenantId: payload.tenantId, isActive: true },
            include: { employeeBranches: true },
          });
          if (!employee || employee.tokenVersion !== (payload.tokenVersion ?? 0)) {
            throw new UnauthorizedException('Phiên đăng nhập không hợp lệ');
          }
          if (input.branchId) assertBranchAccess(
            {
              sub: employee.id,
              tenantId: employee.tenantId,
              roleCode: employee.roleCode,
              branchIds: employee.employeeBranches.map((b) => b.branchId),
            },
            input.branchId,
          );
          await this.bumpPrintSuccess(`print-ok:emp:${employee.id}`);
          return { ok: true, tenantId: employee.tenantId, branchId: input.branchId ?? employee.employeeBranches[0]?.branchId };
        } catch (err) {
          if (err instanceof ForbiddenException) throw err;
          throw new UnauthorizedException('Cần đăng nhập nhân viên hoặc thiết bị hợp lệ để in');
        }
      }
      if (input.deviceId && input.deviceToken) {
        const hash = createHash('sha256').update(input.deviceToken).digest('hex');
        const device = await this.prisma.device.findFirst({
          where: { id: input.deviceId, type: 'POS', isActive: true, tokenHash: hash },
        });
        if (!device) throw new UnauthorizedException('Thiết bị in không hợp lệ');
        if (input.branchId && input.branchId !== device.branchId) {
          throw new ForbiddenException('Thiết bị không thuộc chi nhánh này');
        }
        await this.bumpPrintSuccess(`print-ok:dev:${device.id}`);
        return { ok: true, tenantId: device.tenantId, branchId: device.branchId };
      }
      throw new UnauthorizedException('Cần đăng nhập nhân viên hoặc thiết bị hợp lệ để in');
    } catch (err) {
      if (err instanceof UnauthorizedException) {
        await this.bumpPrintFailure(failScope);
      }
      throw err;
    }
  }

  async issueOfflinePrintTicket(deviceId?: string, deviceToken?: string, branchId?: string) {
    if (!deviceId || !deviceToken) throw new UnauthorizedException('Cần thiết bị hợp lệ để cấp vé in offline');
    const hash = createHash('sha256').update(deviceToken).digest('hex');
    const device = await this.prisma.device.findFirst({
      where: { id: deviceId, type: 'POS', isActive: true, tokenHash: hash },
    });
    if (!device) throw new UnauthorizedException('Thiết bị in không hợp lệ');
    if (branchId && branchId !== device.branchId) {
      throw new ForbiddenException('Thiết bị không thuộc chi nhánh này');
    }
    const { issuePrintTicket } = await import('../../pos/print/print-ticket');
    return issuePrintTicket(device.id, device.branchId);
  }

  private printSuccessMax() {
    return process.env.NODE_ENV === 'test' ? 40 : 400;
  }

  private printFailMax() {
    return process.env.NODE_ENV === 'test' ? 5 : 10;
  }

  private async bumpPrintSuccess(scope: string) {
    await this.assertNotLocked(scope);
    await this.bumpRateLimited(scope, this.printSuccessMax());
    const row = await this.prisma.authRateLimit.findUnique({ where: { scope } });
    if (row?.lockedUntil && row.lockedUntil > new Date()) {
      throw new ForbiddenException('Quá nhiều lần in. Vui lòng đợi rồi thử lại.');
    }
  }

  private async bumpPrintFailure(scope: string) {
    await this.bumpRateLimited(scope, this.printFailMax());
  }

  private async bumpRateLimited(scope: string, max: number) {
    const id = randomUUID();
    await this.prisma.$executeRaw`
      INSERT INTO auth_rate_limits (id, scope, attempts, window_start)
      VALUES (${id}, ${scope}, 1, NOW())
      ON CONFLICT (scope) DO UPDATE SET
        attempts = CASE
          WHEN auth_rate_limits.window_start < NOW() - interval '15 minutes' THEN 1
          ELSE auth_rate_limits.attempts + 1
        END,
        window_start = CASE
          WHEN auth_rate_limits.window_start < NOW() - interval '15 minutes' THEN NOW()
          ELSE auth_rate_limits.window_start
        END,
        locked_until = CASE
          WHEN (
            CASE
              WHEN auth_rate_limits.window_start < NOW() - interval '15 minutes' THEN 1
              ELSE auth_rate_limits.attempts + 1
            END
          ) >= ${max}
          THEN NOW() + interval '15 minutes'
          ELSE auth_rate_limits.locked_until
        END
    `;
  }

  private async assertNotLocked(scope: string) {
    const row = await this.prisma.authRateLimit.findUnique({ where: { scope } });
    if (row?.lockedUntil && row.lockedUntil > new Date()) {
      throw new ForbiddenException('Quá nhiều lần thử. Vui lòng đợi rồi thử lại.');
    }
  }

  private async assertRate(scope: string) {
    await this.assertNotLocked(scope);
    await this.bumpRate(scope);
  }

  private async bumpRate(scope: string) {
    const id = randomUUID();
    await this.prisma.$executeRaw`
      INSERT INTO auth_rate_limits (id, scope, attempts, window_start)
      VALUES (${id}, ${scope}, 1, NOW())
      ON CONFLICT (scope) DO UPDATE SET
        attempts = CASE
          WHEN auth_rate_limits.window_start < NOW() - interval '15 minutes' THEN 1
          ELSE auth_rate_limits.attempts + 1
        END,
        window_start = CASE
          WHEN auth_rate_limits.window_start < NOW() - interval '15 minutes' THEN NOW()
          ELSE auth_rate_limits.window_start
        END,
        locked_until = CASE
          WHEN (
            CASE
              WHEN auth_rate_limits.window_start < NOW() - interval '15 minutes' THEN 1
              ELSE auth_rate_limits.attempts + 1
            END
          ) >= ${rateMax()}
          THEN NOW() + interval '15 minutes'
          ELSE auth_rate_limits.locked_until
        END
    `;
  }
}
