import { PrismaClient, RoleCode, SelectionType, PrinterType, ConnectionType } from '@prisma/client';
import * as bcrypt from 'bcrypt';

const prisma = new PrismaClient();

const PASSWORD = 'Owner@123';

type SeedEmployee = {
  email: string;
  fullName: string;
  roleCode: RoleCode;
  pin: string;
  branchCodes: string[];
};

async function upsertTenant(code: string, name: string) {
  return prisma.tenant.upsert({
    where: { code },
    update: { name, status: 'ACTIVE' },
    create: { code, name, status: 'ACTIVE' },
  });
}

async function upsertBranch(
  tenantId: string,
  code: string,
  name: string,
  address: string,
) {
  return prisma.branch.upsert({
    where: { tenantId_code: { tenantId, code } },
    update: { name, address, status: 'ACTIVE' },
    create: { tenantId, code, name, address, status: 'ACTIVE' },
  });
}

async function seedRoles(tenantId: string) {
  const roles: { code: RoleCode; name: string }[] = [
    { code: 'SUPER_ADMIN', name: 'Quản trị nền tảng PTT' },
    { code: 'OWNER', name: 'Chủ thương hiệu' },
    { code: 'CHAIN_MANAGER', name: 'Quản lý chuỗi' },
    { code: 'BRANCH_MANAGER', name: 'Quản lý chi nhánh' },
    { code: 'CASHIER', name: 'Thu ngân' },
    { code: 'BARISTA', name: 'Pha chế' },
    { code: 'WAREHOUSE', name: 'Thủ kho' },
    { code: 'ACCOUNTANT_HR', name: 'Kế toán & Nhân sự' },
  ];
  for (const role of roles) {
    await prisma.role.upsert({
      where: { tenantId_code: { tenantId, code: role.code } },
      update: { name: role.name },
      create: { tenantId, code: role.code, name: role.name },
    });
  }

  const permissions: Record<RoleCode, string[]> = {
    SUPER_ADMIN: [],
    OWNER: ['*'],
    CHAIN_MANAGER: ['branch.manage', 'employee.manage', 'menu.manage', 'printer.manage', 'pos.menu'],
    BRANCH_MANAGER: ['branch.view', 'employee.manage', 'menu.manage', 'printer.manage', 'pos.menu'],
    CASHIER: ['pos.menu'],
    BARISTA: ['pos.menu'],
    WAREHOUSE: ['menu.view'],
    ACCOUNTANT_HR: ['employee.manage', 'menu.view', 'branch.view'],
  };

  for (const [roleCode, codes] of Object.entries(permissions) as [RoleCode, string[]][]) {
    for (const permissionCode of codes) {
      await prisma.rolePermission.upsert({
        where: {
          tenantId_roleCode_permissionCode: { tenantId, roleCode, permissionCode },
        },
        update: {},
        create: { tenantId, roleCode, permissionCode },
      });
    }
  }
}

async function seedEmployees(
  tenantId: string,
  branches: { id: string; code: string }[],
  employees: SeedEmployee[],
  passwordHash: string,
) {
  const branchByCode = Object.fromEntries(branches.map((b) => [b.code, b.id]));
  for (const emp of employees) {
    const pinHash = await bcrypt.hash(emp.pin, 10);
    const existing = await prisma.employee.findFirst({
      where: { tenantId, email: emp.email },
    });
    const record = existing
      ? await prisma.employee.update({
          where: { id: existing.id },
          data: {
            fullName: emp.fullName,
            passwordHash,
            pinHash,
            roleCode: emp.roleCode,
            isActive: true,
            pinFailedAttempts: 0,
            pinLockedUntil: null,
          },
        })
      : await prisma.employee.create({
          data: {
            tenantId,
            email: emp.email,
            fullName: emp.fullName,
            passwordHash,
            pinHash,
            roleCode: emp.roleCode,
            isActive: true,
          },
        });

    await prisma.employeeBranch.deleteMany({
      where: { tenantId, employeeId: record.id },
    });
    for (const code of emp.branchCodes) {
      await prisma.employeeBranch.create({
        data: {
          tenantId,
          employeeId: record.id,
          branchId: branchByCode[code],
        },
      });
    }
  }
}

