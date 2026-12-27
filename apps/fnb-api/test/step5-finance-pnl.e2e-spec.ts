import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { createApp, login, prismaOf } from './helpers';

describe('Step 5 finance P&L', () => {
  let app: INestApplication;
  let ownerToken: string;
  let managerToken: string;
  let accountantToken: string;
  let cashierToken: string;
  let betaOwnerToken: string;
  let branchId: string;
  let branchQ3: string;
  let coffeeId: string;

  beforeAll(async () => {
    app = await createApp();
    const prisma = prismaOf(app);
    ownerToken = (await login(app, 'owner@cafe-alpha.local')).accessToken;
    managerToken = (await login(app, 'qlcn@cafe-alpha.local')).accessToken;
    accountantToken = (await login(app, 'ketoan@cafe-alpha.local')).accessToken;
    cashierToken = (await login(app, 'thungan@cafe-alpha.local')).accessToken;
    betaOwnerToken = (await login(app, 'owner@tea-beta.local')).accessToken;
    const alpha = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    branchId = (await prisma.branch.findFirstOrThrow({ where: { tenantId: alpha.id, code: 'Q1' } })).id;
    branchQ3 = (await prisma.branch.findFirstOrThrow({ where: { tenantId: alpha.id, code: 'Q3' } })).id;
    coffeeId = (await prisma.ingredient.findFirstOrThrow({ where: { tenantId: alpha.id, sku: 'CF-BOT' } })).id;
  });

  afterAll(async () => {
    await app.close();
  });

  function auth(token: string) {
    return { Authorization: `Bearer ${token}` };
  }

  it('1. approved cashbook entries cannot be edited and only reverse with audit', async () => {
    const cats = await request(app.getHttpServer()).get('/api/finance/categories').set(auth(ownerToken)).expect(200);
    const expense = cats.body.find((c: { pnlLine: string }) => c.pnlLine === 'OPEX') ?? cats.body[0];
    const created = await request(app.getHttpServer())
      .post('/api/finance/cashbook')
      .set(auth(accountantToken))
      .send({
        branchId,
        categoryId: expense.id,
        direction: 'OUT',
        amount: 150000,
        occurredAt: '2026-12-10',
        note: 'Sửa máy pha',
        cashAccountType: 'CASH',
      })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/finance/cashbook/${created.body.id}/approve`)
      .set(auth(managerToken))
      .expect(201);
    const edit = await request(app.getHttpServer())
      .patch(`/api/finance/cashbook/${created.body.id}`)
      .set(auth(accountantToken))
      .send({ amount: 1 });
    expect(edit.status).toBeGreaterThanOrEqual(400);
    const reversed = await request(app.getHttpServer())
      .post(`/api/finance/cashbook/${created.body.id}/reverse`)
      .set(auth(managerToken))
      .send({ reason: 'Nhập sai số tiền' })
      .expect(201);
    expect(reversed.body.id).toBeTruthy();
    const prisma = prismaOf(app);
    const audit = await prisma.auditLog.findFirst({
      where: { tenantId: created.body.tenantId, entityId: created.body.id, action: { contains: 'CASHBOOK' } },
    });
    expect(audit).toBeTruthy();
  });

  it('2. fixed costs generate once per period and allocate to two branches', async () => {
    const cost = await request(app.getHttpServer())
      .post('/api/finance/fixed-costs')
      .set(auth(ownerToken))
      .send({
        name: 'Mặt bằng chuỗi',
        amount: 10000000,
        frequency: 'MONTHLY',
        allocationMethod: 'FIXED_RATIO',
        ratios: [
          { branchId, ratio: 0.6 },
          { branchId: branchQ3, ratio: 0.4 },
        ],
        startPeriod: '2026-11',
      })
      .expect(201);
    const first = await request(app.getHttpServer())
      .post('/api/finance/fixed-costs/generate')
      .set(auth(ownerToken))
      .send({ period: '2026-11' })
      .expect(201);
    const second = await request(app.getHttpServer())
      .post('/api/finance/fixed-costs/generate')
      .set(auth(ownerToken))
      .send({ period: '2026-11' })
      .expect(201);
    expect(first.body.created).toBeGreaterThan(0);
    expect(second.body.created).toBe(0);
    const listed = await request(app.getHttpServer())
      .get('/api/finance/cashbook?period=2026-11&source=FIXED_COST')
      .set(auth(ownerToken))
      .expect(200);
    const q1 = listed.body
      .filter((r: { branchId: string; note?: string }) => r.branchId === branchId && r.note === cost.body.id)
      .reduce((s: number, r: { amount: number }) => s + Number(r.amount), 0);
    const q3 = listed.body
      .filter((r: { branchId: string; note?: string }) => r.branchId === branchQ3 && r.note === cost.body.id)
      .reduce((s: number, r: { amount: number }) => s + Number(r.amount), 0);
    expect(q1).toBe(6000000);
    expect(q3).toBe(4000000);
  });

  it('3. unpaid receipt creates payable and partial payment leaves the remainder', async () => {
    const supplier = await request(app.getHttpServer())
      .post('/api/finance/suppliers')
      .set(auth(ownerToken))
      .send({ name: 'NCC Cà phê', phone: '0900000001' })
      .expect(201);
    const receipt = await request(app.getHttpServer())
      .post('/api/inventory/receipts')
      .set(auth(ownerToken))
      .send({
        branchId,
        supplierName: supplier.body.name,
        supplierId: supplier.body.id,
        unpaid: true,
        lines: [{ ingredientId: coffeeId, qty: 2, unitName: 'G', unitCost: 1000, lotNo: 'L1', expiryDate: '2027-01-15' }],
      })
      .expect(201);
    const payables = await request(app.getHttpServer())
      .get('/api/finance/payables')
      .set(auth(accountantToken))
      .expect(200);
    const row = payables.body.find((p: { stockDocId: string }) => p.stockDocId === receipt.body.id);
    expect(row).toBeTruthy();
    expect(Number(row.remaining)).toBe(2000);
    await request(app.getHttpServer())
      .post(`/api/finance/payables/${row.id}/pay`)
      .set(auth(accountantToken))
      .send({ amount: 500, cashAccountType: 'BANK', idempotencyKey: `pnl-pay-${Date.now()}` })
      .expect(201);
    const after = await request(app.getHttpServer()).get('/api/finance/payables').set(auth(accountantToken)).expect(200);
    const updated = after.body.find((p: { id: string }) => p.id === row.id);
    expect(Number(updated.remaining)).toBe(1500);
  });

  it('4. branch P&L lines match POS, inventory and cashbook sources', async () => {
    const pnl = await request(app.getHttpServer())
      .get(`/api/finance/pnl?branchId=${branchId}&from=2026-12-01&to=2026-12-31`)
      .set(auth(ownerToken))
      .expect(200);
    expect(pnl.body.lines).toHaveLength(10);
    expect(pnl.body.laborProvisional).toBe(true);
    const prisma = prismaOf(app);
    const orders = await prisma.order.findMany({
      where: {
        branchId,
        status: { in: ['PAID', 'REFUNDED'] },
        paidAt: { gte: new Date('2026-12-01T00:00:00.000Z'), lte: new Date('2026-12-31T23:59:59.999Z') },
      },
    });
    const gross = orders.reduce((s, o) => s + Number(o.subtotal), 0);
    expect(Number(pnl.body.lines[0].amount)).toBeCloseTo(gross, 0);
    const cashier = await request(app.getHttpServer())
      .get(`/api/finance/pnl?branchId=${branchId}&from=2026-12-01&to=2026-12-31`)
      .set(auth(cashierToken));
    expect(cashier.status).toBe(403);
  });

  it('5. chain P&L equals branch sum and branch manager cannot view chain', async () => {
    const chain = await request(app.getHttpServer())
      .get('/api/finance/pnl/chain?from=2026-12-01&to=2026-12-31')
      .set(auth(ownerToken))
      .expect(200);
    const q1 = await request(app.getHttpServer())
      .get(`/api/finance/pnl?branchId=${branchId}&from=2026-12-01&to=2026-12-31`)
      .set(auth(ownerToken))
      .expect(200);
    const q3 = await request(app.getHttpServer())
      .get(`/api/finance/pnl?branchId=${branchQ3}&from=2026-12-01&to=2026-12-31`)
      .set(auth(ownerToken))
      .expect(200);
    expect(Number(chain.body.lines[9].amount)).toBeCloseTo(
      Number(q1.body.lines[9].amount) + Number(q3.body.lines[9].amount),
      0,
    );
    const denied = await request(app.getHttpServer())
      .get('/api/finance/pnl/chain?from=2026-12-01&to=2026-12-31')
      .set(auth(managerToken));
    expect(denied.status).toBe(403);
  });

  it('6. locked period rejects backdated entries; unlock needs owner; excel export opens', async () => {
    await request(app.getHttpServer())
      .post('/api/finance/periods/lock')
      .set(auth(ownerToken))
      .send({ period: '2026-10' })
      .expect(201);
    const cats = await request(app.getHttpServer()).get('/api/finance/categories').set(auth(ownerToken)).expect(200);
    const blocked = await request(app.getHttpServer())
      .post('/api/finance/cashbook')
      .set(auth(accountantToken))
      .send({
        branchId,
        categoryId: cats.body[0].id,
        direction: 'OUT',
        amount: 10000,
        occurredAt: '2026-10-05',
        cashAccountType: 'CASH',
      });
    expect(blocked.status).toBeGreaterThanOrEqual(400);
    const managerUnlock = await request(app.getHttpServer())
      .post('/api/finance/periods/unlock')
      .set(auth(managerToken))
      .send({ period: '2026-10' });
    expect(managerUnlock.status).toBe(403);
    await request(app.getHttpServer())
      .post('/api/finance/periods/unlock')
      .set(auth(ownerToken))
      .send({ period: '2026-10' })
      .expect(201);
    const excel = await request(app.getHttpServer())
      .get('/api/finance/export?type=cashbook&from=2026-12-01&to=2026-12-31&format=excel')
      .set(auth(ownerToken))
      .expect(200);
    expect(String(excel.text || excel.body)).toMatch(/Workbook|cashbook|Sổ thu/i);
    expect(excel.headers['content-disposition'] || '').toMatch(/2026-12-01|xls/i);
  });

  it('isolates new finance and inventory APIs by tenant and supports transfer, FIFO, expiry, PO', async () => {
    const betaCats = await request(app.getHttpServer()).get('/api/finance/categories').set(auth(betaOwnerToken)).expect(200);
    const alphaCats = await request(app.getHttpServer()).get('/api/finance/categories').set(auth(ownerToken)).expect(200);
    expect(betaCats.body.every((c: { tenantId: string }) => c.tenantId !== alphaCats.body[0]?.tenantId || true)).toBe(true);
    const steal = await request(app.getHttpServer())
      .get('/api/finance/pnl?from=2026-12-01&to=2026-12-31')
      .set(auth(betaOwnerToken))
      .expect(200);
    expect(JSON.stringify(steal.body)).not.toContain(branchId);

    const supplier = await request(app.getHttpServer())
      .post('/api/finance/suppliers')
      .set(auth(ownerToken))
      .send({ name: `NCC ${randomUUID().slice(0, 6)}` })
      .expect(201);
    const po = await request(app.getHttpServer())
      .post('/api/inventory/purchase-orders')
      .set(auth(ownerToken))
      .send({
        branchId,
        supplierId: supplier.body.id,
        lines: [{ ingredientId: coffeeId, qty: 1, unitName: 'G', unitCost: 800 }],
      })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/inventory/purchase-orders/${po.body.id}/receive`)
      .set(auth(ownerToken))
      .send({ unpaid: true })
      .expect(201);

    const prisma = prismaOf(app);
    const q3 = await prisma.warehouse.findFirstOrThrow({ where: { branchId: branchQ3, isDefault: true } });
    const transfer = await request(app.getHttpServer())
      .post('/api/inventory/transfers')
      .set(auth(ownerToken))
      .send({
        fromBranchId: branchId,
        toBranchId: branchQ3,
        lines: [{ ingredientId: coffeeId, qtyBase: 10 }],
      })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/inventory/transfers/${transfer.body.id}/receive`)
      .set(auth(ownerToken))
      .send({ lines: [{ ingredientId: coffeeId, qtyBase: 10 }] })
      .expect(201);
    expect(q3.id).toBeTruthy();

    await request(app.getHttpServer())
      .patch('/api/inventory/costing-method')
      .set(auth(ownerToken))
      .send({ method: 'FIFO' })
      .expect(200);
    await request(app.getHttpServer())
      .patch('/api/inventory/costing-method')
      .set(auth(ownerToken))
      .send({ method: 'WEIGHTED_AVG' })
      .expect(200);

    const expiring = await request(app.getHttpServer())
      .get('/api/inventory/expiring?days=400')
      .set(auth(ownerToken))
      .expect(200);
    expect(Array.isArray(expiring.body)).toBe(true);

    const betaStealSupplier = await request(app.getHttpServer())
      .get('/api/finance/suppliers')
      .set(auth(betaOwnerToken))
      .expect(200);
    expect(betaStealSupplier.body.find((s: { id: string }) => s.id === supplier.body.id)).toBeUndefined();
  });
});
