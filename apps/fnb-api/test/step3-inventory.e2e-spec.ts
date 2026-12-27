import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { createApp, login, prismaOf } from './helpers';
import { InventoryService } from '../src/modules/inventory/inventory.service';

describe('Step 3 inventory BOM deduct, void, isolation', () => {
  let app: INestApplication;
  let cashierToken: string;
  let ownerToken: string;
  let betaOwnerToken: string;
  let betaCashierToken: string;
  let managerToken: string;
  let branchId: string;
  let branchQ3: string;
  let teaBranchId: string;
  let milkTeaId: string;
  let milkTeaM: string;
  let pearlOptionId: string;
  let sugarId: string;
  let iceId: string;

  async function cleanupTenant(code: string) {
    const prisma = prismaOf(app);
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { code } });
    await prisma.outboxEvent.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.stockLedger.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.stockDocLine.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.stockDoc.deleteMany({
      where: { tenantId: tenant.id, docType: { not: 'RECEIPT' } },
    });
    await prisma.stockCountLine.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.stockCount.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.printJob.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.offlinePriceMismatch.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.orderVoidRefund.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.payment.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.orderLineOption.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.orderLine.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.order.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.cashCount.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.cashMovement.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.shiftAdjustment.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.shift.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.idempotencyKey.deleteMany({ where: { tenantId: tenant.id } });
  }

  beforeAll(async () => {
    app = await createApp();
    await cleanupTenant('CAFE_ALPHA');
    await cleanupTenant('TEA_BETA');
    const prisma = prismaOf(app);
    cashierToken = (await login(app, 'thungan@cafe-alpha.local')).accessToken;
    ownerToken = (await login(app, 'owner@cafe-alpha.local')).accessToken;
    managerToken = (await login(app, 'qlcn@cafe-alpha.local')).accessToken;
    betaOwnerToken = (await login(app, 'owner@tea-beta.local')).accessToken;
    betaCashierToken = (await login(app, 'thungan@tea-beta.local')).accessToken;
    const alpha = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    const beta = await prisma.tenant.findUniqueOrThrow({ where: { code: 'TEA_BETA' } });
    branchId = (await prisma.branch.findFirstOrThrow({ where: { tenantId: alpha.id, code: 'Q1' } })).id;
    branchQ3 = (await prisma.branch.findFirstOrThrow({ where: { tenantId: alpha.id, code: 'Q3' } })).id;
    teaBranchId = (await prisma.branch.findFirstOrThrow({ where: { tenantId: beta.id, code: 'TB1' } })).id;
    const milk = await prisma.menuItem.findFirstOrThrow({
      where: { tenantId: beta.id, sku: 'TS-TC' },
      include: { variants: true },
    });
    milkTeaId = milk.id;
    milkTeaM = milk.variants.find((v) => v.name === 'M')!.id;
    pearlOptionId = (
      await prisma.option.findFirstOrThrow({
        where: { tenantId: beta.id, name: 'Trân châu đen' },
      })
    ).id;
    sugarId = (
      await prisma.option.findFirstOrThrow({
        where: { tenantId: beta.id, name: '50%', optionGroup: { name: 'Mức đường' } },
      })
    ).id;
    iceId = (
      await prisma.option.findFirstOrThrow({
        where: { tenantId: beta.id, name: 'Đá vừa', optionGroup: { name: 'Mức đá' } },
      })
    ).id;
  });

  afterAll(async () => {
    await app.close();
  });

  async function openShift(token: string, bid: string) {
    const current = await request(app.getHttpServer())
      .get(`/api/pos/shifts/current?branchId=${bid}`)
      .set({ Authorization: `Bearer ${token}` });
    if (current.body?.id && current.body.status === 'OPEN') return current.body;
    const res = await request(app.getHttpServer())
      .post('/api/pos/shifts/open')
      .set({ Authorization: `Bearer ${token}` })
      .send({ branchId: bid, openingCash: 500000 })
      .expect(201);
    return res.body;
  }

  async function payMilkTea(qty = 2, key = randomUUID()) {
    await openShift(betaCashierToken, teaBranchId);
    const created = await request(app.getHttpServer())
      .post('/api/pos/orders')
      .set({ Authorization: `Bearer ${betaCashierToken}` })
      .send({
        branchId: teaBranchId,
        orderType: 'TAKEAWAY',
        clientOrderId: randomUUID(),
        idempotencyKey: randomUUID(),
        lines: [
          {
            menuItemId: milkTeaId,
            variantId: milkTeaM,
            optionIds: [sugarId, iceId, pearlOptionId],
            qty,
          },
        ],
      })
      .expect(201);
    const paid = await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/pay`)
      .set({ Authorization: `Bearer ${betaCashierToken}` })
      .send({
        idempotencyKey: key,
        payments: [{ method: 'CASH', amount: created.body.grandTotal, tendered: created.body.grandTotal }],
      })
      .expect(201);
    return { created: created.body, paid: paid.body, key };
  }

  it('1. sells 2 milk tea M + pearl topping and snapshots BOM cost', async () => {
    const prisma = prismaOf(app);
    const beta = await prisma.tenant.findUniqueOrThrow({ where: { code: 'TEA_BETA' } });
    const tea = await prisma.ingredient.findFirstOrThrow({ where: { tenantId: beta.id, sku: 'TRA-DEN' } });
    const pearl = await prisma.ingredient.findFirstOrThrow({ where: { tenantId: beta.id, sku: 'TC-DEN' } });
    const wh = await prisma.warehouse.findFirstOrThrow({
      where: { tenantId: beta.id, branchId: teaBranchId, isDefault: true },
    });
    const teaBefore = await prisma.stockBalance.findFirstOrThrow({
      where: { warehouseId: wh.id, ingredientId: tea.id },
    });
    const pearlBefore = await prisma.stockBalance.findFirstOrThrow({
      where: { warehouseId: wh.id, ingredientId: pearl.id },
    });
    const { paid } = await payMilkTea(2);
    expect(paid.status).toBe('PAID');
    expect(paid.lines[0].costTotal).toBeUndefined();
    expect(paid.lines[0].bomSnapshot).toBeUndefined();
    const ownerView = await request(app.getHttpServer())
      .get(`/api/pos/orders/${paid.id}`)
      .set({ Authorization: `Bearer ${betaOwnerToken}` })
      .expect(200);
    expect(Number(ownerView.body.lines[0].costTotal)).toBeGreaterThan(0);
    expect(ownerView.body.lines[0].bomSnapshot).toBeTruthy();
    const teaAfter = await prisma.stockBalance.findFirstOrThrow({
      where: { warehouseId: wh.id, ingredientId: tea.id },
    });
    const pearlAfter = await prisma.stockBalance.findFirstOrThrow({
      where: { warehouseId: wh.id, ingredientId: pearl.id },
    });
    expect(Number(teaBefore.qtyBase) - Number(teaAfter.qtyBase)).toBeCloseTo(300, 3);
    expect(Number(pearlBefore.qtyBase) - Number(pearlAfter.qtyBase)).toBeCloseTo(60, 3);
    const sale = await prisma.stockDoc.findFirst({
      where: { tenantId: beta.id, refOrderId: paid.id, docType: 'SALE_BOM' },
    });
    expect(sale).toBeTruthy();
  });

  it('2. simulated stock failure rolls back payment, stock and print', async () => {
    const prisma = prismaOf(app);
    const inventory = app.get(InventoryService);
    inventory.failNextDeduction = true;
    await openShift(betaCashierToken, teaBranchId);
    const created = await request(app.getHttpServer())
      .post('/api/pos/orders')
      .set({ Authorization: `Bearer ${betaCashierToken}` })
      .send({
        branchId: teaBranchId,
        orderType: 'TAKEAWAY',
        clientOrderId: randomUUID(),
        idempotencyKey: randomUUID(),
        lines: [{ menuItemId: milkTeaId, variantId: milkTeaM, optionIds: [sugarId, iceId], qty: 1 }],
      })
      .expect(201);
    const beta = await prisma.tenant.findUniqueOrThrow({ where: { code: 'TEA_BETA' } });
    const tea = await prisma.ingredient.findFirstOrThrow({ where: { tenantId: beta.id, sku: 'TRA-DEN' } });
    const wh = await prisma.warehouse.findFirstOrThrow({
      where: { tenantId: beta.id, branchId: teaBranchId, isDefault: true },
    });
    const before = await prisma.stockBalance.findFirstOrThrow({
      where: { warehouseId: wh.id, ingredientId: tea.id },
    });
    await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/pay`)
      .set({ Authorization: `Bearer ${betaCashierToken}` })
      .send({
        idempotencyKey: randomUUID(),
        payments: [{ method: 'CASH', amount: created.body.grandTotal, tendered: created.body.grandTotal }],
      })
      .expect(400);
    const order = await prisma.order.findFirstOrThrow({ where: { id: created.body.id } });
    expect(order.status).toBe('OPEN');
    expect(await prisma.payment.count({ where: { orderId: order.id } })).toBe(0);
    const after = await prisma.stockBalance.findFirstOrThrow({
      where: { warehouseId: wh.id, ingredientId: tea.id },
    });
    expect(Number(after.qtyBase)).toBe(Number(before.qtyBase));
    expect(await prisma.printJob.count({ where: { orderId: order.id } })).toBe(0);
  });

  it('3. replay idempotency key and offline sync deduct stock once', async () => {
    const prisma = prismaOf(app);
    const key = randomUUID();
    const { paid } = await payMilkTea(1, key);
    await request(app.getHttpServer())
      .post(`/api/pos/orders/${paid.id}/pay`)
      .set({ Authorization: `Bearer ${betaCashierToken}` })
      .send({
        idempotencyKey: key,
        payments: [{ method: 'CASH', amount: paid.grandTotal, tendered: paid.grandTotal }],
      })
      .expect(201);
    const syncKey = randomUUID();
    const clientOrderId = randomUUID();
    await openShift(betaCashierToken, teaBranchId);
    const menu = await request(app.getHttpServer())
      .get(`/api/pos/branches/${teaBranchId}/menu`)
      .set({ Authorization: `Bearer ${betaCashierToken}` })
      .expect(200);
    const item = menu.body.categories
      .flatMap((c: { items: { sku: string; variants: { name: string; price: number }[] }[] }) => c.items)
      .find((i: { sku: string }) => i.sku === 'TS-TC');
    const price = item.variants.find((v: { name: string }) => v.name === 'M').price;
    const grand = Math.round((price + Math.round(price * 0.08)) / 1000) * 1000;
    const first = await request(app.getHttpServer())
      .post('/api/pos/orders/sync')
      .set({ Authorization: `Bearer ${betaCashierToken}` })
      .send({
        branchId: teaBranchId,
        orderType: 'TAKEAWAY',
        clientOrderId,
        idempotencyKey: syncKey,
        lines: [{ menuItemId: milkTeaId, variantId: milkTeaM, optionIds: [sugarId, iceId], qty: 1 }],
        payments: [{ method: 'CASH', amount: grand, tendered: grand }],
        clientGrandTotal: grand,
      })
      .expect(201);
    await request(app.getHttpServer())
      .post('/api/pos/orders/sync')
      .set({ Authorization: `Bearer ${betaCashierToken}` })
      .send({
        branchId: teaBranchId,
        orderType: 'TAKEAWAY',
        clientOrderId,
        idempotencyKey: syncKey,
        lines: [{ menuItemId: milkTeaId, variantId: milkTeaM, optionIds: [sugarId, iceId], qty: 1 }],
        payments: [{ method: 'CASH', amount: grand, tendered: grand }],
        clientGrandTotal: grand,
      })
      .expect(201);
    const beta = await prisma.tenant.findUniqueOrThrow({ where: { code: 'TEA_BETA' } });
    expect(
      await prisma.stockDoc.count({
        where: { tenantId: beta.id, refOrderId: paid.id, docType: 'SALE_BOM' },
      }),
    ).toBe(1);
    expect(
      await prisma.stockDoc.count({
        where: { tenantId: beta.id, refOrderId: first.body.id, docType: 'SALE_BOM' },
      }),
    ).toBe(1);
  });

  it('4. concurrent pays sharing ingredients keep qty and cost consistent', async () => {
    const prisma = prismaOf(app);
    await openShift(betaCashierToken, teaBranchId);
    const make = async () => {
      const created = await request(app.getHttpServer())
        .post('/api/pos/orders')
        .set({ Authorization: `Bearer ${betaCashierToken}` })
        .send({
          branchId: teaBranchId,
          orderType: 'TAKEAWAY',
          clientOrderId: randomUUID(),
          idempotencyKey: randomUUID(),
          lines: [{ menuItemId: milkTeaId, variantId: milkTeaM, optionIds: [sugarId, iceId], qty: 1 }],
        })
        .expect(201);
      return created.body;
    };
    const a = await make();
    const b = await make();
    const beta = await prisma.tenant.findUniqueOrThrow({ where: { code: 'TEA_BETA' } });
    const tea = await prisma.ingredient.findFirstOrThrow({ where: { tenantId: beta.id, sku: 'TRA-DEN' } });
    const wh = await prisma.warehouse.findFirstOrThrow({
      where: { tenantId: beta.id, branchId: teaBranchId, isDefault: true },
    });
    const before = await prisma.stockBalance.findFirstOrThrow({
      where: { warehouseId: wh.id, ingredientId: tea.id },
    });
    const pay = (order: { id: string; grandTotal: number }) =>
      request(app.getHttpServer())
        .post(`/api/pos/orders/${order.id}/pay`)
        .set({ Authorization: `Bearer ${betaCashierToken}` })
        .send({
          idempotencyKey: randomUUID(),
          payments: [{ method: 'CASH', amount: order.grandTotal, tendered: order.grandTotal }],
        });
    const [ra, rb] = await Promise.all([pay(a), pay(b)]);
    expect(ra.status).toBe(201);
    expect(rb.status).toBe(201);
    const after = await prisma.stockBalance.findFirstOrThrow({
      where: { warehouseId: wh.id, ingredientId: tea.id },
    });
    expect(Number(before.qtyBase) - Number(after.qtyBase)).toBeCloseTo(300, 3);
    expect(Number(after.avgCost)).toBeCloseTo(Number(before.avgCost), 4);
  });

  it('5. void queued / in-progress / done returns or wastes without double deduct', async () => {
    const prisma = prismaOf(app);
    const beta = await prisma.tenant.findUniqueOrThrow({ where: { code: 'TEA_BETA' } });
    const tea = await prisma.ingredient.findFirstOrThrow({ where: { tenantId: beta.id, sku: 'TRA-DEN' } });
    const wh = await prisma.warehouse.findFirstOrThrow({
      where: { tenantId: beta.id, branchId: teaBranchId, isDefault: true },
    });

    async function scenario(prep: 'QUEUED' | 'IN_PROGRESS' | 'DONE', expectedReturnRatio: number) {
      const before = await prisma.stockBalance.findFirstOrThrow({
        where: { warehouseId: wh.id, ingredientId: tea.id },
      });
      const { paid } = await payMilkTea(1);
      const lineId = paid.lines[0].id as string;
      await request(app.getHttpServer())
        .post(`/api/pos/orders/${paid.id}/lines/${lineId}/prep`)
        .set({ Authorization: `Bearer ${betaCashierToken}` })
        .send({ prepStatus: prep })
        .expect(201);
      const afterSale = await prisma.stockBalance.findFirstOrThrow({
        where: { warehouseId: wh.id, ingredientId: tea.id },
      });
      expect(Number(before.qtyBase) - Number(afterSale.qtyBase)).toBeCloseTo(150, 3);
      await request(app.getHttpServer())
        .post(`/api/pos/orders/${paid.id}/void`)
        .set({ Authorization: `Bearer ${betaCashierToken}` })
        .send({ type: 'VOID', reasonText: 'Khách đổi ý', managerPin: '220003', prepStatus: prep })
        .expect(201);
      const afterVoid = await prisma.stockBalance.findFirstOrThrow({
        where: { warehouseId: wh.id, ingredientId: tea.id },
      });
      const returned = Number(afterVoid.qtyBase) - Number(afterSale.qtyBase);
      expect(returned).toBeCloseTo(150 * expectedReturnRatio, 3);
      await request(app.getHttpServer())
        .post(`/api/pos/orders/${paid.id}/void`)
        .set({ Authorization: `Bearer ${betaCashierToken}` })
        .send({ type: 'VOID', reasonText: 'Khách đổi ý', managerPin: '220003', prepStatus: prep })
        .expect(400);
    }

    await scenario('QUEUED', 1);
    await scenario('IN_PROGRESS', 0.5);
    await scenario('DONE', 0);
  });

  it('6. posted stock docs cannot be edited; stocktake adjusts only after approve', async () => {
    const prisma = prismaOf(app);
    const alpha = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    const coffee = await prisma.ingredient.findFirstOrThrow({
      where: { tenantId: alpha.id, sku: 'CF-BOT' },
    });
    const receipt = await request(app.getHttpServer())
      .post('/api/inventory/receipts')
      .set({ Authorization: `Bearer ${ownerToken}` })
      .send({
        branchId,
        supplierName: 'NCC Test',
        docNo: `NK-${randomUUID().slice(0, 8)}`,
        lines: [{ ingredientId: coffee.id, qty: 1, unitName: 'Bịch', unitCost: 250000, lotNo: 'L1' }],
      })
      .expect(201);
    await request(app.getHttpServer())
      .patch(`/api/inventory/docs/${receipt.body.id}`)
      .set({ Authorization: `Bearer ${ownerToken}` })
      .send({ note: 'sửa' })
      .expect(400);
    const wh = await prisma.warehouse.findFirstOrThrow({
      where: { tenantId: alpha.id, branchId, isDefault: true },
    });
    const before = await prisma.stockBalance.findFirstOrThrow({
      where: { warehouseId: wh.id, ingredientId: coffee.id },
    });
    const count = await request(app.getHttpServer())
      .post('/api/inventory/counts')
      .set({ Authorization: `Bearer ${ownerToken}` })
      .send({
        branchId,
        lines: [{ ingredientId: coffee.id, countedQty: Number(before.qtyBase) - 10 }],
      })
      .expect(201);
    const mid = await prisma.stockBalance.findFirstOrThrow({
      where: { warehouseId: wh.id, ingredientId: coffee.id },
    });
    expect(Number(mid.qtyBase)).toBe(Number(before.qtyBase));
    await request(app.getHttpServer())
      .post(`/api/inventory/counts/${count.body.id}/approve`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .expect(403);
    await request(app.getHttpServer())
      .post(`/api/inventory/counts/${count.body.id}/approve`)
      .set({ Authorization: `Bearer ${managerToken}` })
      .expect(201);
    const after = await prisma.stockBalance.findFirstOrThrow({
      where: { warehouseId: wh.id, ingredientId: coffee.id },
    });
    expect(Number(after.qtyBase)).toBeCloseTo(Number(before.qtyBase) - 10, 3);
  });

  it('7. carton receipt converts to base, average cost updates, old bill cost stays', async () => {
    const prisma = prismaOf(app);
    const alpha = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    const coffee = await prisma.ingredient.findFirstOrThrow({
      where: { tenantId: alpha.id, sku: 'CF-BOT' },
    });
    const unit = await prisma.ingredientUnit.findFirstOrThrow({
      where: { tenantId: alpha.id, ingredientId: coffee.id, name: 'Thùng' },
    });
    const wh = await prisma.warehouse.findFirstOrThrow({
      where: { tenantId: alpha.id, branchId, isDefault: true },
    });
    const before = await prisma.stockBalance.findFirstOrThrow({
      where: { warehouseId: wh.id, ingredientId: coffee.id },
    });
    await request(app.getHttpServer())
      .post('/api/inventory/receipts')
      .set({ Authorization: `Bearer ${ownerToken}` })
      .send({
        branchId,
        supplierName: 'NCC Thùng',
        lines: [
          {
            ingredientId: coffee.id,
            qty: 1,
            unitName: 'Thùng',
            unitCost: Number(unit.factorToBase) * 0.4,
          },
        ],
      })
      .expect(201);
    const after = await prisma.stockBalance.findFirstOrThrow({
      where: { warehouseId: wh.id, ingredientId: coffee.id },
    });
    expect(Number(after.qtyBase) - Number(before.qtyBase)).toBeCloseTo(Number(unit.factorToBase), 3);
    const expectedAvg =
      (Number(before.qtyBase) * Number(before.avgCost) + Number(unit.factorToBase) * 0.4) /
      Number(after.qtyBase);
    expect(Number(after.avgCost)).toBeCloseTo(expectedAvg, 3);

    await openShift(cashierToken, branchId);
    const item = await prisma.menuItem.findFirstOrThrow({
      where: { tenantId: alpha.id, sku: 'CF-DEN' },
      include: { variants: true },
    });
    const variantM = item.variants.find((v) => v.name === 'M')!.id;
    const sugar = await prisma.option.findFirstOrThrow({
      where: { tenantId: alpha.id, name: '50%', optionGroup: { name: 'Mức đường' } },
    });
    const ice = await prisma.option.findFirstOrThrow({
      where: { tenantId: alpha.id, name: 'Đá vừa', optionGroup: { name: 'Mức đá' } },
    });
    const created = await request(app.getHttpServer())
      .post('/api/pos/orders')
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        branchId,
        orderType: 'TAKEAWAY',
        clientOrderId: randomUUID(),
        idempotencyKey: randomUUID(),
        lines: [{ menuItemId: item.id, variantId: variantM, optionIds: [sugar.id, ice.id], qty: 1 }],
      })
      .expect(201);
    const paid = await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/pay`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        idempotencyKey: randomUUID(),
        payments: [{ method: 'CASH', amount: created.body.grandTotal, tendered: created.body.grandTotal }],
      })
      .expect(201);
    const ownerView = await request(app.getHttpServer())
      .get(`/api/pos/orders/${paid.body.id}`)
      .set({ Authorization: `Bearer ${ownerToken}` })
      .expect(200);
    const cost = Number(ownerView.body.lines[0].costTotal);
    expect(cost).toBeGreaterThan(0);
    const recipe = await prisma.recipe.findFirstOrThrow({
      where: { tenantId: alpha.id, menuItemId: item.id, variantId: variantM, isActive: true },
    });
    await request(app.getHttpServer())
      .post('/api/inventory/recipes')
      .set({ Authorization: `Bearer ${ownerToken}` })
      .send({
        menuItemId: item.id,
        variantId: variantM,
        lines: [{ ingredientId: coffee.id, qtyBase: 99 }],
      })
      .expect(201);
    await request(app.getHttpServer())
      .post('/api/inventory/receipts')
      .set({ Authorization: `Bearer ${ownerToken}` })
      .send({
        branchId,
        supplierName: 'NCC giá mới',
        lines: [{ ingredientId: coffee.id, qty: 1, unitName: 'Bịch', unitCost: 900000 }],
      })
      .expect(201);
    const again = await prisma.orderLine.findFirstOrThrow({ where: { id: paid.body.lines[0].id } });
    expect(Number(again.costTotal)).toBeCloseTo(cost, 4);
    await prisma.recipe.update({ where: { id: recipe.id }, data: { isActive: true } });
    await prisma.recipe.updateMany({
      where: { tenantId: alpha.id, menuItemId: item.id, variantId: variantM, version: { gt: recipe.version } },
      data: { isActive: false },
    });
  });

  it('8. tenants and branches cannot access out-of-scope stock; cashier cannot edit', async () => {
    const prisma = prismaOf(app);
    const alpha = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    const coffee = await prisma.ingredient.findFirstOrThrow({
      where: { tenantId: alpha.id, sku: 'CF-BOT' },
    });
    await request(app.getHttpServer())
      .post(`/api/inventory/ingredients/${coffee.id}/units`)
      .set({ Authorization: `Bearer ${betaOwnerToken}` })
      .send({ name: 'Can', factorToBase: 2 })
      .expect(404);
    await request(app.getHttpServer())
      .get(`/api/inventory/balances?branchId=${branchQ3}`)
      .set({ Authorization: `Bearer ${managerToken}` })
      .expect(403);
    await request(app.getHttpServer())
      .post('/api/inventory/receipts')
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        branchId,
        supplierName: 'Thu ngân',
        lines: [{ ingredientId: coffee.id, qty: 1, unitName: 'Bịch', unitCost: 1 }],
      })
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/inventory/balances')
      .set({ Authorization: `Bearer ${cashierToken}` })
      .expect(403);
    const paid = await request(app.getHttpServer())
      .get('/api/pos/orders')
      .query({ branchId, status: 'PAID' })
      .set({ Authorization: `Bearer ${cashierToken}` });
    if (paid.body?.[0]?.id) {
      const detail = await request(app.getHttpServer())
        .get(`/api/pos/orders/${paid.body[0].id}`)
        .set({ Authorization: `Bearer ${cashierToken}` })
        .expect(200);
      expect(detail.body.lines[0].costTotal).toBeUndefined();
    }
  });
});