async function seedMenu(
  tenantId: string,
  kind: 'cafe' | 'tea',
  branchIds: string[],
) {
  const sugar = await upsertOptionGroup(tenantId, 'Mức đường', 'SINGLE', 1, 1, true, [
    { name: '0%', priceDelta: 0 },
    { name: '30%', priceDelta: 0 },
    { name: '50%', priceDelta: 0, isDefault: true },
    { name: '70%', priceDelta: 0 },
    { name: '100%', priceDelta: 0 },
  ]);
  const ice = await upsertOptionGroup(tenantId, 'Mức đá', 'SINGLE', 1, 1, true, [
    { name: 'Không đá', priceDelta: 0 },
    { name: 'Ít đá', priceDelta: 0 },
    { name: 'Đá vừa', priceDelta: 0, isDefault: true },
    { name: 'Đá nhiều', priceDelta: 0 },
  ]);
  const topping = await upsertOptionGroup(tenantId, 'Topping', 'MULTI', 0, 5, false, [
    { name: 'Trân châu đen', priceDelta: 8000 },
    { name: 'Trân châu trắng', priceDelta: 8000 },
    { name: 'Pudding trứng', priceDelta: 10000 },
    { name: 'Thạch cà phê', priceDelta: 7000 },
    { name: 'Kem cheese', priceDelta: 12000 },
  ]);

  const categories =
    kind === 'cafe'
      ? [
          { name: 'Cà phê', items: [
            { sku: 'CF-DEN', name: 'Cà phê đen', prices: [25000, 29000, 33000] },
            { sku: 'CF-SUA', name: 'Cà phê sữa', prices: [29000, 33000, 37000] },
            { sku: 'CF-BAC', name: 'Bạc xỉu', prices: [32000, 36000, 40000] },
          ]},
          { name: 'Đá xay', items: [
            { sku: 'DX-CF', name: 'Cà phê đá xay', prices: [39000, 45000, 49000] },
            { sku: 'DX-MC', name: 'Matcha đá xay', prices: [42000, 48000, 52000] },
          ]},
        ]
      : [
          { name: 'Trà sữa', items: [
            { sku: 'TS-TC', name: 'Trà sữa truyền thống', prices: [30000, 35000, 40000] },
            { sku: 'TS-MC', name: 'Trà sữa matcha', prices: [35000, 40000, 45000] },
            { sku: 'TS-SC', name: 'Trà sữa socola', prices: [35000, 40000, 45000] },
          ]},
          { name: 'Trà trái cây', items: [
            { sku: 'TT-DAO', name: 'Trà đào cam sả', prices: [32000, 37000, 42000] },
            { sku: 'TT-VAI', name: 'Trà vải', prices: [32000, 37000, 42000] },
          ]},
        ];

  let sort = 0;
  const createdItems: { id: string; sku: string; variants: { id: string; name: string; price: number }[] }[] = [];

  for (const cat of categories) {
    const category = await prisma.category.upsert({
      where: { id: await findCategoryId(tenantId, cat.name) },
      update: { sortOrder: sort, isActive: true },
      create: { tenantId, name: cat.name, sortOrder: sort, isActive: true },
    }).catch(async () => {
      const existing = await prisma.category.findFirst({ where: { tenantId, name: cat.name } });
      if (existing) {
        return prisma.category.update({
          where: { id: existing.id },
          data: { sortOrder: sort, isActive: true },
        });
      }
      return prisma.category.create({
        data: { tenantId, name: cat.name, sortOrder: sort, isActive: true },
      });
    });
    sort += 1;

    for (const item of cat.items) {
      const menuItem = await prisma.menuItem.upsert({
        where: { tenantId_sku: { tenantId, sku: item.sku } },
        update: {
          name: item.name,
          categoryId: category.id,
          basePrice: item.prices[1],
          isActive: true,
        },
        create: {
          tenantId,
          categoryId: category.id,
          sku: item.sku,
          name: item.name,
          basePrice: item.prices[1],
          isActive: true,
        },
      });

      const sizes = ['S', 'M', 'L'] as const;
      const variants = [];
      for (let i = 0; i < sizes.length; i++) {
        const variant = await prisma.itemVariant.upsert({
          where: {
            tenantId_menuItemId_name: {
              tenantId,
              menuItemId: menuItem.id,
              name: sizes[i],
            },
          },
          update: { price: item.prices[i], isDefault: sizes[i] === 'M', sortOrder: i },
          create: {
            tenantId,
            menuItemId: menuItem.id,
            name: sizes[i],
            price: item.prices[i],
            isDefault: sizes[i] === 'M',
            sortOrder: i,
          },
        });
        variants.push(variant);
      }

      for (const [idx, group] of [sugar, ice, topping].entries()) {
        await prisma.menuItemOptionGroup.upsert({
          where: {
            menuItemId_optionGroupId: {
              menuItemId: menuItem.id,
              optionGroupId: group.id,
            },
          },
          update: { sortOrder: idx, tenantId },
          create: {
            tenantId,
            menuItemId: menuItem.id,
            optionGroupId: group.id,
            sortOrder: idx,
          },
        });
      }

      createdItems.push({
        id: menuItem.id,
        sku: item.sku,
        variants: variants.map((v) => ({ id: v.id, name: v.name, price: v.price })),
      });
    }
  }

  // Branch overrides: second branch has higher price; first item of first category sold out on branch 2
  const overrideItem = createdItems[0];
  const soldOutItem = createdItems[1];
  const branch2 = branchIds[1];
  const mVariant = overrideItem.variants.find((v) => v.name === 'M')!;

  await upsertBranchPrice({
    tenantId,
    branchId: branch2,
    menuItemId: overrideItem.id,
    variantId: mVariant.id,
    price: mVariant.price + 5000,
    isAvailable: true,
  });

  await upsertBranchPrice({
    tenantId,
    branchId: branch2,
    menuItemId: soldOutItem.id,
    variantId: null,
    price: null,
    isAvailable: false,
  });
}

