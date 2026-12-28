import { ForbiddenException } from '@nestjs/common';
import { AiDraftType, RoleCode } from '@prisma/client';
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
    throw new ForbiddenException({
      code: 'AI_FORBIDDEN',
      message: 'Tài khoản nền tảng không dùng AI Copilot trên dữ liệu quán.',
    });
  }
  if (!COPILOT_ROLES.includes(user.roleCode)) {
    throw new ForbiddenException({
      code: 'AI_FORBIDDEN',
      message: 'Vai trò của bạn không được phép hỏi số liệu kinh doanh qua Trợ lý AI.',
    });
  }
}

export function assertBriefAccess(user: AuthUser) {
  if (user.roleCode === 'WAREHOUSE') {
    throw new ForbiddenException({ code: 'AI_FORBIDDEN', message: 'Thủ kho không xem bản tin vận hành/P&L.' });
  }
}

export function briefListBranchFilter(user: AuthUser): { branchId?: string | { in: string[] } } {
  assertBriefAccess(user);
  if (user.roleCode === 'BRANCH_MANAGER') {
    const scoped = scopedBranchIds(user);
    if (!scoped?.length) return { branchId: { in: [] } };
    return { branchId: { in: scoped } };
  }
  return {};
}

export function assertBriefBranch(user: AuthUser, branchId?: string | null) {
  assertBriefAccess(user);
  if (user.roleCode === 'BRANCH_MANAGER') {
    if (!branchId) {
      throw new ForbiddenException({ code: 'AI_FORBIDDEN', message: 'Quản lý chi nhánh chỉ tạo bản tin cho chi nhánh của mình.' });
    }
    assertBranchAccess(user, branchId);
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
  if (role === 'WAREHOUSE') return tool === 'inventory';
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

export function canApproveDraftType(user: AuthUser, draftType: AiDraftType, branchId?: string | null): boolean {
  if (branchId) {
    try {
      assertBranchAccess(user, branchId);
    } catch {
      return false;
    }
  }
  const role = user.roleCode;
  if (role === 'OWNER' || role === 'CHAIN_MANAGER') return true;
  if (draftType === 'PO' && role === 'WAREHOUSE') return Boolean(branchId);
  if (draftType === 'ROSTER' && role === 'ACCOUNTANT_HR') return true;
  if (role === 'BRANCH_MANAGER') {
    if (!branchId) return false;
    return draftType !== 'MESSAGE';
  }
  return false;
}

export function assertDraftApprove(user: AuthUser, draftType: AiDraftType, branchId?: string | null) {
  if (!canApproveDraftType(user, draftType, branchId)) {
    throw new ForbiddenException({ code: 'AI_DRAFT_FORBIDDEN', message: 'Bạn không có quyền duyệt đề xuất AI này.' });
  }
}

export function anomalyTypeVisible(user: AuthUser, alertType: string): boolean {
  if (user.roleCode === 'WAREHOUSE') return alertType === 'BOM_WASTE';
  return true;
}

export function draftsListWhere(user: AuthUser) {
  const scoped = scopedBranchIds(user);
  if (user.roleCode === 'BRANCH_MANAGER' || user.roleCode === 'WAREHOUSE') {
    if (!scoped?.length) return { branchId: { in: [] as string[] } };
    return { branchId: { in: scoped } };
  }
  return {};
}