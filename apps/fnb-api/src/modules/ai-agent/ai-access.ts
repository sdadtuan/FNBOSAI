import { ForbiddenException } from '@nestjs/common';
import { RoleCode } from '@prisma/client';
import { AuthUser, CHAIN_PNL_ROLES } from '../../common/types';
import { assertBranchAccess, scopedBranchIds } from '../../common/branch-scope';

export type AiToolName =
  | 'revenue'
  | 'top_items'
  | 'cash'
  | 'inventory'
  | 'pnl'
  | 'food_cost'
  | 'labor_cost'
  | 'kpi'
  | 'menu_engineering';

const COPILOT_ROLES: RoleCode[] = ['OWNER', 'CHAIN_MANAGER', 'BRANCH_MANAGER', 'ACCOUNTANT_HR', 'WAREHOUSE'];

export function assertCopilotRole(user: AuthUser, isPlatformTenant: boolean) {
  if (isPlatformTenant) {
    throw new ForbiddenException({ code: 'AI_FORBIDDEN', message: 'Tài khoản nền tảng không dùng AI Copilot trên dữ liệu quán.' });
  }
  if (!COPILOT_ROLES.includes(user.roleCode)) {
    throw new ForbiddenException({
      code: 'AI_FORBIDDEN',
      message: 'Vai trò của bạn không được phép hỏi số liệu kinh doanh qua Trợ lý AI.',
    });
  }
}

export function resolveBranchScope(user: AuthUser, branchId?: string | null): string | undefined {
  if (branchId) {
    assertBranchAccess(user, branchId);
    return branchId;
  }
  const scoped = scopedBranchIds(user);
  if (scoped?.length === 1) return scoped[0];
  return undefined;
}

export function canUseTool(user: AuthUser, tool: AiToolName): boolean {
  const role = user.roleCode;
  if (tool === 'inventory') return ['OWNER', 'CHAIN_MANAGER', 'BRANCH_MANAGER', 'WAREHOUSE'].includes(role);
  if (tool === 'pnl' || tool === 'labor_cost') {
    return role === 'ACCOUNTANT_HR' || CHAIN_PNL_ROLES.includes(role);
  }
  if (tool === 'kpi' || tool === 'menu_engineering') {
    return ['OWNER', 'CHAIN_MANAGER', 'BRANCH_MANAGER', 'ACCOUNTANT_HR'].includes(role);
  }
  if (tool === 'food_cost') {
    return ['OWNER', 'CHAIN_MANAGER', 'BRANCH_MANAGER', 'ACCOUNTANT_HR'].includes(role);
  }
  return COPILOT_ROLES.includes(role);
}

export function assertTool(user: AuthUser, tool: AiToolName) {
  if (!canUseTool(user, tool)) {
    throw new ForbiddenException({
      code: 'AI_TOOL_FORBIDDEN',
      message: 'Bạn không có quyền xem loại số liệu này qua Trợ lý AI.',
    });
  }
}

export function canApproveDraft(role: RoleCode) {
  return ['OWNER', 'CHAIN_MANAGER', 'BRANCH_MANAGER'].includes(role);
}