async function findCategoryId(tenantId: string, name: string) {
  const existing = await prisma.category.findFirst({ where: { tenantId, name } });
  return existing?.id ?? '00000000-0000-0000-0000-000000000000';
}

async function upsertOptionGroup(
  tenantId: string,
  name: string,
  selectionType: SelectionType,
  minSelect: number,
  maxSelect: number,
  isRequired: boolean,
  options: { name: string; priceDelta: number; isDefault?: boolean }[],
) {
  let group = await prisma.optionGroup.findFirst({ where: { tenantId, name } });
  if (group) {
    group = await prisma.optionGroup.update({
      where: { id: group.id },
      data: { selectionType, minSelect, maxSelect, isRequired, kind: name === 'Topping' ? 'TOPPING' : 'OPTION' },
    });
  } else {
    group = await prisma.optionGroup.create({
      data: { tenantId, name, selectionType, minSelect, maxSelect, isRequired, kind: name === 'Topping' ? 'TOPPING' : 'OPTION' },
    });
  }

  for (const [i, opt] of options.entries()) {
    const existing = await prisma.option.findFirst({
      where: { tenantId, optionGroupId: group.id, name: opt.name },
    });
    if (existing) {
      await prisma.option.update({
        where: { id: existing.id },
        data: {
          priceDelta: opt.priceDelta,
          isDefault: !!opt.isDefault,
          isActive: true,
          sortOrder: i,
        },
      });
    } else {
      await prisma.option.create({
        data: {
          tenantId,
          optionGroupId: group.id,
          name: opt.name,
          priceDelta: opt.priceDelta,
          isDefault: !!opt.isDefault,
          sortOrder: i,
        },
      });
    }
  }
  return group;
}

async function upsertBranchPrice(data: {
  tenantId: string;
  branchId: string;
  menuItemId: string;
  variantId: string | null;
  price: number | null;
  isAvailable: boolean;
}) {
  const existing = await prisma.branchItemPrice.findFirst({
    where: {
      tenantId: data.tenantId,
      branchId: data.branchId,
      menuItemId: data.menuItemId,
      variantId: data.variantId,
    },
  });
  if (existing) {
    await prisma.branchItemPrice.update({
      where: { id: existing.id },
      data: { price: data.price, isAvailable: data.isAvailable },
    });
  } else {
    await prisma.branchItemPrice.create({ data });
  }
}

async function seedPrinters(tenantId: string, branchId: string, prefix: string) {
  const printers: {
    name: string;
    type: PrinterType;
    connectionType: ConnectionType;
    hostOrPath: string;
    port?: number;
  }[] = [
    { name: `${prefix} Bill`, type: 'RECEIPT', connectionType: 'LAN', hostOrPath: '192.168.10.21', port: 9100 },
    { name: `${prefix} Bar`, type: 'BAR', connectionType: 'LAN', hostOrPath: '192.168.10.22', port: 9100 },
    { name: `${prefix} Tem ly`, type: 'LABEL', connectionType: 'USB', hostOrPath: '/dev/usb/lp0' },
  ];
  for (const p of printers) {
    const existing = await prisma.printer.findFirst({
      where: { tenantId, branchId, name: p.name },
    });
    if (existing) {
      await prisma.printer.update({
        where: { id: existing.id },
        data: { ...p, isActive: true },
      });
    } else {
      await prisma.printer.create({
        data: { tenantId, branchId, ...p, isActive: true },
      });
    }
  }
}

