/* eslint-disable no-console */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { randomBytes, randomUUID } from 'crypto';
import * as fs from 'fs';
import * as bcrypt from 'bcrypt';
import { RoleCode } from '@prisma/client';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { OrdersService } from '../src/modules/pos/orders/orders.service';
import { ShiftsService } from '../src/modules/pos/shifts/shifts.service';
import { TablesKdsService } from '../src/modules/tables-kds/tables-kds.service';
import { MenuService } from '../src/modules/pos/menu/menu.service';
import { InventoryService } from '../src/modules/inventory/inventory.service';
import { BranchesService } from '../src/modules/core/branches/branches.service';
import { FinanceService } from '../src/modules/finance/finance.service';
import { HrmService } from '../src/modules/hrm/hrm.service';
import { toNumber } from '../src/common/money';
import {
  CREDS_PATH,
  DEMO_CODE,
  DemoFlags,
  RNG_SEED,
  authUser,
  businessDaysBack,
  deleteDemoTenant,
  mulberry32,
  parseArgs,
  pickWeightedHour,
  validateRevenue,
  zonedDate,
} from './seed-demo-lib';

process.env.PRINT_SIMULATOR ||= '1';
process.env.PRINT_BRIDGE_TOKEN ||= 'demo-seed-print-bridge';
if (!process.env.JWT_SECRET) process.env.JWT_SECRET = 'demo-seed-jwt-local-only';

type Ctx = {
  prisma: PrismaService;
  orders: OrdersService;
  shifts: ShiftsService;
  tables: TablesKdsService;
  menu: MenuService;
  inventory: InventoryService;
  branches: BranchesService;
  finance: FinanceService;
  hrm: HrmService;
  rng: () => number;
  flags: DemoFlags;
  stats: Record<string, number>;
  defaultOptionIds: string[];
};

type DemoEmp = {
  id: string;
  tenantId: string;
  email: string;
  roleCode: RoleCode;
  branchIds: string[];
  pin: string;
};

function bump(stats: Record<string, number>, key: string, n = 1) {
  stats[key] = (stats[key] ?? 0) + n;
}

function strongPassword() {
  return randomBytes(18).toString('base64url').slice(0, 24);
}

async function dryRunPlan(flags: DemoFlags) {
  const branches = 2;
  const ordersPerDay = 65;
  console.log(
    JSON.stringify({
      mode: 'dry-run',
      days: flags.days,
      branches,
      estimatedOrders: flags.days * branches * ordersPerDay,
      tables: branches * 12,
      menuItems: 25,
      ingredients: 30,
      employees: 11,
    }),
  );
}

