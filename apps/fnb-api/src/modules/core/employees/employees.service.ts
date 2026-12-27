import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../../../common/types';
import { scopedBranchIds } from '../../../common/branch-scope';
import { assertCanAssignRole, assertCanManageEmployee, assertNotSelfRoleChange } from '../../../common/role-rank';
import {
  ChangeRoleDto,
  CreateEmployeeDto,
  ResetPinDto,
  UpdateEmployeeDto,
} from './dto';

@Injectable()
export class EmployeesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private sanitize(emp: {
    passwordHash?: string | null;
    pinHash?: string | null;
    [key: string]: unknown;
  }) {
    const { passwordHash: _p, pinHash: _h, ...rest } = emp;
    return rest;
  }

  private async assertBranches(user: AuthUser, branchIds: string[]) {
    const branches = await this.prisma.branch.findMany({
      where: { tenantId: user.tenantId, id: { in: branchIds } },
    });
    if (branches.length !== branchIds.length) {
      throw new BadRequestException('Chi nhánh không thuộc tenant hiện tại');
    }
    const scoped = scopedBranchIds(user);
    if (scoped && branchIds.some((id) => !scoped.includes(id))) {
      throw new ForbiddenException('Bạn không được gán nhân viên vào chi nhánh ngoài phạm vi');
    }
  }

  async list(user: AuthUser) {
    const ids = scopedBranchIds(user);
    const employees = await this.prisma.employee.findMany({
      where: {
        tenantId: user.tenantId,
        ...(ids
          ? { employeeBranches: { some: { branchId: { in: ids }, tenantId: user.tenantId } } }
          : {}),
      },
      include: { employeeBranches: true },
      orderBy: { fullName: 'asc' },
    });
    return employees.map((e) => this.sanitize(e));
  }

  async get(user: AuthUser, id: string) {
    const emp = await this.prisma.employee.findFirst({
      where: { id, tenantId: user.tenantId },
      include: { employeeBranches: true },
    });
    if (!emp) throw new NotFoundException('Không tìm thấy nhân viên');
    const ids = scopedBranchIds(user);
    if (ids && !emp.employeeBranches.some((b) => ids.includes(b.branchId))) {
      throw new NotFoundException('Không tìm thấy nhân viên');
    }
    return this.sanitize(emp);
  }

  async create(user: AuthUser, dto: CreateEmployeeDto) {
    if (dto.roleCode === 'SUPER_ADMIN') {
      throw new ForbiddenException('Tenant không được tự cấp quyền SUPER_ADMIN');
    }
    assertCanAssignRole(user, dto.roleCode);
    await this.assertBranches(user, dto.branchIds);
    const emp = await this.prisma.employee.create({
      data: {
        tenantId: user.tenantId,
        fullName: dto.fullName,
        email: dto.email,
        passwordHash: dto.password ? await bcrypt.hash(dto.password, 10) : null,
        pinHash: dto.pin ? await bcrypt.hash(dto.pin, 10) : null,
        roleCode: dto.roleCode,
        employeeBranches: {
          create: dto.branchIds.map((branchId) => ({
            tenantId: user.tenantId,
            branchId,
          })),
        },
      },
      include: { employeeBranches: true },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      actorId: user.sub,
      action: 'EMPLOYEE_CREATE',
      entityType: 'Employee',
      entityId: emp.id,
      afterJson: { id: emp.id, roleCode: emp.roleCode, email: emp.email },
    });
    return this.sanitize(emp);
  }

  async update(user: AuthUser, id: string, dto: UpdateEmployeeDto) {
    const before = await this.prisma.employee.findFirst({
      where: { id, tenantId: user.tenantId },
      include: { employeeBranches: true },
    });
    if (!before) throw new NotFoundException('Không tìm thấy nhân viên');
    await this.get(user, id);
    if (user.sub !== id) assertCanManageEmployee(user, before);
    if (dto.isActive === false && user.sub === id) {
      throw new ForbiddenException('Không được tự vô hiệu hoá');
    }
    if (dto.branchIds) {
      await this.assertBranches(user, dto.branchIds);
      await this.prisma.employeeBranch.deleteMany({
        where: { tenantId: user.tenantId, employeeId: id },
      });
      await this.prisma.employeeBranch.createMany({
        data: dto.branchIds.map((branchId) => ({
          tenantId: user.tenantId,
          employeeId: id,
          branchId,
        })),
      });
    }
    const emp = await this.prisma.employee.update({
      where: { id },
      data: {
        fullName: dto.fullName,
        email: dto.email,
        isActive: dto.isActive,
        ...(dto.isActive === false ? { tokenVersion: { increment: 1 } } : {}),
      },
      include: { employeeBranches: true },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      actorId: user.sub,
      action: 'EMPLOYEE_UPDATE',
      entityType: 'Employee',
      entityId: emp.id,
      beforeJson: { fullName: before.fullName, isActive: before.isActive },
      afterJson: { fullName: emp.fullName, isActive: emp.isActive },
    });
    return this.sanitize(emp);
  }

  async changeRole(user: AuthUser, id: string, dto: ChangeRoleDto) {
    const before = await this.prisma.employee.findFirst({
      where: { id, tenantId: user.tenantId },
    });
    if (!before) throw new NotFoundException('Không tìm thấy nhân viên');
    assertNotSelfRoleChange(user, id);
    assertCanManageEmployee(user, before);
    assertCanAssignRole(user, dto.roleCode);
    if (dto.roleCode === 'SUPER_ADMIN') {
      throw new ForbiddenException('Tenant không được tự cấp quyền SUPER_ADMIN');
    }
    const emp = await this.prisma.employee.update({
      where: { id },
      data: { roleCode: dto.roleCode },
      include: { employeeBranches: true },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      actorId: user.sub,
      action: 'EMPLOYEE_ROLE_CHANGE',
      entityType: 'Employee',
      entityId: emp.id,
      beforeJson: { roleCode: before.roleCode },
      afterJson: { roleCode: emp.roleCode },
    });
    return this.sanitize(emp);
  }

  async resetPin(user: AuthUser, id: string, dto: ResetPinDto) {
    const before = await this.prisma.employee.findFirst({
      where: { id, tenantId: user.tenantId },
    });
    if (!before) throw new NotFoundException('Không tìm thấy nhân viên');
    await this.get(user, id);
    if (user.sub !== id) assertCanManageEmployee(user, before);
    const emp = await this.prisma.employee.update({
      where: { id },
      data: {
        pinHash: await bcrypt.hash(dto.pin, 10),
        pinFailedAttempts: 0,
        pinLockedUntil: null,
        tokenVersion: { increment: 1 },
      },
      include: { employeeBranches: true },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      actorId: user.sub,
      action: 'EMPLOYEE_PIN_RESET',
      entityType: 'Employee',
      entityId: emp.id,
    });
    return this.sanitize(emp);
  }

  async unlockPin(user: AuthUser, id: string) {
    const before = await this.prisma.employee.findFirst({
      where: { id, tenantId: user.tenantId },
    });
    if (!before) throw new NotFoundException('Không tìm thấy nhân viên');
    await this.get(user, id);
    assertCanManageEmployee(user, before);
    const emp = await this.prisma.employee.update({
      where: { id },
      data: { pinFailedAttempts: 0, pinLockedUntil: null },
      include: { employeeBranches: true },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      actorId: user.sub,
      action: 'EMPLOYEE_PIN_UNLOCK',
      entityType: 'Employee',
      entityId: emp.id,
      beforeJson: {
        pinFailedAttempts: before.pinFailedAttempts,
        pinLockedUntil: before.pinLockedUntil,
      },
    });
    return this.sanitize(emp);
  }

  async remove(user: AuthUser, id: string) {
    await this.get(user, id);
    const before = await this.prisma.employee.findFirstOrThrow({ where: { id, tenantId: user.tenantId } });
    if (user.sub === id) throw new ForbiddenException('Không được tự vô hiệu hoá');
    assertCanManageEmployee(user, before);
    const emp = await this.prisma.employee.update({
      where: { id },
      data: { isActive: false, tokenVersion: { increment: 1 } },
      include: { employeeBranches: true },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      actorId: user.sub,
      action: 'EMPLOYEE_DEACTIVATE',
      entityType: 'Employee',
      entityId: emp.id,
    });
    return this.sanitize(emp);
  }
}