async function seedReasons(tenantId: string) {
  const reasons = [
    { type: 'VOID', code: 'KHACH_DOI', name: 'Khách đổi ý', requiresApproval: true },
    { type: 'REFUND', code: 'SAI_MON', name: 'Sai món', requiresApproval: true },
    { type: 'DISCOUNT', code: 'KHACH_QUEN', name: 'Khách quen', requiresApproval: false },
  ];
  for (const r of reasons) {
    await prisma.reasonCode.upsert({
      where: { tenantId_type_code: { tenantId, type: r.type, code: r.code } },
      update: { name: r.name, isActive: true },
      create: { tenantId, ...r },
    });
  }
}

async function seedBranchSettings(tenantId: string, branchId: string) {
  await prisma.branchSetting.upsert({
    where: { tenantId_branchId: { tenantId, branchId } },
    update: {},
    create: { tenantId, branchId, vatPercent: 8, serviceFeePct: 0, roundingUnit: 1000 },
  });
}

async function seedOneTenant(opts: {
  code: string;
  name: string;
  kind: 'cafe' | 'tea';
  domain: string;
  pinBase: string;
  branches: { code: string; name: string; address: string }[];
}) {
  const tenant = await upsertTenant(opts.code, opts.name);
  await seedRoles(tenant.id);
  const branches = [];
  for (const b of opts.branches) {
    const branch = await upsertBranch(tenant.id, b.code, b.name, b.address);
    branches.push(branch);
    await seedBranchSettings(tenant.id, branch.id);
    await seedPrinters(tenant.id, branch.id, b.code);
  }
  await seedReasons(tenant.id);

  const passwordHash = await bcrypt.hash(PASSWORD, 10);
  const allCodes = opts.branches.map((b) => b.code);
  const first = opts.branches[0].code;
  const employees: SeedEmployee[] = [
    { email: `super@${opts.domain}`, fullName: 'Super Admin', roleCode: 'SUPER_ADMIN', pin: `${opts.pinBase}0000`, branchCodes: allCodes },
    { email: `owner@${opts.domain}`, fullName: 'Chủ thương hiệu', roleCode: 'OWNER', pin: `${opts.pinBase}0001`, branchCodes: allCodes },
    { email: `chain@${opts.domain}`, fullName: 'Quản lý chuỗi', roleCode: 'CHAIN_MANAGER', pin: `${opts.pinBase}0002`, branchCodes: allCodes },
    { email: `qlcn@${opts.domain}`, fullName: 'Quản lý chi nhánh', roleCode: 'BRANCH_MANAGER', pin: `${opts.pinBase}0003`, branchCodes: [first] },
    { email: `thungan@${opts.domain}`, fullName: 'Thu ngân', roleCode: 'CASHIER', pin: `${opts.pinBase}${opts.pinBase}${opts.pinBase}`, branchCodes: [first] },
    { email: `barista@${opts.domain}`, fullName: 'Pha chế', roleCode: 'BARISTA', pin: `${opts.pinBase}0005`, branchCodes: [first] },
    { email: `kho@${opts.domain}`, fullName: 'Thủ kho', roleCode: 'WAREHOUSE', pin: `${opts.pinBase}0006`, branchCodes: [first] },
    { email: `ketoan@${opts.domain}`, fullName: 'Kế toán nhân sự', roleCode: 'ACCOUNTANT_HR', pin: `${opts.pinBase}0007`, branchCodes: allCodes },
  ];
  await seedEmployees(tenant.id, branches, employees, passwordHash);
  await seedMenu(
    tenant.id,
    opts.kind,
    branches.map((b) => b.id),
  );
  await seedInventory(tenant.id, branches, opts.kind);
}

async function upsertIngredient(
  tenantId: string,
  sku: string,
  name: string,
  baseUnit: 'ML' | 'G' | 'PIECE',
  minQty: number,
) {
  return prisma.ingredient.upsert({
    where: { tenantId_sku: { tenantId, sku } },
    update: { name, minQty, isActive: true },
    create: { tenantId, sku, name, baseUnit, minQty, groupName: 'NVL' },
  });
}