async function bootstrapTenant(ctx: Ctx) {
  const { prisma } = ctx;
  const plan = await prisma.saasPlan.findFirstOrThrow({ where: { code: 'CHAIN' } });
  const tenant = await prisma.tenant.create({
    data: { code: DEMO_CODE, name: 'Cà phê Demo PTT', status: 'ACTIVE', timezone: 'Asia/Ho_Chi_Minh' },
  });
  bump(ctx.stats, 'tenants');

  const roles: RoleCode[] = [
    'OWNER',
    'CHAIN_MANAGER',
    'BRANCH_MANAGER',
    'CASHIER',
    'BARISTA',
    'WAREHOUSE',
    'ACCOUNTANT_HR',
  ];
  for (const code of roles) {
    await prisma.role.create({ data: { tenantId: tenant.id, code, name: code } });
  }

  const b1 = await prisma.branch.create({
    data: {
      tenantId: tenant.id,
      code: 'Q1',
      name: '[DEMO] Chi nhánh Q1',
      address: '1 Nguyễn Huệ, Q1, TP.HCM',
      status: 'ACTIVE',
      businessDayCutoff: '04:00',
    },
  });
  const b2 = await prisma.branch.create({
    data: {
      tenantId: tenant.id,
      code: 'Q3',
      name: '[DEMO] Chi nhánh Q3',
      address: '88 Võ Văn Tần, Q3, TP.HCM',
      status: 'ACTIVE',
      businessDayCutoff: '04:00',
    },
  });
  bump(ctx.stats, 'branches', 2);

  for (const branch of [b1, b2]) {
    await prisma.branchSetting.create({ data: { tenantId: tenant.id, branchId: branch.id } });
    await prisma.warehouse.create({
      data: { tenantId: tenant.id, branchId: branch.id, name: `[DEMO] Kho ${branch.code}`, isDefault: true },
    });
    bump(ctx.stats, 'warehouses');
  }

  await prisma.tenantSubscription.create({
    data: {
      tenantId: tenant.id,
      planId: plan.id,
      billingCycle: 'YEARLY',
      status: 'ACTIVE',
      price: toNumber(plan.priceYearly),
      startAt: new Date(),
      endAt: new Date(Date.now() + 365 * 86400000),
      isCurrent: true,
      graceDays: plan.graceDays,
      note: '[DEMO] seed',
    },
  });
  await prisma.featureFlag.createMany({
    data: ['FINANCE', 'HRM', 'AI_AGENT', 'TABLES_KDS', 'BUSINESS', 'INVENTORY', 'PROMOTIONS'].map((code) => ({
      tenantId: tenant.id,
      featureCode: code,
      enabled: true,
    })),
  });

  const credLines: string[] = [`# DEMO_FNB credentials — ${new Date().toISOString()}`, `tenantCode=${DEMO_CODE}`, ''];
  const employees: DemoEmp[] = [];
  const specs: Array<{ email: string; fullName: string; role: RoleCode; branches: string[]; pin: string }> = [
    { email: 'owner@demo-fnb.ptt.local', fullName: '[DEMO] Chủ thương hiệu', role: 'OWNER', branches: [b1.id, b2.id], pin: '990001' },
    { email: 'chain@demo-fnb.ptt.local', fullName: '[DEMO] QL chuỗi', role: 'CHAIN_MANAGER', branches: [b1.id, b2.id], pin: '990002' },
    { email: 'qlcn-q1@demo-fnb.ptt.local', fullName: '[DEMO] QL Q1', role: 'BRANCH_MANAGER', branches: [b1.id], pin: '990003' },
    { email: 'qlcn-q3@demo-fnb.ptt.local', fullName: '[DEMO] QL Q3', role: 'BRANCH_MANAGER', branches: [b2.id], pin: '990004' },
    { email: 'cashier-q1@demo-fnb.ptt.local', fullName: '[DEMO] Thu ngân Q1', role: 'CASHIER', branches: [b1.id], pin: '990005' },
    { email: 'cashier-q3@demo-fnb.ptt.local', fullName: '[DEMO] Thu ngân Q3', role: 'CASHIER', branches: [b2.id], pin: '990006' },
    { email: 'barista-q1@demo-fnb.ptt.local', fullName: '[DEMO] Pha chế Q1', role: 'BARISTA', branches: [b1.id], pin: '990007' },
    { email: 'bep-q3@demo-fnb.ptt.local', fullName: '[DEMO] Bếp bánh Q3', role: 'BARISTA', branches: [b2.id], pin: '990008' },
    { email: 'kho@demo-fnb.ptt.local', fullName: '[DEMO] Thủ kho', role: 'WAREHOUSE', branches: [b1.id, b2.id], pin: '990009' },
    { email: 'ketoan@demo-fnb.ptt.local', fullName: '[DEMO] Kế toán HR', role: 'ACCOUNTANT_HR', branches: [b1.id, b2.id], pin: '990010' },
  ];
  for (const s of specs) {
    const password = strongPassword();
    const passwordHash = await bcrypt.hash(password, 10);
    const pinHash = await bcrypt.hash(s.pin, 10);
    const emp = await prisma.employee.create({
      data: {
        tenantId: tenant.id,
        email: s.email,
        fullName: s.fullName,
        passwordHash,
        pinHash,
        roleCode: s.role,
        isActive: true,
      },
    });
    for (const branchId of s.branches) {
      await prisma.employeeBranch.create({ data: { tenantId: tenant.id, employeeId: emp.id, branchId } });
    }
    await prisma.employeeProfile.create({
      data: {
        tenantId: tenant.id,
        employeeId: emp.id,
        contractType: 'FULL_TIME',
        payType: 'HOURLY',
        hourlyRate: 35000,
        monthlyRate: 0,
        shiftRate: 0,
        allowance: 500000,
        qrToken: randomBytes(16).toString('hex'),
      },
    });
    employees.push({
      id: emp.id,
      tenantId: tenant.id,
      email: s.email,
      roleCode: s.role,
      branchIds: s.branches,
      pin: s.pin,
    });
    credLines.push(`${s.email}\tpassword=${password}\tpin=${s.pin}`);
    bump(ctx.stats, 'employees');
  }
  fs.mkdirSync('/Users/quoctuan/Documents/fnbosai-backups', { recursive: true });
  fs.writeFileSync(CREDS_PATH, credLines.join('\n') + '\n', { mode: 0o600 });

  const owner = employees.find((e) => e.roleCode === 'OWNER')!;
  const ownerUser = authUser(owner, owner.branchIds);

  for (const branch of [b1, b2]) {
    await ctx.branches.updatePosSettings(ownerUser, branch.id, 'POSTPAID');
    await ctx.tables.createStation(ownerUser, {
      branchId: branch.id,
      code: 'BAR',
      name: '[DEMO] Pha chế',
      sortOrder: 0,
    });
    await ctx.tables.createStation(ownerUser, {
      branchId: branch.id,
      code: 'BAKE',
      name: '[DEMO] Bếp bánh',
      sortOrder: 1,
    });
    bump(ctx.stats, 'kitchen_stations', 2);
    const areas = [];
    for (const [i, areaName] of ['[DEMO] Tầng trệt', '[DEMO] Lầu 1'].entries()) {
      areas.push(
        await ctx.tables.createArea(ownerUser, {
          branchId: branch.id,
          code: `A${i + 1}`,
          name: areaName,
        }),
      );
      bump(ctx.stats, 'areas');
    }
    let tableNo = 1;
    for (const area of areas) {
      for (let t = 0; t < 6; t++) {
        await ctx.tables.createTable(ownerUser, {
          branchId: branch.id,
          areaId: area.id,
          code: `${branch.code}-T${String(tableNo).padStart(2, '0')}`,
          name: `[DEMO] Bàn ${tableNo}`,
          seats: 4,
        });
        tableNo++;
        bump(ctx.stats, 'tables');
      }
    }
    await prisma.printer.create({
      data: {
        tenantId: tenant.id,
        branchId: branch.id,
        name: `[DEMO] Máy in ${branch.code}`,
        type: 'RECEIPT',
        connectionType: 'USB',
        hostOrPath: '[DEMO] simulator',
      },
    });
    bump(ctx.stats, 'printers');
  }

  return { tenant, branches: [b1, b2], employees, ownerUser };
}

