import { Prisma, RoleCode, SelectionType } from '@prisma/client';

type Tx = Prisma.TransactionClient;

export type SampleKind = 'cafe' | 'tea';

export const TENANT_ROLES: { code: RoleCode; name: string }[] = [
  { code: 'OWNER', name: 'Chủ thương hiệu' },
  { code: 'CHAIN_MANAGER', name: 'Quản lý chuỗi' },
  { code: 'BRANCH_MANAGER', name: 'Quản lý chi nhánh' },
  { code: 'CASHIER', name: 'Thu ngân' },
  { code: 'BARISTA', name: 'Pha chế' },
  { code: 'WAREHOUSE', name: 'Thủ kho' },
  { code: 'ACCOUNTANT_HR', name: 'Kế toán & Nhân sự' },
];

const ROLE_PERMISSIONS: Partial<Record<RoleCode, string[]>> = {
  OWNER: ['*'],
  CHAIN_MANAGER: ['branch.manage', 'employee.manage', 'menu.manage', 'printer.manage', 'pos.menu'],
  BRANCH_MANAGER: ['branch.view', 'employee.manage', 'menu.manage', 'printer.manage', 'pos.menu'],
  CASHIER: ['pos.menu'],
  BARISTA: ['pos.menu'],
  WAREHOUSE: ['menu.view'],
  ACCOUNTANT_HR: ['employee.manage', 'menu.view', 'branch.view'],
};

export async function provisionRoles(tx: Tx, tenantId: string) {
  for (const role of TENANT_ROLES) {
    await tx.role.upsert({
      where: { tenantId_code: { tenantId, code: role.code } },
      update: {},
      create: { tenantId, ...role },
    });
  }
  for (const [roleCode, codes] of Object.entries(ROLE_PERMISSIONS) as [RoleCode, string[]][]) {
    for (const permissionCode of codes) {
      await tx.rolePermission.upsert({
        where: { tenantId_roleCode_permissionCode: { tenantId, roleCode, permissionCode } },
        update: {},
        create: { tenantId, roleCode, permissionCode },
      });
    }
  }
}

const REASONS = [
  { type: 'VOID', code: 'KHACH_DOI', name: 'Khách đổi ý', requiresApproval: true },
  { type: 'VOID', code: 'HET_NGUYEN_LIEU', name: 'Hết nguyên liệu', requiresApproval: true },
  { type: 'REFUND', code: 'SAI_MON', name: 'Sai món', requiresApproval: true },
  { type: 'REFUND', code: 'CHAT_LUONG', name: 'Chất lượng không đạt', requiresApproval: true },
  { type: 'DISCOUNT', code: 'KHACH_QUEN', name: 'Khách quen', requiresApproval: false },
];

const OPTION_GROUPS: {
  name: string;
  kind: 'OPTION' | 'TOPPING';
  selectionType: SelectionType;
  minSelect: number;
  maxSelect: number;
  isRequired: boolean;
  options: { name: string; priceDelta: number; isDefault?: boolean }[];
}[] = [
  {
    name: 'Mức đường', kind: 'OPTION', selectionType: 'SINGLE', minSelect: 1, maxSelect: 1, isRequired: true,
    options: [
      { name: '0%', priceDelta: 0 }, { name: '30%', priceDelta: 0 }, { name: '50%', priceDelta: 0, isDefault: true },
      { name: '70%', priceDelta: 0 }, { name: '100%', priceDelta: 0 },
    ],
  },
  {
    name: 'Mức đá', kind: 'OPTION', selectionType: 'SINGLE', minSelect: 1, maxSelect: 1, isRequired: true,
    options: [
      { name: 'Không đá', priceDelta: 0 }, { name: 'Ít đá', priceDelta: 0 },
      { name: 'Đá vừa', priceDelta: 0, isDefault: true }, { name: 'Đá nhiều', priceDelta: 0 },
    ],
  },
  {
    name: 'Topping', kind: 'TOPPING', selectionType: 'MULTI', minSelect: 0, maxSelect: 5, isRequired: false,
    options: [
      { name: 'Trân châu đen', priceDelta: 8000 }, { name: 'Trân châu trắng', priceDelta: 8000 },
      { name: 'Pudding trứng', priceDelta: 10000 }, { name: 'Thạch cà phê', priceDelta: 7000 },
      { name: 'Kem cheese', priceDelta: 12000 },
    ],
  },
];

