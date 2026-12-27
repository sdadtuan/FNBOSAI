import { RoleCode } from '@prisma/client';

export type AuthUser = {
  sub: string;
  tenantId: string;
  roleCode: RoleCode;
  branchIds: string[];
};

export const ALL_BRANCH_ROLES: RoleCode[] = ['OWNER', 'CHAIN_MANAGER'];

export const MENU_WRITE_ROLES: RoleCode[] = ['OWNER', 'CHAIN_MANAGER', 'BRANCH_MANAGER'];
export const BRANCH_WRITE_ROLES: RoleCode[] = ['OWNER', 'CHAIN_MANAGER'];
export const EMPLOYEE_WRITE_ROLES: RoleCode[] = [
  'OWNER',
  'CHAIN_MANAGER',
  'BRANCH_MANAGER',
  'ACCOUNTANT_HR',
];
export const PRINTER_WRITE_ROLES: RoleCode[] = ['OWNER', 'CHAIN_MANAGER', 'BRANCH_MANAGER'];
export const POS_MENU_ROLES: RoleCode[] = [
  'OWNER',
  'CHAIN_MANAGER',
  'BRANCH_MANAGER',
  'CASHIER',
  'BARISTA',
];
export const POS_SELL_ROLES: RoleCode[] = [
  'OWNER',
  'CHAIN_MANAGER',
  'BRANCH_MANAGER',
  'CASHIER',
];
export const SHIFT_APPROVE_ROLES: RoleCode[] = [
  'OWNER',
  'CHAIN_MANAGER',
  'BRANCH_MANAGER',
];
export const CASHIER_DISCOUNT_LIMIT_PCT = 10;