async function seedMenuAndStock(ctx: Ctx, tenantId: string, branchIds: string[], ownerUser: ReturnType<typeof authUser>) {
  const { prisma } = ctx;
  const categories = [
    { name: '[DEMO] Cà phê', items: ['CF-DEN', 'CF-SUA', 'CF-BAC', 'CF-NUONG', 'CF-MUOI'] },
    { name: '[DEMO] Trà sữa', items: ['TS-TC', 'TS-TR', 'TS-MC', 'TS-CHOC', 'TS-OAT'] },
    { name: '[DEMO] Trà trái cây', items: ['TT-DAO', 'TT-VAI', 'TT-XOAI', 'TT-CHANH', 'TT-DUA'] },
    { name: '[DEMO] Đá xay', items: ['DX-CF', 'DX-MC', 'DX-SOC', 'DX-DUA', 'DX-MATCHA'] },
    { name: '[DEMO] Bánh', items: ['BK-SC', 'BK-CRO', 'BK-TIR', 'BK-CHZ', 'BK-MUF'] },
  ];
  const prices = [25000, 32000, 39000, 45000, 55000, 69000];
  const itemRows: { id: string; variantId: string; stationCode: string }[] = [];

  const stations = await prisma.kitchenStation.findMany({ where: { tenantId } });
  const stationByBranchCode = (branchId: string, code: string) =>
    stations.find((s) => s.branchId === branchId && s.code === code)!.id;

  const sugar = await prisma.optionGroup.create({
    data: { tenantId, name: '[DEMO] Mức đường', selectionType: 'SINGLE', kind: 'OPTION', minSelect: 1, maxSelect: 1 },
  });
  const ice = await prisma.optionGroup.create({
    data: { tenantId, name: '[DEMO] Mức đá', selectionType: 'SINGLE', kind: 'OPTION', minSelect: 1, maxSelect: 1 },
  });
  const topping = await prisma.optionGroup.create({
    data: { tenantId, name: '[DEMO] Topping', selectionType: 'MULTI', kind: 'TOPPING', minSelect: 0, maxSelect: 3 },
  });
  for (const name of ['50%', '100%', '0%']) {
    await prisma.option.create({ data: { tenantId, optionGroupId: sugar.id, name, priceDelta: 0, sortOrder: 0 } });
  }
  for (const name of ['Đá vừa', 'Ít đá', 'Không đá']) {
    await prisma.option.create({ data: { tenantId, optionGroupId: ice.id, name, priceDelta: 0, sortOrder: 0 } });
  }
  const defaultSugarId = (await prisma.option.findFirstOrThrow({ where: { tenantId, optionGroupId: sugar.id, name: '100%' } }))
    .id;
  const defaultIceId = (await prisma.option.findFirstOrThrow({ where: { tenantId, optionGroupId: ice.id, name: 'Đá vừa' } })).id;
  const defaultOptionIds = [defaultSugarId, defaultIceId];
  const pearl = await prisma.ingredient.create({
    data: { tenantId, sku: 'DEMO-TC', name: '[DEMO] Trân châu', baseUnit: 'G', minQty: 2000, groupName: 'NVL' },
  });
  await prisma.option.create({
    data: { tenantId, optionGroupId: topping.id, name: '[DEMO] Trân châu', priceDelta: 5000, sortOrder: 0 },
  });

  const ingredients = [];
  for (let i = 1; i <= 30; i++) {
    const ing = await prisma.ingredient.create({
      data: {
        tenantId,
        sku: `DEMO-NVL-${String(i).padStart(2, '0')}`,
        name: `[DEMO] NVL ${i}`,
        baseUnit: i % 3 === 0 ? 'PIECE' : i % 2 ? 'ML' : 'G',
        minQty: 1000 + i * 100,
        groupName: 'NVL',
      },
    });
    ingredients.push(ing);
    bump(ctx.stats, 'ingredients');
  }

  let skuIdx = 0;
  for (const cat of categories) {
    const category = await ctx.menu.createCategory(ownerUser, { name: cat.name, sortOrder: skuIdx });
    bump(ctx.stats, 'categories');
    for (const sku of cat.items) {
      const basePrice = prices[skuIdx % prices.length];
      const stationCode = cat.name.includes('Bánh') ? 'BAKE' : 'BAR';
      const item = await ctx.menu.createItem(ownerUser, {
        categoryId: category.id,
        sku: `D-${sku}`,
        name: `[DEMO] ${sku}`,
        basePrice,
        variants: [
          { name: 'M', price: basePrice, isDefault: true, sortOrder: 0 },
          { name: 'L', price: basePrice + 5000, sortOrder: 1 },
        ],
        optionGroupIds: [sugar.id, ice.id, topping.id],
      });
      const variant = await prisma.itemVariant.findFirstOrThrow({ where: { menuItemId: item.id, name: 'M' } });
      await prisma.menuItem.update({
        where: { id: item.id },
        data: { stationId: stationByBranchCode(branchIds[0], stationCode) },
      });
      for (const branchId of branchIds) {
        await prisma.branchItemPrice.createMany({
          data: [
            { tenantId, branchId, menuItemId: item.id, variantId: variant.id, price: basePrice, isAvailable: true },
            {
              tenantId,
              branchId,
              menuItemId: item.id,
              variantId: (await prisma.itemVariant.findFirstOrThrow({ where: { menuItemId: item.id, name: 'L' } })).id,
              price: basePrice + 5000,
              isAvailable: true,
            },
          ],
        });
      }
      const coffee = ingredients[0];
      const cup = ingredients[ingredients.length - 1];
      const bomLines = [
        { tenantId, ingredientId: coffee.id, qtyBase: 20 },
        { tenantId, ingredientId: cup.id, qtyBase: 1 },
      ];
      const variants = await prisma.itemVariant.findMany({ where: { menuItemId: item.id } });
      for (const v of variants) {
        await prisma.recipe.create({
          data: {
            tenantId,
            menuItemId: item.id,
            variantId: v.id,
            version: 1,
            lines: { create: bomLines },
          },
        });
      }
      await prisma.recipe.create({
        data: {
          tenantId,
          optionId: (await prisma.option.findFirstOrThrow({ where: { tenantId, optionGroupId: topping.id } })).id,
          version: 1,
          lines: { create: [{ tenantId, ingredientId: pearl.id, qtyBase: 30 }] },
        },
      });
      itemRows.push({ id: item.id, variantId: variant.id, stationCode });
      bump(ctx.stats, 'menu_items');
      skuIdx++;
    }
  }

  const whOwner = ownerUser;
  const suppliers = await Promise.all([
    prisma.supplier.create({ data: { tenantId, name: '[DEMO] NCC Alpha', phone: '0901000001' } }),
    prisma.supplier.create({ data: { tenantId, name: '[DEMO] NCC Beta', phone: '0901000002' } }),
  ]);
  bump(ctx.stats, 'suppliers', 2);

  for (const branchId of branchIds) {
    const lines = ingredients.slice(0, 12).map((ing, i) => ({
      ingredientId: ing.id,
      qty: 50 + i * 5,
      unitName: ing.baseUnit,
      unitCost: 1000 + i * 100,
    }));
    await ctx.inventory.receive(whOwner, {
      branchId,
      supplierName: suppliers[0].name,
      supplierId: suppliers[0].id,
      docNo: `DEMO-OPEN-${branchId.slice(0, 4)}`,
      idempotencyKey: `demo-open-${branchId}`,
      lines,
    });
    bump(ctx.stats, 'stock_receipts');
    for (let r = 1; r <= 2; r++) {
      await ctx.inventory.receive(whOwner, {
        branchId,
        supplierName: suppliers[r % 2].name,
        supplierId: suppliers[r % 2].id,
        docNo: `DEMO-R${r}-${branchId.slice(0, 4)}`,
        idempotencyKey: `demo-r${r}-${branchId}`,
        lines: lines.slice(0, 5),
      });
      bump(ctx.stats, 'stock_receipts');
    }
  }

  const soldOutItems = itemRows.slice(0, 2);
  for (const branchId of branchIds) {
    for (const it of soldOutItems) {
      await ctx.tables.markSoldOut(whOwner, it.id, branchId, '[DEMO] Hết hàng');
    }
  }

  // Low stock on 3 ingredients
  for (const ing of ingredients.slice(25, 28)) {
    for (const branchId of branchIds) {
      const wh = await prisma.warehouse.findFirstOrThrow({ where: { tenantId, branchId } });
      await prisma.stockBalance.updateMany({
        where: { tenantId, warehouseId: wh.id, ingredientId: ing.id },
        data: { qtyBase: Number(ing.minQty) * 0.2 },
      });
    }
  }

  return { itemRows, defaultOptionIds };
}