async function seedInventory(
  tenantId: string,
  branches: { id: string; code: string }[],
  kind: 'cafe' | 'tea',
) {
  const coffee = await upsertIngredient(tenantId, 'CF-BOT', 'Cà phê bột', 'G', 500);
  const tea = await upsertIngredient(tenantId, 'TRA-DEN', 'Trà đen', 'ML', 2000);
  const milk = await upsertIngredient(tenantId, 'SUA-TUOI', 'Sữa tươi', 'ML', 2000);
  const sugar = await upsertIngredient(tenantId, 'DUONG', 'Đường nước', 'ML', 1000);
  const pearl = await upsertIngredient(tenantId, 'TC-DEN', 'Trân châu đen', 'G', 500);
  const pearlWhite = await upsertIngredient(tenantId, 'TC-TRANG', 'Trân châu trắng', 'G', 500);
  const pudding = await upsertIngredient(tenantId, 'PUDDING', 'Pudding trứng', 'G', 300);
  const jelly = await upsertIngredient(tenantId, 'THACH-CF', 'Thạch cà phê', 'G', 300);
  const cheese = await upsertIngredient(tenantId, 'KEM-CHEESE', 'Kem cheese', 'G', 300);
  const cup = await upsertIngredient(tenantId, 'LY-M', 'Ly dùng một lần', 'PIECE', 50);

  const convertible = [coffee, tea, milk, sugar, pearl, pearlWhite, pudding, jelly, cheese];
  for (const ing of convertible) {
    const units = [
      { name: 'Hộp', factorToBase: ing.baseUnit === 'PIECE' ? 24 : 1000 },
      { name: 'Bịch', factorToBase: ing.baseUnit === 'PIECE' ? 50 : 1000 },
      { name: 'Chai', factorToBase: ing.baseUnit === 'ML' ? 1000 : 500 },
      { name: 'Thùng', factorToBase: ing.baseUnit === 'G' ? 10000 : ing.baseUnit === 'ML' ? 12000 : 200 },
    ];
    for (const unit of units) {
      await prisma.ingredientUnit.upsert({
        where: { tenantId_ingredientId_name: { tenantId, ingredientId: ing.id, name: unit.name } },
        update: { factorToBase: unit.factorToBase },
        create: { tenantId, ingredientId: ing.id, name: unit.name, factorToBase: unit.factorToBase },
      });
    }
  }

  const items = await prisma.menuItem.findMany({
    where: { tenantId },
    include: { variants: true },
  });
  const toppingMap: Record<string, { id: string; qty: number }> = {
    'Trân châu đen': { id: pearl.id, qty: 30 },
    'Trân châu trắng': { id: pearlWhite.id, qty: 30 },
    'Pudding trứng': { id: pudding.id, qty: 40 },
    'Thạch cà phê': { id: jelly.id, qty: 35 },
    'Kem cheese': { id: cheese.id, qty: 25 },
  };
  const toppings = await prisma.option.findMany({
    where: { tenantId, optionGroup: { name: 'Topping' } },
  });

  for (const item of items) {
    for (const variant of item.variants) {
      const existing = await prisma.recipe.findFirst({
        where: { tenantId, menuItemId: item.id, variantId: variant.id, isActive: true },
      });
      if (existing) continue;
      const sizeMul = variant.name === 'S' ? 0.8 : variant.name === 'L' ? 1.2 : 1;
      const lines =
        kind === 'cafe'
          ? [
              { ingredientId: coffee.id, qtyBase: 18 * sizeMul },
              { ingredientId: milk.id, qtyBase: item.sku === 'CF-DEN' ? 0 : 80 * sizeMul },
              { ingredientId: sugar.id, qtyBase: 20 * sizeMul },
              { ingredientId: cup.id, qtyBase: 1 },
            ].filter((l) => l.qtyBase > 0)
          : [
              { ingredientId: tea.id, qtyBase: 150 * sizeMul },
              { ingredientId: milk.id, qtyBase: 50 * sizeMul },
              { ingredientId: sugar.id, qtyBase: 30 * sizeMul },
              { ingredientId: cup.id, qtyBase: 1 },
            ];
      await prisma.recipe.create({
        data: {
          tenantId,
          menuItemId: item.id,
          variantId: variant.id,
          version: 1,
          wastePct: 0,
          lines: { create: lines.map((l) => ({ tenantId, ...l })) },
        },
      });
    }
  }

  for (const topping of toppings) {
    const mapped = toppingMap[topping.name];
    if (!mapped) continue;
    const existingTop = await prisma.recipe.findFirst({
      where: { tenantId, optionId: topping.id, isActive: true },
    });
    if (!existingTop) {
      await prisma.recipe.create({
        data: {
          tenantId,
          optionId: topping.id,
          version: 1,
          lines: { create: [{ tenantId, ingredientId: mapped.id, qtyBase: mapped.qty }] },
        },
      });
    }
  }

  for (const branch of branches) {
    const warehouse = await prisma.warehouse.upsert({
      where: { tenantId_branchId_name: { tenantId, branchId: branch.id, name: `Kho ${branch.code}` } },
      update: { isDefault: true },
      create: { tenantId, branchId: branch.id, name: `Kho ${branch.code}`, isDefault: true },
    });
    const opening = [
      { ing: coffee, qty: 20000, cost: 0.25 },
      { ing: tea, qty: 50000, cost: 0.02 },
      { ing: milk, qty: 50000, cost: 0.03 },
      { ing: sugar, qty: 30000, cost: 0.015 },
      { ing: pearl, qty: 20000, cost: 0.04 },
      { ing: pearlWhite, qty: 15000, cost: 0.04 },
      { ing: pudding, qty: 10000, cost: 0.06 },
      { ing: jelly, qty: 10000, cost: 0.05 },
      { ing: cheese, qty: 10000, cost: 0.08 },
      { ing: cup, qty: 2000, cost: 800 },
    ];
    for (const row of opening) {
      await prisma.stockBalance.upsert({
        where: { warehouseId_ingredientId: { warehouseId: warehouse.id, ingredientId: row.ing.id } },
        update: {},
        create: {
          tenantId,
          warehouseId: warehouse.id,
          ingredientId: row.ing.id,
          qtyBase: row.qty,
          avgCost: row.cost,
        },
      });
      await prisma.stockThreshold.upsert({
        where: { warehouseId_ingredientId: { warehouseId: warehouse.id, ingredientId: row.ing.id } },
        update: { minQty: row.ing.minQty },
        create: {
          tenantId,
          warehouseId: warehouse.id,
          ingredientId: row.ing.id,
          minQty: row.ing.minQty,
        },
      });
    }
    const docNo = `OPEN-${branch.code}`;
    const existingDoc = await prisma.stockDoc.findFirst({ where: { tenantId, docNo } });
    if (!existingDoc) {
      await prisma.stockDoc.create({
        data: {
          tenantId,
          branchId: branch.id,
          warehouseId: warehouse.id,
          docNo,
          docType: 'RECEIPT',
          status: 'POSTED',
          supplierName: 'Tồn đầu kỳ seed',
          postedAt: new Date(),
          lines: {
            create: opening.map((row) => ({
              tenantId,
              ingredientId: row.ing.id,
              qtyBase: row.qty,
              unitCost: row.cost,
              amount: row.qty * row.cost,
            })),
          },
        },
      });
    }
  }
}

