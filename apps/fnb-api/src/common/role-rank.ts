import { ForbiddenException } from '@nestjs/common';
import { RoleCode } from '@prisma/client';
import { AuthUser } from './types';

export const ROLE_RANK: Record<RoleCode, number> = {
  SUPER_ADMIN: 100,
  OWNER: 90,
  CHAIN_MANAGER: 80,
  BRANCH_MANAGER: 70,
  ACCOUNTANT_HR: 60,
  WAREHOUSE: 40,
  CASHIER: 20,
  BARISTA: 10,
};

export function assertCanManageEmployee(actor: AuthUser, target: { id: string; roleCode: RoleCode }) {
  if (ROLE_RANK[actor.roleCode] <= ROLE_RANK[target.roleCode]) {
    throw new ForbiddenException('Chỉ được quản lý nhân viên có vai trò thấp hơn');
  }
}

export function assertCanAssignRole(actor: AuthUser, roleCode: RoleCode) {
  if (ROLE_RANK[actor.roleCode] <= ROLE_RANK[roleCode]) {
    throw new ForbiddenException('Chỉ được gán vai trò thấp hơn mình');
  }
}

export function assertNotSelfRoleChange(actor: AuthUser, targetId: string) {
  if (actor.sub === targetId) {
    throw new ForbiddenException('Không được tự đổi vai trò');
  }
}
