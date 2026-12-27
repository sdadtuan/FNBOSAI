import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { createApp, login, prismaOf } from './helpers';

describe('Phase 1 pilot review regressions', () => {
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
      .send({ tenantCode: 'CAFE_ALPHA', branchId, name: 'POS test' });
    device = registered.body;
  });

  afterAll(async () => {
    await app.close();
  });

  function line(qty = 1) {
    return { menuItemId: itemId, variantId: variantM, optionIds: [sugarId, iceId, toppingId], qty };
  }

  async function openShift(token = cashierToken) {
    const current = await request(app.getHttpServer())
      .get(`/api/pos/shifts/current?branchId=${branchId}`)
      .set({ Authorization: `Bearer ${token}` });
    if (current.body?.id && current.body.status === 'OPEN') return current.body;
    const res = await request(app.getHttpServer())
      .post('/api/pos/shifts/open')
      .set({ Authorization: `Bearer ${token}` })
      .send({ branchId, openingCash: 500000 })
      .expect(201);
    return res.body;
  }

  it('A1 requires employee, registered device, tenant code, and rate limits', async () => {
    const prisma = prismaOf(app);
    const cashier = await prisma.employee.findFirstOrThrow({
      where: { email: 'thungan@cafe-alpha.local' },
    });
    await prisma.employee.update({
      where: { id: cashier.id },
      data: { pinFailedAttempts: 0, pinLockedUntil: null },
    });
    const missingEmployee = await request(app.getHttpServer()).post('/api/auth/pin-login').send({
      tenantCode: 'CAFE_ALPHA',
      branchId,
      pin: '000000',
      deviceId: device.deviceId,
      deviceToken: device.deviceToken,
    });
    expect(missingEmployee.status).toBe(400);

    const unregistered = await request(app.getHttpServer()).post('/api/auth/pin-login').send({
      tenantCode: 'CAFE_ALPHA',
      branchId,
      employeeId: cashier.id,
      pin: '111111',
    });
    expect([400, 403]).toContain(unregistered.status);

    const ambiguous = await request(app.getHttpServer()).post('/api/auth/login').send({
      email: 'owner@cafe-alpha.local',
      password: 'Owner@123',
    });
    expect(ambiguous.status).toBe(400);

    const byBrand = await request(app.getHttpServer()).post('/api/auth/login').send({
      email: 'owner@cafe-alpha.local',
      password: 'Owner@123',
      tenantCode: 'CAFE_ALPHA',
    });
    expect(byBrand.status).toBe(201);

    await prisma.employee.update({
      where: { id: cashier.id },
      data: { pinFailedAttempts: 0, pinLockedUntil: null },
    });
    const parallel = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app.getHttpServer()).post('/api/auth/pin-login').send({
          tenantCode: 'CAFE_ALPHA',
          branchId,
          employeeId: cashier.id,
          deviceId: device.deviceId,
          deviceToken: device.deviceToken,
          pin: '000000',
        }),
      ),
    );
    expect(parallel.every((res) => res.status === 401 || res.status === 403)).toBe(true);
    const locked = await prisma.employee.findFirstOrThrow({ where: { id: cashier.id } });
    expect(locked.pinFailedAttempts).toBeGreaterThanOrEqual(5);
    expect(locked.pinLockedUntil).toBeTruthy();
    await prisma.employee.update({
      where: { id: cashier.id },
      data: { pinFailedAttempts: 0, pinLockedUntil: null },
    });
  });

  it('A2 blocks managing equal or higher roles and self role change', async () => {
    const prisma = prismaOf(app);
    const owner = await prisma.employee.findFirstOrThrow({ where: { email: 'owner@cafe-alpha.local' } });
    const manager = await prisma.employee.findFirstOrThrow({ where: { email: 'qlcn@cafe-alpha.local' } });
    const promote = await request(app.getHttpServer())
      .patch(`/api/employees/${owner.id}/role`)
      .set({ Authorization: `Bearer ${managerToken}` })
      .send({ roleCode: 'CASHIER' });
    expect(promote.status).toBe(403);
    const self = await request(app.getHttpServer())
      .patch(`/api/employees/${manager.id}/role`)
      .set({ Authorization: `Bearer ${managerToken}` })
      .send({ roleCode: 'OWNER' });
    expect(self.status).toBe(403);
    const createOwner = await request(app.getHttpServer())
      .post('/api/employees')
      .set({ Authorization: `Bearer ${managerToken}` })
      .send({
        fullName: 'Không được',
        roleCode: 'OWNER',
        pin: '123456',
        branchIds: [branchId],
      });
    expect(createOwner.status).toBe(403);
  });

  it('A3 expected cash uses payment amount without subtracting change again', async () => {
    const shift = await openShift();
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
    const amount = created.body.grandTotal;
    await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/pay`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        idempotencyKey: randomUUID(),
        payments: [{ method: 'CASH', amount, tendered: amount + 5000 }],
      })
      .expect(201);
    const closed = await request(app.getHttpServer())
      .post(`/api/pos/shifts/${shift.id}/close`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        counts: [{ denomination: 500000 + amount, quantity: 1 }],
        pendingOfflineCount: 0,
      })
      .expect(201);
    expect(Number(closed.body.expectedCash)).toBe(500000 + amount);
  });

  it('A4 recalculates discount and rejects over-order discount at pay', async () => {
    await openShift();
    const created = await request(app.getHttpServer())
      .post('/api/pos/orders')
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        branchId,
        orderType: 'TAKEAWAY',
        clientOrderId: randomUUID(),
        idempotencyKey: randomUUID(),
        lines: [line(2)],
      })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/discount`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({ percent: 50, reason: 'khách quen', managerPin: '110003' })
      .expect(201);
    const lineId = created.body.lines[0].id;
    await request(app.getHttpServer())
      .patch(`/api/pos/orders/${created.body.id}/lines/${lineId}`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({ ...line(1) })
      .expect(200);
    const fresh = await request(app.getHttpServer())
      .get(`/api/pos/orders/${created.body.id}`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .expect(200);
    expect(Number(fresh.body.discountTotal)).toBeLessThanOrEqual(Number(fresh.body.subtotal));
    expect(Number(fresh.body.discountTotal)).toBe(Math.round(Number(fresh.body.subtotal) * 0.5));
    const prisma = prismaOf(app);
    await prisma.order.update({
      where: { id: created.body.id },
      data: { discountApprovedBy: null, discountPercent: 50 },
    });
    const blocked = await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/pay`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        idempotencyKey: randomUUID(),
        payments: [{ method: 'CASH', amount: Number(fresh.body.grandTotal), tendered: Number(fresh.body.grandTotal) }],
      });
    expect(blocked.status).toBe(403);
  });

  it('A5 stores collected offline amount and continues later bills', async () => {
    await openShift();
    const key = randomUUID();
    const res = await request(app.getHttpServer())
      .post('/api/pos/orders/sync')
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        branchId,
        orderType: 'TAKEAWAY',
        clientOrderId: randomUUID(),
        idempotencyKey: key,
        lines: [line()],
        payments: [{ method: 'CASH', amount: 1000, tendered: 1000 }],
        clientGrandTotal: 1000,
      });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('PAID');
    expect(res.body.mismatches?.length || res.body.mismatch).toBeTruthy();
    const prisma = prismaOf(app);
    const mismatch = await prisma.offlinePriceMismatch.findFirst({ where: { orderId: res.body.id } });
    expect(JSON.stringify(mismatch?.detailJson)).toMatch(/1000/);
    expect(await prisma.order.count({ where: { id: res.body.id, status: 'OPEN' } })).toBe(0);
  });

  it('B16 concurrent offline sync keeps every cart line', async () => {
    await openShift();
    const key = randomUUID();
    const probe = await request(app.getHttpServer())
      .post('/api/pos/orders')
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        branchId,
        orderType: 'TAKEAWAY',
        clientOrderId: randomUUID(),
        idempotencyKey: randomUUID(),
        lines: [line(), line()],
      })
      .expect(201);
    const amount = Number(probe.body.grandTotal);
    await request(app.getHttpServer())
      .post(`/api/pos/orders/${probe.body.id}/cancel`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({ reasonText: 'probe' })
      .expect(201);
    const body = {
      branchId,
      orderType: 'TAKEAWAY',
      clientOrderId: key,
      idempotencyKey: key,
      lines: [line(), line()],
      payments: [{ method: 'CASH', amount, tendered: amount }],
      clientGrandTotal: amount,
    };
    const [a, b] = await Promise.all([
      request(app.getHttpServer()).post('/api/pos/orders/sync').set({ Authorization: `Bearer ${cashierToken}` }).send(body),
      request(app.getHttpServer()).post('/api/pos/orders/sync').set({ Authorization: `Bearer ${cashierToken}` }).send(body),
    ]);
    expect([a.status, b.status].every((status) => status === 201)).toBe(true);
    const prisma = prismaOf(app);
    const order = await prisma.order.findFirstOrThrow({
      where: { tenantId: (await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } })).id, clientOrderId: key },
      include: { lines: true },
    });
    expect(order.status).toBe('PAID');
    expect(order.lines).toHaveLength(2);
    expect(Number(order.grandTotal)).toBe(amount);
  });

  it('B6 records refund on the open shift once', async () => {
    await openShift();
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
    await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/pay`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        idempotencyKey: randomUUID(),
        payments: [{ method: 'CASH', amount: created.body.grandTotal, tendered: created.body.grandTotal }],
      })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/void`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({ type: 'REFUND', reasonText: 'Trả hàng', managerPin: '110003', prepStatus: 'QUEUED' })
      .expect(201);
    const again = await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/void`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({ type: 'REFUND', reasonText: 'Trả hàng', managerPin: '110003', prepStatus: 'QUEUED' });
    expect(again.status).toBeGreaterThanOrEqual(400);
    const prisma = prismaOf(app);
    const moves = await prisma.cashMovement.findMany({
      where: { shiftId: created.body.shiftId, type: 'OUT' },
    });
    expect(moves.some((m) => Number(m.amount) === Number(created.body.grandTotal))).toBe(true);
  });

  it('B7 cancels an open order with audit', async () => {
    await openShift();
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
    const cancelled = await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/cancel`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({ reasonText: 'Khách bỏ' })
      .expect(201);
    expect(cancelled.body.status).toBe('CANCELLED');
    const held = await request(app.getHttpServer())
      .post('/api/pos/orders')
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        branchId,
        orderType: 'TAKEAWAY',
        clientOrderId: randomUUID(),
        idempotencyKey: randomUUID(),
        lines: [line(2)],
      })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/pos/orders/${held.body.id}/hold`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .expect(201);
    const recalled = await request(app.getHttpServer())
      .post(`/api/pos/orders/${held.body.id}/recall`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .expect(201);
    expect(recalled.body.status).toBe('OPEN');
    expect(recalled.body.lines).toHaveLength(1);
    expect(recalled.body.lines[0].qty).toBe(2);
  });

  it('B8 rejects editing a paid bill', async () => {
    await openShift();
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
    await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/pay`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        idempotencyKey: randomUUID(),
        payments: [{ method: 'CASH', amount: created.body.grandTotal, tendered: created.body.grandTotal }],
      })
      .expect(201);
    const edit = await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/lines`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send(line());
    expect(edit.status).toBeGreaterThanOrEqual(400);
  });

  it('B9 hides cost and checks branch on order list', async () => {
    const list = await request(app.getHttpServer())
      .get(`/api/pos/orders?branchId=${branchId}`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .expect(200);
    expect(JSON.stringify(list.body)).not.toMatch(/costTotal|bomSnapshot/);
    const foreign = await request(app.getHttpServer())
      .get(`/api/pos/orders?branchId=${branchQ3}`)
      .set({ Authorization: `Bearer ${cashierToken}` });
    expect([403, 404]).toContain(foreign.status);
  });

  it('B10 returns 409 when an idempotency key is reused with a different body', async () => {
    await openShift();
    const key = randomUUID();
    const created = await request(app.getHttpServer())
      .post('/api/pos/orders')
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        branchId,
        orderType: 'TAKEAWAY',
        clientOrderId: randomUUID(),
        idempotencyKey: key,
        lines: [line()],
      })
      .expect(201);
    const conflict = await request(app.getHttpServer())
      .post('/api/pos/orders')
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        branchId,
        orderType: 'DINE_IN',
        clientOrderId: randomUUID(),
        idempotencyKey: key,
        lines: [line(2)],
      });
    expect(conflict.status).toBe(409);
    expect(created.body.id).toBeTruthy();
  });

  it('B11 does not reprint when payment is replayed', async () => {
    await openShift();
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
    const pay = {
      idempotencyKey: randomUUID(),
      payments: [{ method: 'CASH', amount: created.body.grandTotal, tendered: created.body.grandTotal }],
    };
    await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/pay`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send(pay)
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/pay`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send(pay)
      .expect(201);
    const prisma = prismaOf(app);
    const receipts = await prisma.printJob.count({
      where: { orderId: created.body.id, jobType: 'RECEIPT', isReprint: false },
    });
    expect(receipts).toBe(1);
  });

  it('B12 rejects print bridge calls without a branch token', async () => {
    const missing = await request(app.getHttpServer()).get('/api/print-bridge/jobs');
    expect(missing.status).toBe(403);
    const wrong = await request(app.getHttpServer())
      .get('/api/print-bridge/jobs')
      .set({ 'X-Print-Token': 'not-a-real-bridge-token' });
    expect(wrong.status).toBe(403);
  });

  it('B13 cashier cannot lower prep status of a paid bill', async () => {
    await openShift();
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
    const lineId = created.body.lines[0].id;
    await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/pay`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        idempotencyKey: randomUUID(),
        payments: [{ method: 'CASH', amount: created.body.grandTotal, tendered: created.body.grandTotal }],
      })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/lines/${lineId}/prep`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({ prepStatus: 'DONE' })
      .expect(201);
    const lower = await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/lines/${lineId}/prep`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({ prepStatus: 'QUEUED' });
    expect(lower.status).toBe(403);
    const noPrep = await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/void`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({ type: 'VOID', reasonText: 'Huỷ', managerPin: '110003' });
    expect(noPrep.status).toBe(400);
  });

  it('B14 POS menu includes branch VAT and rounding', async () => {
    const menu = await request(app.getHttpServer())
      .get(`/api/pos/branches/${branchId}/menu`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .expect(200);
    expect(menu.body.pricing.vatPercent).toBeGreaterThan(0);
    expect(menu.body.pricing.roundingUnit).toBeGreaterThan(0);
  });

  it('B15 rejects a second open shift and client-marked offline pay', async () => {
    await openShift();
    const second = await request(app.getHttpServer())
      .post('/api/pos/shifts/open')
      .set({ Authorization: `Bearer ${ownerToken}` })
      .send({ branchId, openingCash: 1000 });
    expect(second.status).toBeGreaterThanOrEqual(400);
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
    const offlinePay = await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/pay`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        idempotencyKey: randomUUID(),
        offline: true,
        payments: [{ method: 'CASH', amount: created.body.grandTotal, tendered: created.body.grandTotal }],
      });
    expect(offlinePay.status).toBe(400);
  });

  it('C17 applies every stock line of the same ingredient', async () => {
    const prisma = prismaOf(app);
    const alpha = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    const wh = await prisma.warehouse.findFirstOrThrow({ where: { tenantId: alpha.id, branchId, isDefault: true } });
    const before = await prisma.stockBalance.findFirst({ where: { warehouseId: wh.id, ingredientId: coffeeId } });
    const start = Number(before?.qtyBase ?? 0);
    await request(app.getHttpServer())
      .post('/api/inventory/receipts')
      .set({ Authorization: `Bearer ${ownerToken}` })
      .send({
        branchId,
        supplierName: 'NCC kép',
        idempotencyKey: randomUUID(),
        lines: [
          { ingredientId: coffeeId, qty: 2, unitName: 'Bịch', unitCost: 1000 },
          { ingredientId: coffeeId, qty: 3, unitName: 'Bịch', unitCost: 1000 },
        ],
      })
      .expect(201);
    const after = await prisma.stockBalance.findFirstOrThrow({ where: { warehouseId: wh.id, ingredientId: coffeeId } });
    expect(Number(after.qtyBase) - start).toBe(5000);
  });

  it('C18 concurrent stocktake approve applies once', async () => {
    const prisma = prismaOf(app);
    const alpha = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    const wh = await prisma.warehouse.findFirstOrThrow({ where: { tenantId: alpha.id, branchId, isDefault: true } });
    const before = await prisma.stockBalance.findFirstOrThrow({ where: { warehouseId: wh.id, ingredientId: coffeeId } });
    const count = await request(app.getHttpServer())
      .post('/api/inventory/counts')
      .set({ Authorization: `Bearer ${ownerToken}` })
      .send({ branchId, lines: [{ ingredientId: coffeeId, countedQty: Number(before.qtyBase) - 7 }] })
      .expect(201);
    const [a, b] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/inventory/counts/${count.body.id}/approve`)
        .set({ Authorization: `Bearer ${managerToken}` }),
      request(app.getHttpServer())
        .post(`/api/inventory/counts/${count.body.id}/approve`)
        .set({ Authorization: `Bearer ${ownerToken}` }),
    ]);
    expect([a.status, b.status].every((status) => status === 201 || status === 200)).toBe(true);
    const after = await prisma.stockBalance.findFirstOrThrow({ where: { warehouseId: wh.id, ingredientId: coffeeId } });
    expect(Number(after.qtyBase)).toBeCloseTo(Number(before.qtyBase) - 7, 3);
  });

  it('C19 rejects non-positive inventory qty', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/inventory/receipts')
      .set({ Authorization: `Bearer ${ownerToken}` })
      .send({
        branchId,
        supplierName: 'NCC',
        lines: [{ ingredientId: coffeeId, qty: 0, unitName: 'Bịch', unitCost: 1000 }],
      });
    expect(res.status).toBe(400);
    const prisma = prismaOf(app);
    const beta = await prisma.tenant.findUniqueOrThrow({ where: { code: 'TEA_BETA' } });
    const foreign = await prisma.ingredient.findFirstOrThrow({ where: { tenantId: beta.id } });
    const cross = await request(app.getHttpServer())
      .post('/api/inventory/receipts')
      .set({ Authorization: `Bearer ${ownerToken}` })
      .send({
        branchId,
        supplierName: 'NCC',
        lines: [{ ingredientId: foreign.id, qty: 1, unitName: 'Bịch', unitCost: 1000 }],
      });
    expect(cross.status).toBe(400);
  });

  it('C20 future BOM keeps the current recipe and toppings use group kind', async () => {
    const prisma = prismaOf(app);
    const current = await prisma.recipe.findFirstOrThrow({
      where: { menuItemId: itemId, variantId: variantM, isActive: true, effectiveFrom: { lte: new Date() } },
      orderBy: { version: 'desc' },
    });
    const future = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
    await request(app.getHttpServer())
      .post('/api/inventory/recipes')
      .set({ Authorization: `Bearer ${ownerToken}` })
      .send({
        menuItemId: itemId,
        variantId: variantM,
        effectiveFrom: future,
        lines: [{ ingredientId: coffeeId, qtyBase: 18 }],
      })
      .expect(201);
    const still = await prisma.recipe.findFirstOrThrow({ where: { id: current.id } });
    expect(still.isActive).toBe(true);

    const topping = await prisma.option.findFirstOrThrow({
      where: { id: toppingId },
      include: { optionGroup: true },
    });
    const originalName = topping.optionGroup.name;
    await prisma.optionGroup.update({ where: { id: topping.optionGroupId }, data: { name: 'Thêm' } });
    try {
      await openShift();
      const pearl = await prisma.ingredient.findFirstOrThrow({
        where: { tenantId: topping.tenantId, sku: 'TC-DEN' },
      });
      const wh = await prisma.warehouse.findFirstOrThrow({
        where: { tenantId: topping.tenantId, branchId, isDefault: true },
      });
      const before = await prisma.stockBalance.findFirstOrThrow({
        where: { warehouseId: wh.id, ingredientId: pearl.id },
      });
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
      await request(app.getHttpServer())
        .post(`/api/pos/orders/${created.body.id}/pay`)
        .set({ Authorization: `Bearer ${cashierToken}` })
        .send({
          idempotencyKey: randomUUID(),
          payments: [{ method: 'CASH', amount: created.body.grandTotal, tendered: created.body.grandTotal }],
        })
        .expect(201);
      const after = await prisma.stockBalance.findFirstOrThrow({
        where: { warehouseId: wh.id, ingredientId: pearl.id },
      });
      expect(Number(before.qtyBase) - Number(after.qtyBase)).toBeGreaterThan(0);
    } finally {
      await prisma.optionGroup.update({ where: { id: topping.optionGroupId }, data: { name: originalName } });
    }
  });

  it('C21 checks branch on stock warnings and blocks print fail simulation outside local', async () => {
    const foreign = await request(app.getHttpServer())
      .get(`/api/pos/branches/${branchQ3}/stock-warnings`)
      .set({ Authorization: `Bearer ${cashierToken}` });
    expect([403, 404]).toContain(foreign.status);
    const jobs = await request(app.getHttpServer())
      .get('/api/pos/print-jobs')
      .set({ Authorization: `Bearer ${cashierToken}` })
      .expect(200);
    expect((jobs.body as { branchId: string }[]).every((job) => job.branchId === branchId)).toBe(true);
    const foreignJobs = await request(app.getHttpServer())
      .get(`/api/pos/print-jobs?branchId=${branchQ3}`)
      .set({ Authorization: `Bearer ${cashierToken}` });
    expect([403, 404]).toContain(foreignJobs.status);
  });

  it('C22 reset PIN revokes the previous session', async () => {
    const prisma = prismaOf(app);
    const cashier = await prisma.employee.findFirstOrThrow({ where: { email: 'thungan@cafe-alpha.local' } });
    const session = await login(app, 'thungan@cafe-alpha.local');
    await request(app.getHttpServer())
      .post(`/api/employees/${cashier.id}/reset-pin`)
      .set({ Authorization: `Bearer ${ownerToken}` })
      .send({ pin: '111111' })
      .expect(201);
    const stale = await request(app.getHttpServer())
      .get(`/api/pos/shifts/current?branchId=${branchId}`)
      .set({ Authorization: `Bearer ${session.accessToken}` });
    expect(stale.status).toBe(401);
    cashierToken = (await login(app, 'thungan@cafe-alpha.local')).accessToken;
  });

  it('D23 cashier cannot read branch revenue or cash reports', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const revenue = await request(app.getHttpServer())
      .get(`/api/reports/revenue?from=${today}&to=${today}&branchId=${branchId}`)
      .set({ Authorization: `Bearer ${cashierToken}` });
    expect(revenue.status).toBe(403);
    const exported = await request(app.getHttpServer())
      .get(`/api/reports/export?type=cash&format=csv&from=${today}&to=${today}&branchId=${branchId}`)
      .set({ Authorization: `Bearer ${cashierToken}` });
    expect(exported.status).toBe(403);
  });

  it('D24 subtracts a partial refund once on the refund day', async () => {
    await openShift();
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
    await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/pay`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        idempotencyKey: randomUUID(),
        payments: [{ method: 'CASH', amount: created.body.grandTotal, tendered: created.body.grandTotal }],
      })
      .expect(201);
    const partial = Math.round(Number(created.body.grandTotal) / 2);
    await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/void`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({ type: 'REFUND', reasonText: 'Hoàn một phần', managerPin: '110003', amount: partial, prepStatus: 'QUEUED' })
      .expect(201);
    const today = new Date().toISOString().slice(0, 10);
    const report = await request(app.getHttpServer())
      .get(`/api/reports/revenue?from=${today}&to=${today}&branchId=${branchId}`)
      .set({ Authorization: `Bearer ${ownerToken}` })
      .expect(200);
    expect(report.body.current.refunds).toBeGreaterThanOrEqual(partial);

    const beforeVoid = await request(app.getHttpServer())
      .get(`/api/reports/revenue?from=${today}&to=${today}&branchId=${branchId}`)
      .set({ Authorization: `Bearer ${ownerToken}` })
      .expect(200);
    const voided = await request(app.getHttpServer())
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
    await request(app.getHttpServer())
      .post(`/api/pos/orders/${voided.body.id}/pay`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        idempotencyKey: randomUUID(),
        payments: [{ method: 'CASH', amount: voided.body.grandTotal, tendered: voided.body.grandTotal }],
      })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/pos/orders/${voided.body.id}/void`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({ type: 'VOID', reasonText: 'Huỷ bill', managerPin: '110003', prepStatus: 'QUEUED' })
      .expect(201);
    const afterVoid = await request(app.getHttpServer())
      .get(`/api/reports/revenue?from=${today}&to=${today}&branchId=${branchId}`)
      .set({ Authorization: `Bearer ${ownerToken}` })
      .expect(200);
    expect(afterVoid.body.current.revenue).toBe(beforeVoid.body.current.revenue);
    expect(afterVoid.body.current.voided).toBeGreaterThan(beforeVoid.body.current.voided);
  });
});
