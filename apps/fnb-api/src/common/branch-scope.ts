import { ForbiddenException } from '@nestjs/common';
import { ALL_BRANCH_ROLES, AuthUser } from './types';

export function assertBranchAccess(user: AuthUser, branchId: string) {
  if (ALL_BRANCH_ROLES.includes(user.roleCode)) {
    return;
  }
  if (!user.branchIds.includes(branchId)) {
    throw new ForbiddenException('Bạn không được thao tác trên chi nhánh này');
  }
}

export function scopedBranchIds(user: AuthUser): string[] | null {
  if (ALL_BRANCH_ROLES.includes(user.roleCode)) {
    return null;
  }
  return user.branchIds;
}
