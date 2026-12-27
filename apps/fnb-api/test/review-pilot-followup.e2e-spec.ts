import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { createApp, login, prismaOf } from './helpers';
import { OutboxWorker } from '../src/modules/pos/print/outbox.worker';
import { PrintService } from '../src/modules/pos/print/print.service';

describe('Phase 1 pilot review follow-up', () => {
  let app: INestApplication;
  let ownerToken: string;
  let cashierToken: string;
  let managerToken: string;
  let branchId: string;
  let branchQ3: string;
  let itemId: string;
  let variantM: string;
  let sugarId: string;
  let iceId: string;
  let toppingId: string;
  let coffeeId: string;
  let device: { deviceId: string; deviceToken: string };

  async function cleanup() {
    const prisma = prismaOf(app);
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    await prisma.outboxEvent.deleteMany({ where: { tenantId: tenant.id } });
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
    await cleanup();
    const prisma = prismaOf(app);
    ownerToken = (await login(app, 'owner@cafe-alpha.local')).accessToken;
    cashierToken = (await login(app, 'thungan@cafe-alpha.local')).accessToken;
    managerToken = (await login(app, 'qlcn@cafe-alpha.local')).accessToken;
    const alpha = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    branchId = (await prisma.branch.findFirstOrThrow({ where: { tenantId: alpha.id, code: 'Q1' } })).id;
    branchQ3 = (await prisma.branch.findFirstOrThrow({ where: { tenantId: alpha.id, code: 'Q3' } })).id;
    const item = await prisma.menuItem.findFirstOrThrow({
      where: { tenantId: alpha.id, sku: 'CF-DEN' },
      include: { variants: true },
    });
    itemId = item.id;
    variantM = item.variants.find((v) => v.name === 'M')!.id;
    sugarId = (await prisma.option.findFirstOrThrow({ where: { tenantId: alpha.id, name: '50%', optionGroup: { name: 'Mức đường' } } })).id;
    iceId = (await prisma.option.findFirstOrThrow({ where: { tenantId: alpha.id, name: 'Đá vừa', optionGroup: { name: 'Mức đá' } } })).id;
    toppingId = (await prisma.option.findFirstOrThrow({ where: { tenantId: alpha.id, name: 'Trân châu đen' } })).id;
    coffeeId = (await prisma.ingredient.findFirstOrThrow({ where: { tenantId: alpha.id, sku: 'CF-BOT' } })).id;
    const registered = await request(app.getHttpServer())
      .post('/api/auth/pos-device')
      .send({ tenantCode: 'CAFE_ALPHA', branchId, name: 'POS follow-up' });
    device = registered.body;
  });

  afterAll(async () => {
    await app.close();
  });

  function line(qty = 1) {
    return { menuItemId: itemId, variantId: variantM, optionIds: [sugarId, iceId, toppingId], qty };
  }

  function expectNoCost(payload: unknown) {
    expect(JSON.stringify(payload)).not.toMatch(/costTotal|bomSnapshot/);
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

  async function createOpenOrder() {
    await openShift();
    return request(app.getHttpServer())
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
  }

  it('B9 hides cost on every cashier order response and blocks other branches', async () => {
    const created = await createOpenOrder();
    expectNoCost(created.body);

    const listed = await request(app.getHttpServer())
      .get(`/api/pos/orders?branchId=${branchId}`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .expect(200);
    expectNoCost(listed.body);

    const detail = await request(app.getHttpServer())
      .get(`/api/pos/orders/${created.body.id}`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .expect(200);
    expectNoCost(detail.body);

    const updated = await request(app.getHttpServer())
      .patch(`/api/pos/orders/${created.body.id}`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({ orderType: 'DINE_IN' })
      .expect(200);
    expectNoCost(updated.body);

    const payKey = randomUUID();
    const paid = await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/pay`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        idempotencyKey: payKey,
        payments: [{ method: 'CASH', amount: created.body.grandTotal, tendered: created.body.grandTotal }],
      })
      .expect(201);
    expectNoCost(paid.body);

    const replay = await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/pay`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        idempotencyKey: payKey,
        payments: [{ method: 'CASH', amount: created.body.grandTotal, tendered: created.body.grandTotal }],
      })
      .expect(201);
    expectNoCost(replay.body);

    const voided = await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/void`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({ type: 'VOID', reasonText: 'Huỷ kiểm tra giá vốn', managerPin: '110003', prepStatus: 'QUEUED' })
      .expect(201);
    expectNoCost(voided.body);

    const syncKey = randomUUID();
    const synced = await request(app.getHttpServer())
      .post('/api/pos/orders/sync')
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        branchId,
        orderType: 'TAKEAWAY',
        clientOrderId: syncKey,
        idempotencyKey: syncKey,
        lines: [line()],
        payments: [{ method: 'CASH', amount: created.body.grandTotal, tendered: created.body.grandTotal }],
        clientGrandTotal: created.body.grandTotal,
      })
      .expect(201);
    expectNoCost(synced.body);

    const prisma = prismaOf(app);
    const owner = await prisma.employee.findFirstOrThrow({ where: { email: 'owner@cafe-alpha.local' } });
    const shift = await prisma.shift.findFirstOrThrow({
      where: { branchId: branchQ3, status: 'OPEN' },
    }).catch(async () => {
      return prisma.shift.create({
        data: {
          tenantId: owner.tenantId,
          branchId: branchQ3,
          openedById: owner.id,
          openingCash: 100000,
          status: 'OPEN',
        },
      });
    });
    const foreign = await prisma.order.create({
      data: {
        tenantId: owner.tenantId,
        branchId: branchQ3,
        shiftId: shift.id,
        orderNo: `Q3-${randomUUID().slice(0, 8)}`,
        clientOrderId: randomUUID(),
        idempotencyKey: randomUUID(),
        orderType: 'TAKEAWAY',
        createdById: owner.id,
        status: 'OPEN',
      },
    });
    const foreignGet = await request(app.getHttpServer())
      .get(`/api/pos/orders/${foreign.id}`)
      .set({ Authorization: `Bearer ${cashierToken}` });
    expect([403, 404]).toContain(foreignGet.status);
    const foreignPay = await request(app.getHttpServer())
      .post(`/api/pos/orders/${foreign.id}/pay`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        idempotencyKey: randomUUID(),
        payments: [{ method: 'CASH', amount: 1000, tendered: 1000 }],
      });
    expect([403, 404]).toContain(foreignPay.status);
  });

  it('B6 concurrent void or refund creates one record and one cash movement', async () => {
    const created = await createOpenOrder();
    await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/pay`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        idempotencyKey: randomUUID(),
        payments: [{ method: 'CASH', amount: created.body.grandTotal, tendered: created.body.grandTotal }],
      })
      .expect(201);
    const body = { type: 'VOID', reasonText: 'Huỷ đồng thời', managerPin: '110003', prepStatus: 'QUEUED' };
    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        request(app.getHttpServer())
          .post(`/api/pos/orders/${created.body.id}/void`)
          .set({ Authorization: `Bearer ${cashierToken}` })
          .send(body),
      ),
    );
    expect(results.filter((res) => res.status === 201).length).toBe(1);
    expect(results.filter((res) => res.status >= 400).length).toBe(3);
    const prisma = prismaOf(app);
    expect(await prisma.orderVoidRefund.count({ where: { orderId: created.body.id } })).toBe(1);
    const moves = await prisma.cashMovement.findMany({
      where: { shiftId: created.body.shiftId, type: 'OUT', reason: { contains: created.body.orderNo } },
    });
    expect(moves).toHaveLength(1);
  });

  it('B11 concurrent payments create one print set and outbox retries a failed enqueue', async () => {
    const created = await createOpenOrder();
    const pay = {
      idempotencyKey: randomUUID(),
      payments: [{ method: 'CASH', amount: created.body.grandTotal, tendered: created.body.grandTotal }],
    };
    const pays = await Promise.all(
      Array.from({ length: 4 }, () =>
        request(app.getHttpServer())
          .post(`/api/pos/orders/${created.body.id}/pay`)
          .set({ Authorization: `Bearer ${cashierToken}` })
          .send(pay),
      ),
    );
    expect(pays.every((res) => res.status === 201)).toBe(true);
    const prisma = prismaOf(app);
    const receipts = await prisma.printJob.count({
      where: { orderId: created.body.id, jobType: 'RECEIPT', isReprint: false },
    });
    expect(receipts).toBe(1);

    const second = await createOpenOrder();
    const print = app.get(PrintService) as PrintService & { failNextEnqueue?: boolean };
    print.failNextEnqueue = true;
    const paid = await request(app.getHttpServer())
      .post(`/api/pos/orders/${second.body.id}/pay`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        idempotencyKey: randomUUID(),
        payments: [{ method: 'CASH', amount: second.body.grandTotal, tendered: second.body.grandTotal }],
      });
    expect(paid.status).toBe(201);
    expect(await prisma.printJob.count({ where: { orderId: second.body.id, isReprint: false } })).toBe(0);
    const pending = await prisma.outboxEvent.findFirst({
      where: {
        eventType: 'OrderPaid',
        status: 'PENDING',
        payloadJson: { path: ['orderId'], equals: second.body.id },
      },
    });
    expect(pending).toBeTruthy();
    await app.get(OutboxWorker).processPending();
    expect(await prisma.printJob.count({ where: { orderId: second.body.id, jobType: 'RECEIPT', isReprint: false } })).toBe(1);
  });

  it('C18 concurrent stocktake approve applies once', async () => {
    const prisma = prismaOf(app);
    const alpha = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    const wh = await prisma.warehouse.findFirstOrThrow({ where: { tenantId: alpha.id, branchId, isDefault: true } });
    const before = await prisma.stockBalance.findFirstOrThrow({ where: { warehouseId: wh.id, ingredientId: coffeeId } });
    const count = await request(app.getHttpServer())
      .post('/api/inventory/counts')
      .set({ Authorization: `Bearer ${ownerToken}` })
      .send({ branchId, lines: [{ ingredientId: coffeeId, countedQty: Number(before.qtyBase) - 5 }] })
      .expect(201);
    const results = await Promise.all([
      request(app.getHttpServer()).post(`/api/inventory/counts/${count.body.id}/approve`).set({ Authorization: `Bearer ${managerToken}` }),
      request(app.getHttpServer()).post(`/api/inventory/counts/${count.body.id}/approve`).set({ Authorization: `Bearer ${ownerToken}` }),
      request(app.getHttpServer()).post(`/api/inventory/counts/${count.body.id}/approve`).set({ Authorization: `Bearer ${managerToken}` }),
    ]);
    expect(results.every((res) => res.status === 201 || res.status === 200)).toBe(true);
    const after = await prisma.stockBalance.findFirstOrThrow({ where: { warehouseId: wh.id, ingredientId: coffeeId } });
    expect(Number(after.qtyBase)).toBeCloseTo(Number(before.qtyBase) - 5, 3);
    expect(await prisma.stockDoc.count({ where: { tenantId: alpha.id, docType: 'STOCKTAKE', note: `Kiểm kê ${count.body.id}` } })).toBe(1);
  });

  it('C22 PIN reset and deactivate revoke old tokens', async () => {
    const prisma = prismaOf(app);
    const cashier = await prisma.employee.findFirstOrThrow({ where: { email: 'thungan@cafe-alpha.local' } });
    const session = await login(app, 'thungan@cafe-alpha.local');
    await request(app.getHttpServer())
      .post(`/api/employees/${cashier.id}/reset-pin`)
      .set({ Authorization: `Bearer ${ownerToken}` })
      .send({ pin: '111111' })
      .expect(201);
    const stalePin = await request(app.getHttpServer())
      .get(`/api/pos/shifts/current?branchId=${branchId}`)
      .set({ Authorization: `Bearer ${session.accessToken}` });
    expect(stalePin.status).toBe(401);

    const created = await request(app.getHttpServer())
      .post('/api/employees')
      .set({ Authorization: `Bearer ${ownerToken}` })
      .send({
        fullName: 'Thu ngân tạm',
        email: `temp-cashier-${randomUUID().slice(0, 8)}@cafe-alpha.local`,
        password: 'Owner@123',
        roleCode: 'CASHIER',
        pin: '333333',
        branchIds: [branchId],
      })
      .expect(201);
    const tempLogin = await request(app.getHttpServer()).post('/api/auth/login').send({
      email: created.body.email,
      password: 'Owner@123',
      tenantCode: 'CAFE_ALPHA',
    });
    expect(tempLogin.status).toBe(201);
    await request(app.getHttpServer())
      .delete(`/api/employees/${created.body.id}`)
      .set({ Authorization: `Bearer ${ownerToken}` })
      .expect(200);
    const staleDeactivated = await request(app.getHttpServer())
      .get(`/api/pos/shifts/current?branchId=${branchId}`)
      .set({ Authorization: `Bearer ${tempLogin.body.accessToken}` });
    expect(staleDeactivated.status).toBe(401);
    cashierToken = (await login(app, 'thungan@cafe-alpha.local')).accessToken;
  });

  it('A1 pin-context returns employees only for a registered device', async () => {
    const anonymous = await request(app.getHttpServer()).get('/api/auth/pin-context?tenantCode=CAFE_ALPHA');
    expect(anonymous.status).toBe(200);
    expect(anonymous.body.employees ?? []).toHaveLength(0);

    const registered = await request(app.getHttpServer())
      .get('/api/auth/pin-context')
      .query({
        tenantCode: 'CAFE_ALPHA',
        deviceId: device.deviceId,
        deviceToken: device.deviceToken,
      });
    expect(registered.status).toBe(200);
    expect(registered.body.employees.length).toBeGreaterThan(0);

    const forged = await request(app.getHttpServer())
      .get('/api/auth/pin-context')
      .query({
        tenantCode: 'CAFE_ALPHA',
        deviceId: device.deviceId,
        deviceToken: 'forged-device-token-value',
      });
    expect(forged.body.employees ?? []).toHaveLength(0);
  });
});