async function payOpenOrder(
  ctx: Ctx,
  user: ReturnType<typeof authUser>,
  orderId: string,
  occurredAt: Date,
  method: 'CASH' | 'BANK_QR' | 'CARD' = 'CASH',
) {
  const order = await ctx.orders.get(user, orderId);
  const grand = toNumber(order.grandTotal);
  await ctx.orders.pay(user, orderId, {
    idempotencyKey: randomUUID(),
    occurredAt: occurredAt.toISOString(),
    payments: [{ method, amount: grand, tendered: grand }],
  });
  bump(ctx.stats, 'orders_paid');
}

async function addLineAndPay(
  ctx: Ctx,
  user: ReturnType<typeof authUser>,
  orderId: string,
  menuItemId: string,
  variantId: string,
  occurredAt: Date,
  method: 'CASH' | 'BANK_QR' | 'CARD' = 'CASH',
) {
  await ctx.orders.addLine(user, orderId, { menuItemId, variantId, optionIds: ctx.defaultOptionIds, qty: 1 });
  await payOpenOrder(ctx, user, orderId, occurredAt, method);
}

async function simulateHistory(
  ctx: Ctx,
  tenantId: string,
  branches: { id: string; code: string }[],
  employees: DemoEmp[],
  item: { id: string; variantId: string },
  flags: DemoFlags,
) {
  const days = businessDaysBack(flags.days).slice(0, -1);
  let splitLeft = 2;
  let mergeLeft = 1;

  for (const day of days) {
    for (const branch of branches) {
      const cashier = employees.find((e) => e.roleCode === 'CASHIER' && e.branchIds.includes(branch.id))!;
      const manager = employees.find((e) => e.roleCode === 'BRANCH_MANAGER' && e.branchIds.includes(branch.id))!;
      const user = authUser(cashier, cashier.branchIds);

      const openAt = zonedDate(day, 6, 30);
      const shift = await ctx.shifts.open(user, branch.id, 500_000);
      await ctx.prisma.shift.update({ where: { id: shift.id }, data: { openedAt: openAt } });
      bump(ctx.stats, 'shifts');

      const orderCount = 40 + Math.floor(ctx.rng() * 51);
      for (let i = 0; i < orderCount; i++) {
        const hour = pickWeightedHour(ctx.rng);
        const minute = Math.floor(ctx.rng() * 60);
        const at = zonedDate(day, hour, minute);
        const prepaid = ctx.rng() < 0.5;
        if (prepaid) {
          const created = await ctx.orders.create(user, {
            branchId: branch.id,
            orderType: 'TAKEAWAY',
            clientOrderId: randomUUID(),
            idempotencyKey: randomUUID(),
          });
          const createdId = (created as { id: string }).id;
          await ctx.prisma.order.update({ where: { id: createdId }, data: { createdAt: at } });
          await addLineAndPay(ctx, user, createdId, item.id, item.variantId, at, pickPay(ctx.rng));
        } else {
          const table = await ctx.prisma.diningTable.findFirst({
            where: { tenantId, branchId: branch.id, status: 'EMPTY' },
          });
          if (!table) continue;
          const opened = await ctx.tables.openTable(user, table.id, {
            clientOrderId: randomUUID(),
            idempotencyKey: randomUUID(),
          });
          const orderId = (opened as { id: string }).id;
          await ctx.prisma.order.update({ where: { id: orderId }, data: { createdAt: at } });
          await ctx.orders.addLine(user, orderId, {
            menuItemId: item.id,
            variantId: item.variantId,
            optionIds: ctx.defaultOptionIds,
            qty: 1,
          });
          if (splitLeft > 0 && ctx.rng() < 0.02) {
            await ctx.tables.sendKitchen(user, orderId, { idempotencyKey: randomUUID() });
            const split = await ctx.tables.splitBill(user, orderId, 'BY_HEAD', 2, undefined, undefined);
            splitLeft--;
            bump(ctx.stats, 'split_bills');
            for (const part of split.parts) {
              const childId = part.order.id;
              await ctx.orders.pay(user, childId, {
                idempotencyKey: randomUUID(),
                occurredAt: at.toISOString(),
                payments: [{ method: pickPay(ctx.rng), amount: part.targetAmount, tendered: part.targetAmount }],
              });
              bump(ctx.stats, 'orders_paid');
            }
            continue;
          }
          if (mergeLeft > 0 && ctx.rng() < 0.015) {
            const table2 = await ctx.prisma.diningTable.findFirst({
              where: { tenantId, branchId: branch.id, status: 'EMPTY', NOT: { id: table!.id } },
            });
            if (table2) {
              const opened2 = await ctx.tables.openTable(user, table2.id, {
                clientOrderId: randomUUID(),
                idempotencyKey: randomUUID(),
              });
              const srcId = (opened2 as { id: string }).id;
              await ctx.orders.addLine(user, srcId, {
                menuItemId: item.id,
                variantId: item.variantId,
                optionIds: ctx.defaultOptionIds,
                qty: 1,
              });
              await ctx.tables.mergeOrders(user, orderId, srcId);
              mergeLeft--;
              bump(ctx.stats, 'merges');
            }
          }
          await ctx.tables.sendKitchen(user, orderId, { idempotencyKey: randomUUID() });
          if (ctx.rng() < 0.08) {
            try {
              await ctx.tables.recordTip(user, orderId, {
                amount: 5000 + Math.floor(ctx.rng() * 15_000),
                pool: 'SHARED',
                note: '[DEMO] Tip',
              });
              bump(ctx.stats, 'tips');
            } catch {
              /* skip */
            }
          }
          await payOpenOrder(ctx, user, orderId, at, pickPay(ctx.rng));
          if (ctx.rng() < 0.02) {
            try {
              await ctx.orders.voidOrRefund(user, orderId, {
                reasonText: '[DEMO] Void sau thanh toán',
                managerPin: manager.pin,
                type: 'VOID',
              });
              bump(ctx.stats, 'voids');
            } catch {
              /* skip */
            }
          }
        }
      }

      const expected = await ctx.shifts.expectedCash(tenantId, shift.id);
      const diffScenario = ctx.rng() < 0.15;
      const counted = diffScenario ? expected + 5000 : expected;
      const managerUser = authUser(manager, manager.branchIds);
      await ctx.shifts.close(managerUser, shift.id, [{ denomination: 1000, quantity: Math.max(0, Math.floor(counted / 1000)) }], 0, diffScenario ? manager.pin : undefined);
      const closedAt = zonedDate(day, 22, 0);
      await ctx.prisma.shift.update({ where: { id: shift.id }, data: { closedAt, status: 'CLOSED' } });
    }
    if (days.indexOf(day) % 3 === 0) console.log(`[demo-seed] history ${day}`);
  }
}