const PLANS = [
  {
    code: 'STARTER', name: 'Starter', priceMonthly: 299000, priceYearly: 2990000,
    maxBranches: 1, maxPosDevices: 2, featuresJson: ['POS', 'INVENTORY'], sortOrder: 1,
  },
  {
    code: 'PRO', name: 'Pro', priceMonthly: 699000, priceYearly: 6990000,
    maxBranches: 5, maxPosDevices: 10,
    featuresJson: ['POS', 'INVENTORY', 'FINANCE', 'HRM', 'BUSINESS', 'PROMOTIONS', 'TABLES_KDS'], sortOrder: 2,
  },
  {
    code: 'CHAIN', name: 'Chain', priceMonthly: 1499000, priceYearly: 14990000,
    maxBranches: null, maxPosDevices: null,
    featuresJson: ['POS', 'INVENTORY', 'FINANCE', 'HRM', 'BUSINESS', 'PROMOTIONS', 'AI_AGENT', 'TABLES_KDS'], sortOrder: 3,
  },
];

function vnMonthKey(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit' })
    .format(date)
    .slice(0, 7);
}

async function seedPlatform(passwordHash: string) {
  for (const plan of PLANS) {
    await prisma.saasPlan.upsert({ where: { code: plan.code }, update: {}, create: plan });
  }
  const platform = await prisma.tenant.upsert({
    where: { code: 'PTT_PLATFORM' },
    update: { isPlatform: true, status: 'ACTIVE' },
    create: { code: 'PTT_PLATFORM', name: 'PTT Platform', status: 'ACTIVE', isPlatform: true },
  });
  await prisma.role.upsert({
    where: { tenantId_code: { tenantId: platform.id, code: 'SUPER_ADMIN' } },
    update: {},
    create: { tenantId: platform.id, code: 'SUPER_ADMIN', name: 'Quản trị nền tảng PTT' },
  });
  const existing = await prisma.employee.findFirst({ where: { tenantId: platform.id, email: 'super@ptt.local' } });
  if (existing) {
    await prisma.employee.update({ where: { id: existing.id }, data: { passwordHash, isActive: true, roleCode: 'SUPER_ADMIN' } });
  } else {
    await prisma.employee.create({
      data: { tenantId: platform.id, email: 'super@ptt.local', fullName: 'PTT Super Admin', passwordHash, roleCode: 'SUPER_ADMIN' },
    });
  }
}