const MENUS: Record<SampleKind, { category: string; items: { sku: string; name: string; prices: [number, number, number] }[] }[]> = {
  cafe: [
    { category: 'Cà phê', items: [
      { sku: 'CF-DEN', name: 'Cà phê đen', prices: [25000, 29000, 33000] },
      { sku: 'CF-SUA', name: 'Cà phê sữa', prices: [29000, 33000, 37000] },
      { sku: 'CF-BAC', name: 'Bạc xỉu', prices: [32000, 36000, 40000] },
    ] },
    { category: 'Đá xay', items: [
      { sku: 'DX-CF', name: 'Cà phê đá xay', prices: [39000, 45000, 49000] },
      { sku: 'DX-MC', name: 'Matcha đá xay', prices: [42000, 48000, 52000] },
    ] },
  ],
  tea: [
    { category: 'Trà sữa', items: [
      { sku: 'TS-TC', name: 'Trà sữa truyền thống', prices: [30000, 35000, 40000] },
      { sku: 'TS-MC', name: 'Trà sữa matcha', prices: [35000, 40000, 45000] },
    ] },
    { category: 'Trà trái cây', items: [
      { sku: 'TT-DAO', name: 'Trà đào cam sả', prices: [32000, 37000, 42000] },
      { sku: 'TT-VAI', name: 'Trà vải', prices: [32000, 37000, 42000] },
    ] },
  ],
};

const SIZES = ['S', 'M', 'L'] as const;

/**
 * FN-2009: idempotent sample data — only creates what is missing, never overwrites
 * names, prices or flags the tenant has already edited.
 */
export async function applySampleTemplate(tx: Tx, tenantId: string, kind: SampleKind) {
  const created = { reasonCodes: 0, optionGroups: 0, options: 0, categories: 0, items: 0 };
  const skipped = { reasonCodes: 0, optionGroups: 0, options: 0, categories: 0, items: 0 };

  for (const r of REASONS) {
    const existing = await tx.reasonCode.findUnique({
      where: { tenantId_type_code: { tenantId, type: r.type, code: r.code } },
    });
    if (existing) { skipped.reasonCodes++; continue; }
    await tx.reasonCode.create({ data: { tenantId, ...r } });
    created.reasonCodes++;
  }

  const groupIds: string[] = [];
  for (const g of OPTION_GROUPS) {
    let group = await tx.optionGroup.findFirst({ where: { tenantId, name: g.name } });
    if (group) skipped.optionGroups++;
    else {
      group = await tx.optionGroup.create({
        data: {
          tenantId, name: g.name, kind: g.kind, selectionType: g.selectionType,
          minSelect: g.minSelect, maxSelect: g.maxSelect, isRequired: g.isRequired,
        },
      });
      created.optionGroups++;
    }
    groupIds.push(group.id);
    for (const [i, opt] of g.options.entries()) {
      const exists = await tx.option.findFirst({ where: { tenantId, optionGroupId: group.id, name: opt.name } });
      if (exists) { skipped.options++; continue; }
      await tx.option.create({
        data: { tenantId, optionGroupId: group.id, name: opt.name, priceDelta: opt.priceDelta, isDefault: !!opt.isDefault, sortOrder: i },
      });
      created.options++;
    }
  }

  for (const [sort, cat] of MENUS[kind].entries()) {
    let category = await tx.category.findFirst({ where: { tenantId, name: cat.category } });
    if (category) skipped.categories++;
    else {
      category = await tx.category.create({ data: { tenantId, name: cat.category, sortOrder: sort } });
      created.categories++;
    }
    for (const item of cat.items) {
      const exists = await tx.menuItem.findUnique({ where: { tenantId_sku: { tenantId, sku: item.sku } } });
      if (exists) { skipped.items++; continue; }
      await tx.menuItem.create({
        data: {
          tenantId,
          categoryId: category.id,
          sku: item.sku,
          name: item.name,
          basePrice: item.prices[1],
          // No BOM yet for sample items; the owner enables stock tracking after defining recipes.
          trackStock: false,
          variants: {
            create: SIZES.map((name, i) => ({
              tenantId, name, price: item.prices[i], isDefault: name === 'M', sortOrder: i,
            })),
          },
          optionGroups: {
            create: groupIds.map((optionGroupId, i) => ({ tenantId, optionGroupId, sortOrder: i })),
          },
        },
      });
      created.items++;
    }
  }
  return { kind, created, skipped };
}