function pickPay(rng: () => number): 'CASH' | 'BANK_QR' | 'CARD' {
  const x = rng();
  if (x < 0.55) return 'CASH';
  if (x < 0.85) return 'BANK_QR';
  return 'CARD';
}

async function seedToday(
  ctx: Ctx,
  branches: { id: string; code: string }[],
  employees: DemoEmp[],
  item: { id: string; variantId: string },
) {
  for (const branch of branches) {
    const cashier = employees.find((e) => e.roleCode === 'CASHIER' && e.branchIds.includes(branch.id))!;
    const barista = employees.find((e) => e.roleCode === 'BARISTA' && e.branchIds.includes(branch.id))!;
    const user = authUser(cashier, cashier.branchIds);
    const barUser = authUser(barista, barista.branchIds);
    await ctx.shifts.open(user, branch.id, 700_000);
    bump(ctx.stats, 'shifts_open_today', 1);

    const tables = await ctx.prisma.diningTable.findMany({
      where: { tenantId: user.tenantId, branchId: branch.id, status: { in: ['EMPTY', 'CLEANING'] } },
      take: 6,
    });
    for (const table of tables.slice(0, 4 + Math.floor(ctx.rng() * 3))) {
      const opened = await ctx.tables.openTable(user, table.id, {
        clientOrderId: randomUUID(),
        idempotencyKey: randomUUID(),
      });
      const orderId = (opened as { id: string }).id;
      await ctx.orders.addLine(user, orderId, {
        menuItemId: item.id,
        variantId: item.variantId,
        optionIds: ctx.defaultOptionIds,
        qty: 1 + Math.floor(ctx.rng() * 2),
      });
      await ctx.tables.sendKitchen(user, orderId, { idempotencyKey: randomUUID() });
      bump(ctx.stats, 'open_tables_today');
    }

    const tickets = await ctx.prisma.kitchenTicket.findMany({
      where: { tenantId: user.tenantId, branchId: branch.id },
      include: { lines: true },
      take: 10,
    });
    for (const [idx, t] of tickets.entries()) {
      const line = t.lines[0];
      if (!line) continue;
      if (idx % 3 === 0) continue;
      if (idx % 3 === 1) {
        await ctx.tables.kdsAcceptLine(barUser, line.id);
      } else {
        await ctx.tables.kdsAcceptLine(barUser, line.id);
        await ctx.tables.kdsDoneLine(barUser, line.id);
      }
      bump(ctx.stats, 'kds_touched');
    }
  }
}