async function seedSubscription(tenantCode: string, planCode: string, cycle: 'MONTHLY' | 'YEARLY') {
  const tenant = await prisma.tenant.findUniqueOrThrow({ where: { code: tenantCode } });
  const current = await prisma.tenantSubscription.findFirst({ where: { tenantId: tenant.id, isCurrent: true } });
  if (current) return;
  const plan = await prisma.saasPlan.findUniqueOrThrow({ where: { code: planCode } });
  const startAt = new Date();
  const endAt = new Date(startAt);
  if (cycle === 'YEARLY') endAt.setUTCFullYear(endAt.getUTCFullYear() + 1);
  else endAt.setUTCMonth(endAt.getUTCMonth() + 1);
  const price = cycle === 'YEARLY' ? plan.priceYearly : plan.priceMonthly;
  const sub = await prisma.tenantSubscription.create({
    data: {
      tenantId: tenant.id, planId: plan.id, billingCycle: cycle, status: 'ACTIVE', price,
      startAt, endAt, graceDays: plan.graceDays, isCurrent: true, note: 'Seed dev',
    },
  });
  await prisma.saasInvoice.create({
    data: {
      tenantId: tenant.id, subscriptionId: sub.id, invoiceNo: `SEED-${tenantCode}-${startAt.getUTCFullYear()}`,
      periodStart: startAt, periodEnd: endAt, amount: price, status: 'PAID', paidAt: startAt, method: 'BANK_TRANSFER',
    },
  });
}

async function seedKpi(tenantCode: string, revenueTarget: number, ordersTarget: number) {
  const tenant = await prisma.tenant.findUniqueOrThrow({ where: { code: tenantCode } });
  const owner = await prisma.employee.findFirstOrThrow({ where: { tenantId: tenant.id, roleCode: 'OWNER' } });
  const branches = await prisma.branch.findMany({ where: { tenantId: tenant.id, status: 'ACTIVE' } });
  const periodKey = vnMonthKey();
  for (const branch of branches) {
    for (const [metric, targetValue] of [['REVENUE', revenueTarget], ['ORDERS', ordersTarget]] as const) {
      await prisma.kpiTarget.upsert({
        where: {
          tenantId_branchId_periodType_periodKey_metric: {
            tenantId: tenant.id, branchId: branch.id, periodType: 'MONTH', periodKey, metric,
          },
        },
        update: {},
        create: {
          tenantId: tenant.id, branchId: branch.id, periodType: 'MONTH', periodKey, metric,
          targetValue, createdById: owner.id,
        },
      });
    }
  }
}

