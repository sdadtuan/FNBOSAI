import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { createApp, login, prismaOf } from './helpers';

describe('Pre-step 5 device registration and concurrent print set', () => {
  let app: INestApplication;
  let ownerToken: string;
  let managerToken: string;
  let cashierToken: string;
  let branchId: string;
  let branchQ3: string;
  let itemId: string;
  let variantM: string;
  let sugarId: string;
  let iceId: string;
  let toppingId: string;

  beforeAll(async () => {
    app = await createApp();
    const prisma = prismaOf(app);
    ownerToken = (await login(app, 'owner@cafe-alpha.local')).accessToken;
    managerToken = (await login(app, 'qlcn@cafe-alpha.local')).accessToken;
    cashierToken = (await login(app, 'thungan@cafe-alpha.local')).accessToken;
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
  });

  afterAll(async () => {
    await app.close();
  });

  it('rejects anonymous POS device registration', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/auth/pos-device')
      .send({ tenantCode: 'CAFE_ALPHA', branchId, name: 'Anonymous POS' });
    expect(res.status).toBeGreaterThanOrEqual(401);
    expect(res.body.deviceToken).toBeUndefined();
  });

  it('lets owner or branch manager register and revoke a device; cashier cannot', async () => {
    const cashierReg = await request(app.getHttpServer())
      .post('/api/pos/devices')
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({ branchId, name: 'Cashier POS' });
    expect(cashierReg.status).toBe(403);

    const managerReg = await request(app.getHttpServer())
      .post('/api/pos/devices')
      .set({ Authorization: `Bearer ${managerToken}` })
      .send({ branchId, name: 'Manager POS' })
      .expect(201);
    expect(managerReg.body.deviceId || managerReg.body.id).toBeTruthy();
    expect(managerReg.body.deviceToken || managerReg.body.token).toBeTruthy();

    const foreign = await request(app.getHttpServer())
      .post('/api/pos/devices')
      .set({ Authorization: `Bearer ${managerToken}` })
      .send({ branchId: branchQ3, name: 'Q3 POS' });
    expect([403, 404]).toContain(foreign.status);

    const ownerReg = await request(app.getHttpServer())
      .post('/api/pos/devices')
      .set({ Authorization: `Bearer ${ownerToken}` })
      .send({ branchId, name: 'Owner POS' })
      .expect(201);
    const deviceId = ownerReg.body.deviceId || ownerReg.body.id;
    const deviceToken = ownerReg.body.deviceToken || ownerReg.body.token;

    const ctx = await request(app.getHttpServer())
      .get('/api/auth/pin-context')
      .query({ tenantCode: 'CAFE_ALPHA' })
      .set({ 'X-Device-Id': deviceId, 'X-Device-Token': deviceToken });
    expect(ctx.body.employees.length).toBeGreaterThan(0);

    await request(app.getHttpServer())
      .post(`/api/pos/devices/${deviceId}/revoke`)
      .set({ Authorization: `Bearer ${ownerToken}` })
      .expect(201);

    const revokedCtx = await request(app.getHttpServer())
      .get('/api/auth/pin-context')
      .query({ tenantCode: 'CAFE_ALPHA' })
      .set({ 'X-Device-Id': deviceId, 'X-Device-Token': deviceToken });
    expect(revokedCtx.body.employees ?? []).toHaveLength(0);

    const prisma = prismaOf(app);
    const cashier = await prisma.employee.findFirstOrThrow({ where: { email: 'thungan@cafe-alpha.local' } });
    const pin = await request(app.getHttpServer()).post('/api/auth/pin-login').send({
      tenantCode: 'CAFE_ALPHA',
      branchId,
      employeeId: cashier.id,
      pin: '111111',
      deviceId,
      deviceToken,
    });
    expect(pin.status).toBeGreaterThanOrEqual(401);
  });

  it('creates one receipt, one brew ticket, and one label per cup when payments race', async () => {
    const prisma = prismaOf(app);
    const current = await request(app.getHttpServer())
      .get(`/api/pos/shifts/current?branchId=${branchId}`)
      .set({ Authorization: `Bearer ${cashierToken}` });
    if (!current.body?.id) {
      await request(app.getHttpServer())
        .post('/api/pos/shifts/open')
        .set({ Authorization: `Bearer ${cashierToken}` })
        .send({ branchId, openingCash: 500000 })
        .expect(201);
    }
    const created = await request(app.getHttpServer())
      .post('/api/pos/orders')
      .set({ Authorization: `Bearer ${cashierToken}` })
      .send({
        branchId,
        orderType: 'TAKEAWAY',
        clientOrderId: randomUUID(),
        idempotencyKey: randomUUID(),
        lines: [{ menuItemId: itemId, variantId: variantM, optionIds: [sugarId, iceId, toppingId], qty: 3 }],
      })
      .expect(201);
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
    expect(await prisma.printJob.count({ where: { orderId: created.body.id, jobType: 'RECEIPT', isReprint: false } })).toBe(1);
    expect(await prisma.printJob.count({ where: { orderId: created.body.id, jobType: 'BAR', isReprint: false } })).toBe(1);
    expect(await prisma.printJob.count({ where: { orderId: created.body.id, jobType: 'LABEL', isReprint: false } })).toBe(3);
  });
});
