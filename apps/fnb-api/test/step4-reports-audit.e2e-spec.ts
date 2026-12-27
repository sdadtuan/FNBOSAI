import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { createApp, login, prismaOf } from './helpers';
import { AuditService } from '../src/modules/core/audit/audit.service';
import { businessDate } from '../src/common/business-day';

describe('Step 4 reports, audit, isolation, idempotent replay', () => {
  let app: INestApplication;
  let ownerToken: string;
  let cashierToken: string;
  let managerToken: string;
  let betaToken: string;
  let branchId: string;
  let branchQ3: string;
  let teaBranchId: string;
  let itemId: string;
  let variantM: string;
  let sugarId: string;
  let iceId: string;
  let toppingId: string;
  let coffeeId: string;

  async function cleanupAlpha() {
    const prisma = prismaOf(app);
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    await prisma.stockLedger.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.stockDocLine.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.stockDoc.deleteMany({ where: { tenantId: tenant.id, docType: { not: 'RECEIPT' } } });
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
    await cleanupAlpha();
    const prisma = prismaOf(app);
    ownerToken = (await login(app, 'owner@cafe-alpha.local')).accessToken;
    cashierToken = (await login(app, 'thungan@cafe-alpha.local')).accessToken;
    managerToken = (await login(app, 'qlcn@cafe-alpha.local')).accessToken;
    betaToken = (await login(app, 'owner@tea-beta.local')).accessToken;
    const alpha = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    const beta = await prisma.tenant.findUniqueOrThrow({ where: { code: 'TEA_BETA' } });
    branchId = (await prisma.branch.findFirstOrThrow({ where: { tenantId: alpha.id, code: 'Q1' } })).id;
    branchQ3 = (await prisma.branch.findFirstOrThrow({ where: { tenantId: alpha.id, code: 'Q3' } })).id;
    teaBranchId = (await prisma.branch.findFirstOrThrow({ where: { tenantId: beta.id } })).id;
    const item = await prisma.menuItem.findFirstOrThrow({
      where: { tenantId: alpha.id, sku: 'CF-DEN' },
      include: { variants: true },
    });
    itemId = item.id;
    variantM = item.variants.find((v) => v.name === 'M')!.id;
    sugarId = (await prisma.option.findFirstOrThrow({ where: { tenantId: alpha.id, name: '50%', optionGroup: { name: 'Mức đường' } } })).id;
    iceId = (await prisma.option.findFirstOrThrow({ where: { tenantId: alpha.id, name: 'Đá vừa', optionGroup: { name: 'Mức đá' } } })).id;
    toppingId = (await prisma.option.findFirstOrThrow({ where: { tenantId: alpha.id, name: 'Trân châu đen', optionGroup: { name: 'Topping' } } })).id;
    coffeeId = (await prisma.ingredient.findFirstOrThrow({ where: { tenantId: alpha.id, sku: 'CF-BOT' } })).id;
  });

  afterAll(async () => {
    const prisma = prismaOf(app);
    await prisma.branch.update({ where: { id: branchId }, data: { businessDayCutoff: '00:00' } });
    await app.close();
  });

  function line() {
    return { menuItemId: itemId, variantId: variantM, optionIds: [sugarId, iceId, toppingId], qty: 1 };
  }

  async function openShift() {
    const current = await request(app.getHttpServer())
      .get(`/api/pos/shifts/current?branchId=${branchId}`)
      .set({ Authorization: `Bearer ${cashierToken}` });
    if (current.body?.id && current.body.status === 'OPEN') return current.body;
    const res = await request(app.getHttpServer())
      .post('/api/pos/shifts/open')
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({ branchId, openingCash: 500000 })
      .expect(201);
    return res.body;
  }

  async function sell(payKey = randomUUID()) {
    const created = await request(app.getHttpServer())
      .post('/api/pos/orders')
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        branchId,
        orderType: 'TAKEAWAY',
        clientOrderId: randomUUID(),
        idempotencyKey: randomUUID(),
        lines: [line()],
      })
      .expect(201);
    const paid = await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/pay`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        idempotencyKey: payKey,
        payments: [{ method: 'CASH', amount: created.body.grandTotal, tendered: created.body.grandTotal }],
      })
      .expect(201);
    return { created: created.body, paid: paid.body, payKey };
  }

  it('replays lost responses without duplicating bill, payment, receipt, or count adjustment', async () => {
    await openShift();
    const createKey = randomUUID();
    const clientOrderId = randomUUID();
    const first = await request(app.getHttpServer())
      .post('/api/pos/orders')
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({ branchId, orderType: 'TAKEAWAY', clientOrderId, idempotencyKey: createKey, lines: [line()] })
      .expect(201);
    const replayCreate = await request(app.getHttpServer())
      .post('/api/pos/orders')
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({ branchId, orderType: 'TAKEAWAY', clientOrderId, idempotencyKey: createKey, lines: [line()] })
      .expect(201);
    expect(replayCreate.body.id).toBe(first.body.id);

    const payKey = randomUUID();
    const payBody = {
      idempotencyKey: payKey,
      payments: [{ method: 'CASH', amount: first.body.grandTotal, tendered: first.body.grandTotal }],
    };
    const paid = await request(app.getHttpServer())
      .post(`/api/pos/orders/${first.body.id}/pay`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send(payBody)
      .expect(201);
    const replayPay = await request(app.getHttpServer())
      .post(`/api/pos/orders/${first.body.id}/pay`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send(payBody)
      .expect(201);
    expect(replayPay.body.id).toBe(paid.body.id);

    const prisma = prismaOf(app);
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    expect(await prisma.order.count({ where: { tenantId: tenant.id, idempotencyKey: createKey } })).toBe(1);
    expect(await prisma.payment.count({ where: { tenantId: tenant.id, orderId: first.body.id } })).toBe(1);

    const receiptKey = randomUUID();
    const receiptBody = {
      branchId,
      supplierName: 'NCC Replay',
      idempotencyKey: receiptKey,
      lines: [{ ingredientId: coffeeId, qty: 1, unitName: 'Bịch', unitCost: 250000 }],
    };
    const receipt = await request(app.getHttpServer())
      .post('/api/inventory/receipts')
      .set({ Authorization: `Bearer ${ownerToken}` })
      .send(receiptBody)
      .expect(201);
    const replayReceipt = await request(app.getHttpServer())
      .post('/api/inventory/receipts')
      .set({ Authorization: `Bearer ${ownerToken}` })
      .send(receiptBody)
      .expect(201);
    expect(replayReceipt.body.id).toBe(receipt.body.id);
    expect(await prisma.stockDoc.count({ where: { tenantId: tenant.id, id: receipt.body.id } })).toBe(1);

    const wh = await prisma.warehouse.findFirstOrThrow({ where: { tenantId: tenant.id, branchId, isDefault: true } });
    const before = await prisma.stockBalance.findFirstOrThrow({ where: { warehouseId: wh.id, ingredientId: coffeeId } });
    const count = await request(app.getHttpServer())
      .post('/api/inventory/counts')
      .set({ Authorization: `Bearer ${ownerToken}` })
      .send({ branchId, lines: [{ ingredientId: coffeeId, countedQty: Number(before.qtyBase) - 3 }] })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/inventory/counts/${count.body.id}/approve`)
      .set({ Authorization: `Bearer ${managerToken}` })
      .expect(201);
    const after = await prisma.stockBalance.findFirstOrThrow({ where: { warehouseId: wh.id, ingredientId: coffeeId } });
    const replayApprove = await request(app.getHttpServer())
      .post(`/api/inventory/counts/${count.body.id}/approve`)
      .set({ Authorization: `Bearer ${managerToken}` })
      .expect(201);
    expect(replayApprove.body.replayed).toBe(true);
    const afterReplay = await prisma.stockBalance.findFirstOrThrow({ where: { warehouseId: wh.id, ingredientId: coffeeId } });
    expect(Number(afterReplay.qtyBase)).toBeCloseTo(Number(after.qtyBase), 3);
  });

  it('revenue matches paid bills minus refunds, excludes voids, and respects business-day cutoff', async () => {
    await openShift();
    const paid = await sell();
    const refunded = await sell();
    const voided = await sell();
    await request(app.getHttpServer())
      .post(`/api/pos/orders/${refunded.paid.id}/void`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({ type: 'REFUND', reasonText: 'Khách trả hàng', managerPin: '110003', prepStatus: 'QUEUED' })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/pos/orders/${voided.paid.id}/void`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({ type: 'VOID', reasonText: 'Huỷ bill', managerPin: '110003', prepStatus: 'QUEUED' })
      .expect(201);

    const prisma = prismaOf(app);
    await prisma.branch.update({ where: { id: branchId }, data: { businessDayCutoff: '04:00' } });
    const cutoffPaidAt = new Date('2026-12-27T19:30:00.000Z');
    await prisma.order.update({ where: { id: paid.paid.id }, data: { paidAt: cutoffPaidAt } });
    expect(businessDate(cutoffPaidAt, 'Asia/Ho_Chi_Minh', '04:00')).toBe('2026-12-27');

    const today = businessDate(new Date(), 'Asia/Ho_Chi_Minh', '04:00');
    const reportToday = await request(app.getHttpServer())
      .get(`/api/reports/revenue?from=${today}&to=${today}&branchId=${branchId}&groupBy=day`)
      .set({ Authorization: `Bearer ${ownerToken}` })
      .expect(200);
    const bills = await prisma.order.findMany({
      where: { branchId, status: { in: ['PAID', 'REFUNDED', 'VOIDED'] }, paidAt: { not: null } },
    });
    const inToday = bills.filter((o) => businessDate(o.paidAt!, 'Asia/Ho_Chi_Minh', '04:00') === today);
    const sold = inToday
      .filter((o) => o.status === 'PAID' || o.status === 'REFUNDED')
      .reduce((s, o) => s + Number(o.grandTotal), 0);
    const refundRows = await prisma.orderVoidRefund.findMany({
      where: { tenantId: (await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } })).id, type: 'REFUND' },
      include: { order: true },
    });
    const refundsToday = refundRows
      .filter((row) => row.order.branchId === branchId && businessDate(row.approvedAt, 'Asia/Ho_Chi_Minh', '04:00') === today)
      .reduce((s, row) => s + Number(row.amount), 0);
    const expected = sold - refundsToday;
    expect(reportToday.body.current.revenue).toBe(expected);
    expect(reportToday.body.methodology).toMatch(/grandTotal/);

    const cutoffDay = await request(app.getHttpServer())
      .get(`/api/reports/revenue?from=2026-12-27&to=2026-12-27&branchId=${branchId}`)
      .set({ Authorization: `Bearer ${ownerToken}` })
      .expect(200);
    expect(cutoffDay.body.current.bills).toBeGreaterThanOrEqual(1);
    const nextDay = await request(app.getHttpServer())
      .get(`/api/reports/revenue?from=2026-12-28&to=2026-12-28&branchId=${branchId}`)
      .set({ Authorization: `Bearer ${ownerToken}` })
      .expect(200);
    const stillOnNext = (await prisma.order.findUniqueOrThrow({ where: { id: paid.paid.id } }));
    if (businessDate(stillOnNext.paidAt!, 'Asia/Ho_Chi_Minh', '04:00') === '2026-12-27') {
      expect(nextDay.body.groups.find((g: { key: string }) => g.key === '2026-12-28')?.bills ?? 0).toBe(0);
    }
    await prisma.branch.update({ where: { id: branchId }, data: { businessDayCutoff: '00:00' } });
  });

  it('food cost uses BOM snapshot and flags pre-step-3 bills missing cost', async () => {
    await openShift();
    const sold = await sell();
    const prisma = prismaOf(app);
    const lineRow = await prisma.orderLine.findFirstOrThrow({ where: { orderId: sold.paid.id } });
    expect(lineRow.bomSnapshot).toBeTruthy();
    expect(Number(lineRow.costTotal)).toBeGreaterThan(0);

    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    const shift = await prisma.shift.findFirstOrThrow({ where: { tenantId: tenant.id, branchId, status: 'OPEN' } });
    const cashier = await prisma.employee.findFirstOrThrow({ where: { tenantId: tenant.id, email: 'thungan@cafe-alpha.local' } });
    const old = await prisma.order.create({
      data: {
        tenantId: tenant.id,
        branchId,
        shiftId: shift.id,
        orderNo: `OLD-${randomUUID().slice(0, 6)}`,
        clientOrderId: randomUUID(),
        idempotencyKey: randomUUID(),
        orderType: 'TAKEAWAY',
        status: 'PAID',
        subtotal: 29000,
        taxTotal: 2320,
        grandTotal: 31000,
        paidAt: new Date(),
        stockPosted: false,
        createdById: cashier.id,
        lines: {
          create: {
            tenantId: tenant.id,
            menuItemId: itemId,
            variantId: variantM,
            itemName: '=HACK',
            variantName: 'M',
            qty: 1,
            unitPrice: 29000,
            lineTotal: 29000,
            costTotal: 0,
          },
        },
      },
    });

    const today = businessDate(new Date(), 'Asia/Ho_Chi_Minh', '00:00');
    const items = await request(app.getHttpServer())
      .get(`/api/reports/items?from=${today}&to=${today}&branchId=${branchId}`)
      .set({ Authorization: `Bearer ${ownerToken}` })
      .expect(200);
    const flagged = items.body.items.find((i: { itemName: string }) => i.itemName === '=HACK');
    expect(flagged.missingCost).toBe(true);
    expect(flagged.foodCostPct).toBeNull();
    const fresh = items.body.items.find((i: { itemName: string; variantName: string }) => i.itemName === 'Cà phê đen' && i.variantName === 'M');
    expect(fresh.missingCost).toBe(false);
    expect(fresh.foodCostPct).toBeCloseTo((fresh.cogs / fresh.revenue) * 100, 4);

    const cashierItems = await request(app.getHttpServer())
      .get(`/api/reports/items?from=${today}&to=${today}&branchId=${branchId}`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .expect(403);

    const csv = await request(app.getHttpServer())
      .get(`/api/reports/export?type=items&format=csv&from=${today}&to=${today}&branchId=${branchId}`)
      .set({ Authorization: `Bearer ${ownerToken}` })
      .expect(200);
    expect(csv.text.startsWith('\uFEFF')).toBe(true);
    expect(csv.text).toContain("'=HACK");
    await prisma.orderLine.deleteMany({ where: { orderId: old.id } });
    await prisma.order.delete({ where: { id: old.id } });
  });

  it('NXT matches ledger and cash reconciliation matches the shift', async () => {
    const shift = await openShift();
    await sell();
    await request(app.getHttpServer())
      .post(`/api/pos/shifts/${shift.id}/cash`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({ type: 'IN', amount: 20000, reason: 'Thu khác' })
      .expect(201);
    const today = businessDate(new Date(), 'Asia/Ho_Chi_Minh', '00:00');
    const nxt = await request(app.getHttpServer())
      .get(`/api/reports/inventory?from=${today}&to=${today}&branchId=${branchId}`)
      .set({ Authorization: `Bearer ${ownerToken}` })
      .expect(200);
    expect(nxt.body.rows.length).toBeGreaterThan(0);
    expect(nxt.body.rows.every((r: { matched: boolean }) => r.matched)).toBe(true);

    const cash = await request(app.getHttpServer())
      .get(`/api/reports/cash?from=${today}&to=${today}&branchId=${branchId}`)
      .set({ Authorization: `Bearer ${ownerToken}` })
      .expect(200);
    const row = cash.body.shifts.find((s: { shiftId: string }) => s.shiftId === shift.id);
    expect(row).toBeTruthy();
    expect(row.openingCash).toBe(500000);
    expect(row.cashIn).toBe(20000);
    expect(row.expectedCash).toBe(row.openingCash + row.cashSales + row.cashIn - row.cashOut);
  });

  it('scans read/write/delete/export endpoints with another tenant JWT and branch scope', async () => {
    const prisma = prismaOf(app);
    const beta = await prisma.tenant.findUniqueOrThrow({ where: { code: 'TEA_BETA' } });
    const betaItem = await prisma.menuItem.findFirstOrThrow({ where: { tenantId: beta.id } });
    const betaEmp = await prisma.employee.findFirstOrThrow({ where: { tenantId: beta.id, email: 'owner@tea-beta.local' } });
    const betaOrder = await prisma.order.findFirst({ where: { tenantId: beta.id } });
    const today = businessDate(new Date(), 'Asia/Ho_Chi_Minh', '00:00');
    const auth = { Authorization: `Bearer ${ownerToken}` };
    const server = app.getHttpServer();

    const leaks: string[] = [];
    const checks: Array<Promise<void>> = [];
    const deny = async (label: string, req: request.Test, write = false) => {
      const res = await req;
      const body = JSON.stringify(res.body ?? res.text ?? '');
      if (body.includes(beta.id) || body.includes(teaBranchId) || body.includes(betaItem.id) || body.includes(betaEmp.id) || body.includes('TEA_BETA')) {
        leaks.push(`${label} leaked ${res.status}`);
        return;
      }
      if (write && (res.status === 200 || res.status === 201)) {
        leaks.push(`${label} wrote ${res.status}`);
      }
      if (res.status >= 500) leaks.push(`${label} ${res.status}`);
    };

    checks.push(deny('branch', request(server).get(`/api/branches/${teaBranchId}`).set(auth)));
    checks.push(deny('branch patch', request(server).patch(`/api/branches/${teaBranchId}`).set(auth).send({ name: 'Hack' }), true));
    checks.push(deny('branch delete', request(server).delete(`/api/branches/${teaBranchId}`).set(auth), true));
    checks.push(deny('employee', request(server).get(`/api/employees/${betaEmp.id}`).set(auth)));
    checks.push(deny('item', request(server).get(`/api/menu-items/${betaItem.id}`).set(auth)));
    checks.push(deny('item patch', request(server).patch(`/api/menu-items/${betaItem.id}`).set(auth).send({ name: 'Hack' }), true));
    checks.push(deny('item delete', request(server).delete(`/api/menu-items/${betaItem.id}`).set(auth), true));
    checks.push(deny('pos menu', request(server).get(`/api/pos/branches/${teaBranchId}/menu`).set(auth)));
    checks.push(deny('orders list', request(server).get(`/api/pos/orders?branchId=${teaBranchId}`).set(auth)));
    checks.push(deny('shift current', request(server).get(`/api/pos/shifts/current?branchId=${teaBranchId}`).set(auth)));
    checks.push(deny('inventory balances', request(server).get(`/api/inventory/balances?branchId=${teaBranchId}`).set(auth)));
    checks.push(deny('reports revenue', request(server).get(`/api/reports/revenue?from=${today}&to=${today}&branchId=${teaBranchId}`).set(auth)));
    checks.push(deny('reports export', request(server).get(`/api/reports/export?type=revenue&format=csv&from=${today}&to=${today}&branchId=${teaBranchId}`).set(auth)));
    checks.push(deny('audit', request(server).get(`/api/audit-logs?branchId=${teaBranchId}`).set(auth)));
    if (betaOrder) {
      checks.push(deny('order get', request(server).get(`/api/pos/orders/${betaOrder.id}`).set(auth)));
      checks.push(deny('order pay', request(server).post(`/api/pos/orders/${betaOrder.id}/pay`).set(auth).send({
        idempotencyKey: randomUUID(),
        payments: [{ method: 'CASH', amount: 1, tendered: 1 }],
      }), true));
      checks.push(deny('order void', request(server).post(`/api/pos/orders/${betaOrder.id}/void`).set(auth).send({
        type: 'VOID', reasonText: 'x', managerPin: '110003',
      }), true));
    }
    await Promise.all(checks);
    expect(leaks).toEqual([]);

    const managerQ3 = await request(server)
      .get(`/api/reports/revenue?from=${today}&to=${today}&branchId=${branchQ3}`)
      .set({ Authorization: `Bearer ${managerToken}` });
    expect([403, 404]).toContain(managerQ3.status);

    const lists = await Promise.all([
      request(server).get('/api/branches').set(auth),
      request(server).get('/api/menu-items').set(auth),
      request(server).get('/api/inventory/ingredients').set(auth),
    ]);
    for (const res of lists) {
      expect(JSON.stringify(res.body)).not.toContain(beta.id);
      expect(JSON.stringify(res.body)).not.toContain(teaBranchId);
    }
    expect(betaToken).toBeTruthy();
  });

  it('audit is append-only for the app user and has no mutate API', async () => {
    const audit = app.get(AuditService);
    const prisma = prismaOf(app);
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    const owner = await prisma.employee.findFirstOrThrow({ where: { tenantId: tenant.id, email: 'owner@cafe-alpha.local' } });
    const row = await audit.append({
      tenantId: tenant.id,
      actorId: owner.id,
      action: 'STEP4_SECRET_CHECK',
      entityType: 'Test',
      afterJson: { password: 'secret', pin: '111111', token: 'abc', note: 'ok' },
    });
    expect(JSON.stringify(row.afterJson)).not.toMatch(/secret|111111|abc/);

    await request(app.getHttpServer())
      .get('/api/audit-logs?page=1&pageSize=5')
      .set({ Authorization: `Bearer ${ownerToken}` })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/audit-logs/${row.id}`)
      .set({ Authorization: `Bearer ${ownerToken}` })
      .send({ action: 'HACK' })
      .expect(404);
    await request(app.getHttpServer())
      .delete(`/api/audit-logs/${row.id}`)
      .set({ Authorization: `Bearer ${ownerToken}` })
      .expect(404);
    await request(app.getHttpServer())
      .get('/api/audit-logs')
      .set({ Authorization: `Bearer ${cashierToken}` })
      .expect(403);

    const appDb = new PrismaClient({
      datasources: { db: { url: 'postgresql://fnbosai_app:fnbosai_app_dev@localhost:5434/fnbosai_dev?schema=public' } },
    });
    try {
      const readable = await appDb.auditLog.findFirst({ where: { id: row.id } });
      expect(readable?.id).toBe(row.id);
      await expect(appDb.$executeRaw`UPDATE audit_logs SET action = 'HACK' WHERE id = ${row.id}`).rejects.toThrow();
      await expect(appDb.$executeRaw`DELETE FROM audit_logs WHERE id = ${row.id}`).rejects.toThrow();
      await expect(appDb.$executeRawUnsafe('TRUNCATE audit_logs')).rejects.toThrow();
    } finally {
      await appDb.$disconnect();
    }
  });

  it('one-branch one-day revenue report runs under 3 seconds', async () => {
    await openShift();
    const prisma = prismaOf(app);
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    const shift = await prisma.shift.findFirstOrThrow({ where: { tenantId: tenant.id, branchId, status: 'OPEN' } });
    const cashier = await prisma.employee.findFirstOrThrow({ where: { tenantId: tenant.id, email: 'thungan@cafe-alpha.local' } });
    const volume = 300;
    for (let i = 0; i < volume; i++) {
      await prisma.order.create({
        data: {
          tenantId: tenant.id,
          branchId,
          shiftId: shift.id,
          orderNo: `PERF-${i}-${randomUUID().slice(0, 4)}`,
          clientOrderId: randomUUID(),
          idempotencyKey: randomUUID(),
          orderType: 'TAKEAWAY',
          status: 'PAID',
          subtotal: 29000,
          taxTotal: 2320,
          grandTotal: 31000,
          paidAt: new Date(),
          stockPosted: true,
          createdById: cashier.id,
          lines: {
            create: {
              tenantId: tenant.id,
              menuItemId: itemId,
              variantId: variantM,
              itemName: 'Cà phê đen',
              variantName: 'M',
              qty: 1,
              unitPrice: 29000,
              lineTotal: 29000,
              costTotal: 4000,
              bomSnapshot: [{ kind: 'ITEM' }],
            },
          },
        },
      });
    }
    const today = businessDate(new Date(), 'Asia/Ho_Chi_Minh', '00:00');
    const started = Date.now();
    await request(app.getHttpServer())
      .get(`/api/reports/dashboard?from=${today}&to=${today}&branchId=${branchId}`)
      .set({ Authorization: `Bearer ${ownerToken}` })
      .expect(200);
    const elapsed = Date.now() - started;
    // Volume used for the measurement: 300 synthetic PAID bills plus live POS bills of the same branch/day.
    // eslint-disable-next-line no-console
    console.log(`STEP4_PERF dashboard_ms=${elapsed} synthetic_paid_bills=${volume}`);
    expect(elapsed).toBeLessThan(3000);
    expect(volume).toBe(300);
  }, 30000);
});
