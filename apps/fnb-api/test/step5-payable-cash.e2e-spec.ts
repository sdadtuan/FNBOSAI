import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { createApp, login, prismaOf } from './helpers';

describe('Step 5 payable cash posting', () => {
  let app: INestApplication;
  let ownerToken: string;
  let accountantToken: string;
  let betaOwnerToken: string;
  let branchId: string;
  let coffeeId: string;

  beforeAll(async () => {
    app = await createApp();
    const prisma = prismaOf(app);
    ownerToken = (await login(app, 'owner@cafe-alpha.local')).accessToken;
    accountantToken = (await login(app, 'ketoan@cafe-alpha.local')).accessToken;
    betaOwnerToken = (await login(app, 'owner@tea-beta.local')).accessToken;
    const alpha = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    branchId = (await prisma.branch.findFirstOrThrow({ where: { tenantId: alpha.id, code: 'Q1' } })).id;
    coffeeId = (await prisma.ingredient.findFirstOrThrow({ where: { tenantId: alpha.id, sku: 'CF-BOT' } })).id;
  });

  afterAll(async () => {
    await app.close();
  });

  function auth(token: string) {
    return { Authorization: `Bearer ${token}` };
  }

  async function unpaidPayable(amountQty = 2) {
    const supplier = await request(app.getHttpServer())
      .post('/api/finance/suppliers')
      .set(auth(ownerToken))
      .send({ name: `NCC quỹ ${randomUUID().slice(0, 6)}` })
      .expect(201);
    const receipt = await request(app.getHttpServer())
      .post('/api/inventory/receipts')
      .set(auth(ownerToken))
      .send({
        branchId,
        supplierName: supplier.body.name,
        supplierId: supplier.body.id,
        unpaid: true,
        lines: [{ ingredientId: coffeeId, qty: amountQty, unitName: 'G', unitCost: 1000 }],
      })
      .expect(201);
    const payables = await request(app.getHttpServer()).get('/api/finance/payables').set(auth(accountantToken)).expect(200);
    const row = payables.body.find((p: { stockDocId: string }) => p.stockDocId === receipt.body.id);
    expect(row).toBeTruthy();
    return row as { id: string; remaining: number };
  }

  it('posts selected cash account in the same payment, stays idempotent, and does not double-count P&L', async () => {
    const payable = await unpaidPayable();
    const accountsBefore = await request(app.getHttpServer())
      .get(`/api/finance/cash-accounts?branchId=${branchId}`)
      .set(auth(ownerToken))
      .expect(200);
    const bankBefore = Number(accountsBefore.body.find((a: { type: string }) => a.type === 'BANK').balance);
    const pnlBefore = await request(app.getHttpServer())
      .get(`/api/finance/pnl?branchId=${branchId}&from=2026-12-01&to=2026-12-31`)
      .set(auth(ownerToken))
      .expect(200);
    const key = randomUUID();
    const paid = await request(app.getHttpServer())
      .post(`/api/finance/payables/${payable.id}/pay`)
      .set(auth(accountantToken))
      .send({ amount: 500, cashAccountType: 'BANK', idempotencyKey: key })
      .expect(201);
    expect(Number(paid.body.find((p: { id: string }) => p.id === payable.id).remaining)).toBe(Number(payable.remaining) - 500);

    const replay = await request(app.getHttpServer())
      .post(`/api/finance/payables/${payable.id}/pay`)
      .set(auth(accountantToken))
      .send({ amount: 500, cashAccountType: 'BANK', idempotencyKey: key })
      .expect(201);
    expect(Number(replay.body.find((p: { id: string }) => p.id === payable.id).remaining)).toBe(Number(payable.remaining) - 500);

    const cashbook = await request(app.getHttpServer())
      .get('/api/finance/cashbook?source=PAYABLE')
      .set(auth(ownerToken))
      .expect(200);
    const posted = cashbook.body.filter((e: { note?: string; amount: number }) => e.note === payable.id && Number(e.amount) === 500);
    expect(posted).toHaveLength(1);
    expect(posted[0].direction).toBe('OUT');
    expect(posted[0].status).toBe('APPROVED');

    const accountsAfter = await request(app.getHttpServer())
      .get(`/api/finance/cash-accounts?branchId=${branchId}`)
      .set(auth(ownerToken))
      .expect(200);
    const bankAfter = Number(accountsAfter.body.find((a: { type: string }) => a.type === 'BANK').balance);
    expect(bankAfter).toBe(bankBefore - 500);

    const flow = await request(app.getHttpServer())
      .get(`/api/finance/cash-flow?branchId=${branchId}&from=2026-01-01&to=2026-12-31`)
      .set(auth(ownerToken))
      .expect(200);
    expect(flow.body.outflows).toBeGreaterThanOrEqual(500);

    const pnlAfter = await request(app.getHttpServer())
      .get(`/api/finance/pnl?branchId=${branchId}&from=2026-12-01&to=2026-12-31`)
      .set(auth(ownerToken))
      .expect(200);
    expect(Number(pnlAfter.body.lines[7].amount)).toBe(Number(pnlBefore.body.lines[7].amount));
    expect(Number(pnlAfter.body.lines[3].amount)).toBe(Number(pnlBefore.body.lines[3].amount));

    const prisma = prismaOf(app);
    const audit = await prisma.auditLog.findFirst({
      where: { entityId: payable.id, action: { contains: 'PAYABLE' } },
    });
    expect(audit).toBeTruthy();
  });

  it('rejects payable payment in a locked period and reverses cash when payment is cancelled', async () => {
    const payable = await unpaidPayable(1);
    await request(app.getHttpServer())
      .post('/api/finance/periods/lock')
      .set(auth(ownerToken))
      .send({ period: '2026-09' })
      .expect(201);
    const locked = await request(app.getHttpServer())
      .post(`/api/finance/payables/${payable.id}/pay`)
      .set(auth(accountantToken))
      .send({ amount: 200, cashAccountType: 'CASH', occurredAt: '2026-09-10', idempotencyKey: randomUUID() });
    expect(locked.status).toBeGreaterThanOrEqual(400);
    await request(app.getHttpServer())
      .post('/api/finance/periods/unlock')
      .set(auth(ownerToken))
      .send({ period: '2026-09' })
      .expect(201);

    const paid = await request(app.getHttpServer())
      .post(`/api/finance/payables/${payable.id}/pay`)
      .set(auth(accountantToken))
      .send({ amount: 200, cashAccountType: 'CASH', idempotencyKey: randomUUID() })
      .expect(201);
    const paymentId = paid.body.find((p: { id: string }) => p.id === payable.id).payments.slice(-1)[0].id;
    await request(app.getHttpServer())
      .post(`/api/finance/payables/${payable.id}/payments/${paymentId}/reverse`)
      .set(auth(accountantToken))
      .send({ reason: 'Huỷ thanh toán nhầm' })
      .expect(201);
    const after = await request(app.getHttpServer()).get('/api/finance/payables').set(auth(accountantToken)).expect(200);
    expect(Number(after.body.find((p: { id: string }) => p.id === payable.id).remaining)).toBe(Number(payable.remaining));
  });

  it('isolates payable cash posting by tenant', async () => {
    const payable = await unpaidPayable(1);
    const steal = await request(app.getHttpServer())
      .post(`/api/finance/payables/${payable.id}/pay`)
      .set(auth(betaOwnerToken))
      .send({ amount: 100, cashAccountType: 'CASH', idempotencyKey: randomUUID() });
    expect(steal.status).toBeGreaterThanOrEqual(400);
  });
});