/** Sample promotions are voucher-only or inactive so they never change totals of normal POS bills. */
async function seedPromotions(tenantCode: string, kind: 'cafe' | 'tea') {
  const tenant = await prisma.tenant.findUniqueOrThrow({ where: { code: tenantCode } });
  const tenantId = tenant.id;
  const owner = await prisma.employee.findFirstOrThrow({ where: { tenantId, roleCode: 'OWNER' } });
  const startAt = new Date();
  startAt.setUTCDate(startAt.getUTCDate() - 1);
  const endAt = new Date(startAt);
  endAt.setUTCFullYear(endAt.getUTCFullYear() + 1);
  const promos =
    kind === 'cafe'
      ? [
          { code: 'ALPHA_VC10', name: 'Voucher giảm 10% (tối đa 30k)', type: 'PERCENT' as const, value: 10, maxDiscount: 30000, requiresVoucher: true, isActive: true, voucher: 'ALPHA10OFF' },
          { code: 'ALPHA_HAPPY', name: 'Giờ vàng cà phê đồng giá 25k', type: 'FIXED_PRICE' as const, value: 25000, startTime: '14:00', endTime: '16:00', exclusive: true, priority: 10, isActive: false, categoryName: 'Cà phê' },
        ]
      : [
          { code: 'BETA_20K', name: 'Voucher giảm 20k bill từ 100k', type: 'AMOUNT' as const, value: 20000, minSubtotal: 100000, requiresVoucher: true, isActive: true, voucher: 'BETA20K' },
          { code: 'BETA_MUA2T1', name: 'Mua 2 tặng 1 trà sữa', type: 'BUY_X_GET_Y' as const, value: 0, buyQty: 2, getQty: 1, isActive: false, categoryName: 'Trà sữa' },
        ];
  for (const p of promos) {
    const exists = await prisma.promotion.findFirst({ where: { tenantId, code: p.code } });
    if (exists) continue;
    const category = 'categoryName' in p && p.categoryName
      ? await prisma.category.findFirst({ where: { tenantId, name: p.categoryName } })
      : null;
    const promo = await prisma.promotion.create({
      data: {
        tenantId, code: p.code, name: p.name, type: p.type, value: p.value,
        priority: 'priority' in p ? p.priority : 0,
        exclusive: 'exclusive' in p ? p.exclusive : false,
        requiresVoucher: 'requiresVoucher' in p ? p.requiresVoucher : false,
        minSubtotal: 'minSubtotal' in p ? p.minSubtotal : 0,
        maxDiscount: 'maxDiscount' in p ? p.maxDiscount : null,
        buyQty: 'buyQty' in p ? p.buyQty : null,
        getQty: 'getQty' in p ? p.getQty : null,
        startTime: 'startTime' in p ? p.startTime : null,
        endTime: 'endTime' in p ? p.endTime : null,
        startAt, endAt, isActive: p.isActive, createdById: owner.id,
        rules: category ? { create: [{ tenantId, categoryId: category.id }] } : undefined,
      },
    });
    if ('voucher' in p && p.voucher) {
      await prisma.voucher.create({
        data: { tenantId, promotionId: promo.id, code: p.voucher, batchNo: 'SEED', maxUses: 1000, expiresAt: endAt },
      });
    }
  }
  const comboCode = kind === 'cafe' ? 'CB_SANG' : 'CB_DOI';
  if (!(await prisma.combo.findFirst({ where: { tenantId, code: comboCode } }))) {
    const skus = kind === 'cafe' ? ['CF-SUA', 'CF-BAC'] : ['TS-TC', 'TS-TC'];
    const items = [];
    for (const sku of skus) {
      const item = await prisma.menuItem.findUniqueOrThrow({
        where: { tenantId_sku: { tenantId, sku } },
        include: { variants: true },
      });
      items.push({ menuItemId: item.id, variantId: item.variants.find((v) => v.name === 'M')?.id ?? null });
    }
    await prisma.combo.create({
      data: {
        tenantId, code: comboCode,
        name: kind === 'cafe' ? 'Combo sáng: Cà phê sữa + Bạc xỉu' : 'Combo đôi trà sữa',
        price: 60000,
        items: { create: items.map((i, idx) => ({ tenantId, ...i, qty: 1, sortOrder: idx })) },
      },
    });
  }
}

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Seed mẫu bị chặn trên production. Không tạo mật khẩu/PIN mẫu.');
  }
  await seedOneTenant({
    code: 'CAFE_ALPHA',
    name: 'Cafe Alpha',
    kind: 'cafe',
    domain: 'cafe-alpha.local',
    pinBase: '11',
    branches: [
      { code: 'Q1', name: 'Alpha Quận 1', address: '12 Nguyễn Huệ, Q1, TP.HCM' },
      { code: 'Q3', name: 'Alpha Quận 3', address: '88 Võ Văn Tần, Q3, TP.HCM' },
    ],
  });
  await seedOneTenant({
    code: 'TEA_BETA',
    name: 'Tea Beta',
    kind: 'tea',
    domain: 'tea-beta.local',
    pinBase: '22',
    branches: [
      { code: 'TB1', name: 'Beta Nguyễn Trãi', address: '21 Nguyễn Trãi, Q1, TP.HCM' },
      { code: 'TB2', name: 'Beta Phú Nhuận', address: '45 Phan Xích Long, Phú Nhuận, TP.HCM' },
    ],
  });
  await seedPlatform(await bcrypt.hash(PASSWORD, 10));
  await seedSubscription('CAFE_ALPHA', 'CHAIN', 'YEARLY');
  await seedSubscription('TEA_BETA', 'PRO', 'YEARLY');
  await seedKpi('CAFE_ALPHA', 150_000_000, 3000);
  await seedKpi('TEA_BETA', 120_000_000, 2500);
  await seedPromotions('CAFE_ALPHA', 'cafe');
  await seedPromotions('TEA_BETA', 'tea');
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