async function seedHrmSchedule(
  ctx: Ctx,
  ownerUser: ReturnType<typeof authUser>,
  branches: { id: string; code: string }[],
  employees: DemoEmp[],
  flags: DemoFlags,
) {
  const { prisma, hrm } = ctx;
  const days = businessDaysBack(flags.days);
  for (const branch of branches) {
    const morning = await hrm.createShiftTemplate(ownerUser, {
      branchId: branch.id,
      name: '[DEMO] Ca sáng',
      startTime: '07:00',
      endTime: '14:00',
      breakMinutes: 30,
      minStaff: 1,
    });
    const evening = await hrm.createShiftTemplate(ownerUser, {
      branchId: branch.id,
      name: '[DEMO] Ca chiều',
      startTime: '14:00',
      endTime: '22:00',
      breakMinutes: 30,
      minStaff: 1,
    });
    bump(ctx.stats, 'shift_templates', 2);
    const staff = employees.filter(
      (e) => ['CASHIER', 'BARISTA'].includes(e.roleCode) && e.branchIds.includes(branch.id),
    );
    for (const workDate of days) {
      if (!staff[0] || !staff[1]) continue;
      await hrm.assignRoster(ownerUser, {
        branchId: branch.id,
        workDate,
        assignments: [
          { employeeId: staff[0].id, shiftTemplateId: morning.id },
          { employeeId: staff[1].id, shiftTemplateId: evening.id },
        ],
      });
      bump(ctx.stats, 'roster_days');
      const inAt = zonedDate(workDate, 6, 55);
      const outAt = zonedDate(workDate, 14, 5);
      await prisma.attendanceLog.createMany({
        data: [
          {
            tenantId: ownerUser.tenantId,
            branchId: branch.id,
            employeeId: staff[0].id,
            direction: 'IN',
            method: 'MANUAL',
            punchedAt: inAt,
            lateMinutes: 0,
            earlyMinutes: 0,
          },
          {
            tenantId: ownerUser.tenantId,
            branchId: branch.id,
            employeeId: staff[0].id,
            direction: 'OUT',
            method: 'MANUAL',
            punchedAt: outAt,
            lateMinutes: 0,
            earlyMinutes: 0,
          },
        ],
      });
      bump(ctx.stats, 'attendance_logs', 2);
    }
  }
}

