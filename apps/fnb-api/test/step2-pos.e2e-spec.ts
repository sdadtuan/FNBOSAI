import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { createApp, login, prismaOf } from './helpers';

describe('Step 2 POS payment, shift, print, tenant isolation', () => {
  let app: INestApplication;
  let cashierToken: string;
  let ownerToken: string;
  let betaToken: string;
  let branchId: string;
  let itemId: string;
  let variantM: string;
  let sugarId: string;
  let iceId: string;
  let toppingId: string;

  async function cleanupAlpha() {
    const prisma = prismaOf(app);
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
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

  async function optionIds(prisma: ReturnType<typeof prismaOf>, tenantId: string) {
    const sugar = await prisma.option.findFirstOrThrow({
      where: { tenantId, name: '50%', optionGroup: { name: 'Mức đường' } },
    });
    const ice = await prisma.option.findFirstOrThrow({
      where: { tenantId, name: 'Đá vừa', optionGroup: { name: 'Mức đá' } },
    });
    const topping = await prisma.option.findFirstOrThrow({
      where: { tenantId, name: 'Trân châu đen', optionGroup: { name: 'Topping' } },
    });
    return { sugarId: sugar.id, iceId: ice.id, toppingId: topping.id };
  }

  beforeAll(async () => {
    app = await createApp();
    await cleanupAlpha();
    const prisma = prismaOf(app);
    const cashier = await login(app, 'thungan@cafe-alpha.local');
    const owner = await login(app, 'owner@cafe-alpha.local');
    const beta = await login(app, 'owner@tea-beta.local');
    cashierToken = cashier.accessToken;
    ownerToken = owner.accessToken;
    betaToken = beta.accessToken;
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    const branch = await prisma.branch.findFirstOrThrow({ where: { tenantId: tenant.id, code: 'Q1' } });
    branchId = branch.id;
    const item = await prisma.menuItem.findFirstOrThrow({
      where: { tenantId: tenant.id, sku: 'CF-DEN' },
      include: { variants: true },
    });
    itemId = item.id;
    variantM = item.variants.find((v) => v.name === 'M')!.id;
    const opts = await optionIds(prisma, tenant.id);
    sugarId = opts.sugarId;
    iceId = opts.iceId;
    toppingId = opts.toppingId;
  });

  afterAll(async () => {
    await app.close();
  });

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

  function line(qty = 1) {
    return {
      menuItemId: itemId,
      variantId: variantM,
      optionIds: [sugarId, iceId, toppingId],
      qty,
    };
  }

  it('offline 3 cash bills sync without duplicates on replay', async () => {
    await openShift();
    const keys = [randomUUID(), randomUUID(), randomUUID()];
    const created: string[] = [];
    for (const key of keys) {
      const menu = await request(app.getHttpServer())
        .get(`/api/pos/branches/${branchId}/menu`)
        .set({ Authorization: `Bearer ${cashierToken}` })
        .expect(200);
      const den = menu.body.categories.flatMap((c: { items: { sku: string; variants: { name: string; price: number }[] }[] }) => c.items).find((i: { sku: string }) => i.sku === 'CF-DEN');
      const price = den.variants.find((v: { name: string }) => v.name === 'M').price + 8000;
      const grand = Math.round((price + Math.round(price * 0.08)) / 1000) * 1000;
      const res = await request(app.getHttpServer())
        .post('/api/pos/orders/sync')
        .set({ Authorization: `Bearer ${cashierToken}` })
        .send({
          branchId,
          orderType: 'TAKEAWAY',
          clientOrderId: randomUUID(),
          idempotencyKey: key,
          lines: [line(1)],
          payments: [{ method: 'CASH', amount: grand, tendered: grand }],
          clientGrandTotal: grand,
        })
        .expect(201);
      created.push(res.body.id);
    }
    expect(new Set(created).size).toBe(3);

    for (const [index, key] of keys.entries()) {
      const replay = await request(app.getHttpServer())
        .post('/api/pos/orders/sync')
        .set({ Authorization: `Bearer ${cashierToken}` })
        .send({
          branchId,
          orderType: 'TAKEAWAY',
          clientOrderId: randomUUID(),
          idempotencyKey: key,
          lines: [line(1)],
          payments: [{ method: 'CASH', amount: 1, tendered: 1 }],
        });
      expect(replay.status).toBe(409);
      void index;
    }

    const prisma = prismaOf(app);
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    const orders = await prisma.order.findMany({
      where: { tenantId: tenant.id, idempotencyKey: { in: keys } },
    });
    expect(orders).toHaveLength(3);
    const payments = await prisma.payment.findMany({
      where: { tenantId: tenant.id, orderId: { in: orders.map((o) => o.id) } },
    });
    expect(payments).toHaveLength(3);
  });

  it('mixed cash and transfer matches bill total and cash change', async () => {
    await openShift();
    const created = await request(app.getHttpServer())
      .post('/api/pos/orders')
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        branchId,
        orderType: 'DINE_IN',
        clientOrderId: randomUUID(),
        idempotencyKey: randomUUID(),
        lines: [line(1)],
      })
      .expect(201);
    const grand = created.body.grandTotal as number;
    const qr = 10000;
    const cash = grand - qr;
    const paid = await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/pay`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        idempotencyKey: randomUUID(),
        payments: [
          { method: 'BANK_QR', amount: qr, referenceNo: 'QR-1' },
          { method: 'CASH', amount: cash, tendered: cash + 5000 },
        ],
      })
      .expect(201);
    const sum = paid.body.payments.reduce((s: number, p: { amount: number }) => s + p.amount, 0);
    expect(sum).toBe(grand);
    const cashPay = paid.body.payments.find((p: { method: string }) => p.method === 'CASH');
    const qrPay = paid.body.payments.find((p: { method: string }) => p.method === 'BANK_QR');
    expect(cashPay.changeAmount).toBe(5000);
    expect(qrPay.changeAmount).toBe(0);
  });

  it('blocks close with open/unsynced bills, requires approval over threshold, locks closed shift', async () => {
    const shift = await openShift();
    const openOrder = await request(app.getHttpServer())
      .post('/api/pos/orders')
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        branchId,
        orderType: 'TAKEAWAY',
        clientOrderId: randomUUID(),
        idempotencyKey: randomUUID(),
        lines: [line(1)],
      })
      .expect(201);

    const blockedOpen = await request(app.getHttpServer())
      .post(`/api/pos/shifts/${shift.id}/close`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({ counts: [{ denomination: 500000, quantity: 1 }], pendingOfflineCount: 0 });
    expect(blockedOpen.status).toBe(400);

    await request(app.getHttpServer())
      .post(`/api/pos/orders/${openOrder.body.id}/pay`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        idempotencyKey: randomUUID(),
        payments: [{ method: 'CASH', amount: openOrder.body.grandTotal, tendered: openOrder.body.grandTotal }],
      })
      .expect(201);

    const blockedOffline = await request(app.getHttpServer())
      .post(`/api/pos/shifts/${shift.id}/close`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({ counts: [{ denomination: 500000, quantity: 1 }], pendingOfflineCount: 2 });
    expect(blockedOffline.status).toBe(400);

    const over = await request(app.getHttpServer())
      .post(`/api/pos/shifts/${shift.id}/close`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({ counts: [{ denomination: 1000, quantity: 1 }], pendingOfflineCount: 0 });
    expect(over.status).toBe(403);

    const closed = await request(app.getHttpServer())
      .post(`/api/pos/shifts/${shift.id}/close`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        counts: [{ denomination: 1000, quantity: 1 }],
        pendingOfflineCount: 0,
        managerPin: '110003',
      })
      .expect(201);
    expect(closed.body.status).toBe('CLOSED');

    const cashAfter = await request(app.getHttpServer())
      .post(`/api/pos/shifts/${shift.id}/cash`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({ type: 'IN', amount: 1000, reason: 'không được' });
    expect(cashAfter.status).toBe(400);

    const adjust = await request(app.getHttpServer())
      .post(`/api/pos/shifts/${shift.id}/adjustments`)
      .set({ Authorization: `Bearer ${ownerToken}` })
      .send({ amount: 1000, reason: 'Điều chỉnh sau kiểm quỹ' })
      .expect(201);
    expect(adjust.body.reason).toMatch(/Điều chỉnh/);
  });

  it('void/refund requires reason and manager PIN and writes AuditLog', async () => {
    await openShift();
    const created = await request(app.getHttpServer())
      .post('/api/pos/orders')
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        branchId,
        orderType: 'TAKEAWAY',
        clientOrderId: randomUUID(),
        idempotencyKey: randomUUID(),
        lines: [line(1)],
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

    const noReason = await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/void`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({ type: 'VOID', reasonText: '', managerPin: '110003' });
    expect(noReason.status).toBeGreaterThanOrEqual(400);

    const badPin = await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/void`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({ type: 'VOID', reasonText: 'Khách đổi ý', managerPin: '000000' });
    expect(badPin.status).toBe(403);

    const voided = await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/void`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({ type: 'VOID', reasonText: 'Khách đổi ý', managerPin: '110003', prepStatus: 'QUEUED' })
      .expect(201);
    expect(voided.body.status).toBe('VOIDED');
    expect(voided.body.voids[0].requestedBy).toBeTruthy();
    expect(voided.body.voids[0].approvedBy).toBeTruthy();

    const prisma = prismaOf(app);
    const audits = await prisma.auditLog.findMany({
      where: { entityId: created.body.id, action: 'ORDER_VOID' },
    });
    expect(audits.length).toBeGreaterThan(0);
  });

  it('3-cup order creates 1 receipt, 1 brew ticket, 3 labels and can reprint after printer failure', async () => {
    await openShift();
    const created = await request(app.getHttpServer())
      .post('/api/pos/orders')
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        branchId,
        orderType: 'TAKEAWAY',
        clientOrderId: randomUUID(),
        idempotencyKey: randomUUID(),
        lines: [line(3)],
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

    const jobs = await request(app.getHttpServer())
      .get(`/api/pos/print-jobs?orderId=${created.body.id}`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .expect(200);
    const receipt = jobs.body.filter((j: { jobType: string }) => j.jobType === 'RECEIPT');
    const bar = jobs.body.filter((j: { jobType: string }) => j.jobType === 'BAR');
    const labels = jobs.body.filter((j: { jobType: string }) => j.jobType === 'LABEL');
    expect(receipt).toHaveLength(1);
    expect(bar).toHaveLength(1);
    expect(labels).toHaveLength(3);
    expect(labels[0].payloadJson.itemName).toBe('Cà phê đen');
    expect(labels[0].payloadJson.size).toBe('M');
    expect(labels[0].payloadJson.sugar).toBe('50%');
    expect(labels[0].payloadJson.ice).toBe('Đá vừa');
    expect(labels[0].payloadJson.toppings).toEqual(expect.arrayContaining(['Trân châu đen']));

    await request(app.getHttpServer())
      .post(`/api/pos/print-jobs/orders/${created.body.id}/simulate-fail`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .expect(201);

    const reprint = await request(app.getHttpServer())
      .post(`/api/pos/print-jobs/${receipt[0].id}/reprint`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .expect(201);
    expect(reprint.body.isReprint).toBe(true);
    expect(reprint.body.payloadJson.mark).toBe('IN LẠI');

    const prisma = prismaOf(app);
    const audits = await prisma.auditLog.findMany({
      where: { action: 'PRINT_REPRINT', entityId: reprint.body.id },
    });
    expect(audits.length).toBeGreaterThan(0);

    const unauth = await request(app.getHttpServer()).get('/api/print-bridge/jobs');
    expect(unauth.status).toBe(403);
  });

  it('two tenants cannot read or write each other orders, payments, shifts, or print jobs', async () => {
    await openShift();
    const created = await request(app.getHttpServer())
      .post('/api/pos/orders')
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        branchId,
        orderType: 'TAKEAWAY',
        clientOrderId: randomUUID(),
        idempotencyKey: randomUUID(),
        lines: [line(1)],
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

    const jobs = await request(app.getHttpServer())
      .get(`/api/pos/print-jobs?orderId=${created.body.id}`)
      .set({ Authorization: `Bearer ${cashierToken}` })
      .expect(200);
    const shift = await request(app.getHttpServer())
      .get(`/api/pos/shifts/current?branchId=${branchId}`)
      .set({ Authorization: `Bearer ${cashierToken}` });

    const betaAuth = { Authorization: `Bearer ${betaToken}` };
    const orderGet = await request(app.getHttpServer()).get(`/api/pos/orders/${created.body.id}`).set(betaAuth);
    expect([403, 404]).toContain(orderGet.status);

    const pay = await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/pay`)
      .set(betaAuth)
      .send({
        idempotencyKey: randomUUID(),
        payments: [{ method: 'CASH', amount: 1000, tendered: 1000 }],
      });
    expect([403, 404]).toContain(pay.status);

    const shiftClose = await request(app.getHttpServer())
      .post(`/api/pos/shifts/${shift.body.id}/close`)
      .set(betaAuth)
      .send({ counts: [], pendingOfflineCount: 0 });
    expect([403, 404]).toContain(shiftClose.status);

    const reprint = await request(app.getHttpServer())
      .post(`/api/pos/print-jobs/${jobs.body[0].id}/reprint`)
      .set(betaAuth);
    expect([403, 404]).toContain(reprint.status);
  });
});
