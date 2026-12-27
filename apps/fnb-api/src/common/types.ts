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
export const INVENTORY_WRITE_ROLES: RoleCode[] = [
  'OWNER',
  'CHAIN_MANAGER',
  'BRANCH_MANAGER',
  'WAREHOUSE',
];
export const INVENTORY_APPROVE_ROLES: RoleCode[] = [
  'OWNER',
  'CHAIN_MANAGER',
  'BRANCH_MANAGER',
];
export const INVENTORY_VIEW_ROLES: RoleCode[] = [
  'OWNER',
  'CHAIN_MANAGER',
  'BRANCH_MANAGER',
  'WAREHOUSE',
  'ACCOUNTANT_HR',
];
export const COST_VIEW_ROLES: RoleCode[] = [
  'OWNER',
  'CHAIN_MANAGER',
  'BRANCH_MANAGER',
  'WAREHOUSE',
  'ACCOUNTANT_HR',
];
export const REPORT_VIEW_ROLES: RoleCode[] = [
  'OWNER',
  'CHAIN_MANAGER',
  'BRANCH_MANAGER',
  'ACCOUNTANT_HR',
];
export const AUDIT_VIEW_ROLES: RoleCode[] = [
  'OWNER',
  'CHAIN_MANAGER',
  'BRANCH_MANAGER',
  'ACCOUNTANT_HR',
];
export const DEVICE_WRITE_ROLES: RoleCode[] = ['OWNER', 'CHAIN_MANAGER', 'BRANCH_MANAGER'];
export const FINANCE_VIEW_ROLES: RoleCode[] = [
  'OWNER',
  'CHAIN_MANAGER',
  'BRANCH_MANAGER',
  'ACCOUNTANT_HR',
];
export const FINANCE_WRITE_ROLES: RoleCode[] = [
  'OWNER',
  'CHAIN_MANAGER',
  'BRANCH_MANAGER',
  'ACCOUNTANT_HR',
];
export const CHAIN_PNL_ROLES: RoleCode[] = ['OWNER', 'CHAIN_MANAGER', 'ACCOUNTANT_HR'];
export const SALARY_VIEW_ROLES: RoleCode[] = ['OWNER', 'ACCOUNTANT_HR'];
export const HRM_MANAGE_ROLES: RoleCode[] = ['OWNER', 'CHAIN_MANAGER', 'BRANCH_MANAGER', 'ACCOUNTANT_HR'];
export const HRM_APPROVE_ROLES: RoleCode[] = ['OWNER', 'CHAIN_MANAGER', 'BRANCH_MANAGER'];