async function seedFinanceHrmAi(
  ctx: Ctx,
  tenantId: string,
  ownerUser: ReturnType<typeof authUser>,
  branches: { id: string; code: string }[],
  employees: DemoEmp[],
  flags: DemoFlags,
) {
  const { prisma, finance, hrm } = ctx;
  const branchIds = branches.map((b) => b.id);
  const period = new Date().toISOString().slice(0, 7);
  await finance.createFixedCost(ownerUser, {
    branchId: branchIds[0],
    name: '[DEMO] Thuê mặt bằng',
    amount: 25_000_000,
    frequency: 'MONTHLY',
    allocationMethod: 'FIXED_RATIO',
    startPeriod: period,
  });
  await finance.createFixedCost(ownerUser, {
    branchId: branchIds[0],
    name: '[DEMO] Điện nước',
    amount: 3_500_000,
    frequency: 'MONTHLY',
    allocationMethod: 'REVENUE',
    startPeriod: period,
  });
  await finance.createFixedCost(ownerUser, {
    branchId: branchIds[1],
    name: '[DEMO] Marketing',
    amount: 4_000_000,
    frequency: 'MONTHLY',
    allocationMethod: 'REVENUE',
    startPeriod: period,
  });
  bump(ctx.stats, 'fixed_costs', 3);

  const emps = await prisma.employee.findMany({ where: { tenantId, roleCode: { in: ['CASHIER', 'BARISTA'] } } });
  for (const emp of emps) {
    await hrm.upsertProfile(ownerUser, {
      employeeId: emp.id,
      contractType: 'FULL_TIME',
      payType: 'HOURLY',
      hourlyRate: 35000,
      allowance: 300000,
    });
    bump(ctx.stats, 'hrm_profiles');
  }

  const now = new Date();
  await prisma.aiBrief.create({
    data: {
      tenantId,
      branchId: branchIds[0],
      periodType: 'DAILY',
      periodStart: now,
      contentMd: '# [DEMO] Bản tin vận hành\nDoanh thu ổn định.',
      metricsJson: { revenue: 0, orders: 0 },
    },
  });
  await prisma.aiActionDraft.createMany({
    data: [
      {
        tenantId,
        branchId: branchIds[0],
        draftType: 'PO',
        payloadJson: { note: '[DEMO] Đề xuất nhập thêm sữa' },
        reason: '[DEMO] Tồn sữa thấp',
        status: 'PENDING',
        expiresAt: new Date(Date.now() + 7 * 86400000),
      },
      {
        tenantId,
        branchId: branchIds[1],
        draftType: 'PRICE',
        payloadJson: { itemSku: 'D-CF-DEN', suggestPrice: 32000 },
        reason: '[DEMO] Cân chỉnh giá cà phê đen',
        status: 'PENDING',
        expiresAt: new Date(Date.now() + 5 * 86400000),
      },
    ],
  });
  bump(ctx.stats, 'ai_samples', 3);
  await seedHrmSchedule(ctx, ownerUser, branches, employees, flags);
}

async function main() {
  const flags = parseArgs(process.argv.slice(2));
  if (flags.dryRun) {
    await dryRunPlan(flags);
    return;
  }

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn', 'log'] });
  const ctx: Ctx = {
    prisma: app.get(PrismaService),
    orders: app.get(OrdersService),
    shifts: app.get(ShiftsService),
    tables: app.get(TablesKdsService),
    menu: app.get(MenuService),
    inventory: app.get(InventoryService),
    branches: app.get(BranchesService),
    finance: app.get(FinanceService),
    hrm: app.get(HrmService),
    rng: mulberry32(RNG_SEED),
    flags,
    stats: {},
    defaultOptionIds: [],
  };

  const existing = await ctx.prisma.tenant.findUnique({ where: { code: DEMO_CODE } });
  if (existing && !flags.reset && !flags.deleteOnly) {
    console.error(`Tenant ${DEMO_CODE} đã tồn tại. Dùng --reset hoặc --delete-only.`);
    process.exit(1);
  }
  if (existing && (flags.reset || flags.deleteOnly)) {
    await deleteDemoTenant(ctx.prisma, existing.id);
    console.log(`Đã xoá tenant ${DEMO_CODE}`);
    if (flags.deleteOnly) {
      await app.close();
      return;
    }
  }

  const { tenant, branches, employees, ownerUser } = await bootstrapTenant(ctx);
  const branchIds = branches.map((b) => b.id);
  const { itemRows, defaultOptionIds } = await seedMenuAndStock(ctx, tenant.id, branchIds, ownerUser);
  ctx.defaultOptionIds = defaultOptionIds;
  const sampleItem = itemRows[5] ?? itemRows[0];

  await seedFinanceHrmAi(ctx, tenant.id, ownerUser, branches, employees, flags);
  await simulateHistory(ctx, tenant.id, branches, employees, sampleItem, flags);
  await seedToday(ctx, branches, employees, sampleItem);

  const rev = await validateRevenue(ctx.prisma, tenant.id);
  console.log(JSON.stringify({ stats: ctx.stats, revenueCheck: rev }, null, 2));
  await app.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});