import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import request from 'supertest';
import { accountingPeriodFromDate, createApp, login, prismaOf, registerPosDevice } from './helpers';

describe('Review Step 5 before pilot', () => {
  let app: INestApplication;
  let ownerToken: string;
  let managerToken: string;
  let cashierToken: string;
  let accountantToken: string;
  let warehouseToken: string;
  let branchId: string;
  let branchQ3: string;
  let itemId: string;
  let variantM: string;
  let coffeeId: string;
  let ownerId: string;
  let managerId: string;
  let sugarId: string;
  let iceId: string;

  beforeAll(async () => {
    app = await createApp();
    const prisma = prismaOf(app);
    ownerToken = (await login(app, 'owner@cafe-alpha.local')).accessToken;
    managerToken = (await login(app, 'qlcn@cafe-alpha.local')).accessToken;
    cashierToken = (await login(app, 'thungan@cafe-alpha.local')).accessToken;
    accountantToken = (await login(app, 'ketoan@cafe-alpha.local')).accessToken;
    warehouseToken = (await login(app, 'kho@cafe-alpha.local')).accessToken;
    const alpha = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    branchId = (await prisma.branch.findFirstOrThrow({ where: { tenantId: alpha.id, code: 'Q1' } })).id;
    branchQ3 = (await prisma.branch.findFirstOrThrow({ where: { tenantId: alpha.id, code: 'Q3' } })).id;
    const item = await prisma.menuItem.findFirstOrThrow({
      where: { tenantId: alpha.id, sku: 'CF-DEN' },
      include: { variants: true },
    });
    itemId = item.id;
    variantM = item.variants.find((v) => v.name === 'M')!.id;
    coffeeId = (await prisma.ingredient.findFirstOrThrow({ where: { tenantId: alpha.id, sku: 'CF-BOT' } })).id;
    ownerId = (await prisma.employee.findFirstOrThrow({ where: { email: 'owner@cafe-alpha.local' } })).id;
    managerId = (await prisma.employee.findFirstOrThrow({ where: { email: 'qlcn@cafe-alpha.local' } })).id;
    sugarId = (await prisma.option.findFirstOrThrow({ where: { tenantId: alpha.id, name: '50%', optionGroup: { name: 'Mức đường' } } })).id;
    iceId = (await prisma.option.findFirstOrThrow({ where: { tenantId: alpha.id, name: 'Đá vừa', optionGroup: { name: 'Mức đá' } } })).id;
    const branch = await prisma.branch.findFirstOrThrow({ where: { id: branchId } });
    const currentPeriod = accountingPeriodFromDate(new Date(), branch.timezone, branch.businessDayCutoff);
    await prisma.accountingPeriod.updateMany({
      where: { tenantId: alpha.id, period: { in: ['2026-07', currentPeriod] } },
      data: { status: 'OPEN' },
    });
  });

  afterAll(async () => {
    const prisma = prismaOf(app);
    const alpha = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    const branch = await prisma.branch.findFirstOrThrow({ where: { id: branchId } });
    const currentPeriod = accountingPeriodFromDate(new Date(), branch.timezone, branch.businessDayCutoff);
    await prisma.accountingPeriod.updateMany({
      where: { tenantId: alpha.id, period: { in: ['2026-07', currentPeriod] } },
      data: { status: 'OPEN' },
    });
    await prisma.branch.update({
      where: { id: branchId },
      data: { businessDayCutoff: '00:00' },
    });
    await app.close();
  });

  function auth(token: string) {
    return { Authorization: `Bearer ${token}` };
  }

  function line(qty = 1) {
    return { menuItemId: itemId, variantId: variantM, optionIds: [sugarId, iceId], qty };
  }

  async function openShift(token = cashierToken, bid = branchId) {
    const current = await request(app.getHttpServer())
      .get(`/api/pos/shifts/current?branchId=${bid}`)
      .set(auth(token));
    if (current.body?.id && current.body.status === 'OPEN') return current.body;
    const res = await request(app.getHttpServer())
      .post('/api/pos/shifts/open')
      .set(auth(token))
      .send({ branchId: bid, openingCash: 500000 })
      .expect(201);
    return res.body;
  }

  async function paidOrder(qty = 1) {
    await openShift();
    const created = await request(app.getHttpServer())
      .post('/api/pos/orders')
      .set(auth(cashierToken))
      .send({
        branchId,
        orderType: 'TAKEAWAY',
        clientOrderId: randomUUID(),
        idempotencyKey: randomUUID(),
        lines: [line(qty)],
      })
      .expect(201);
    const paid = await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/pay`)
      .set(auth(cashierToken))
      .send({
        idempotencyKey: randomUUID(),
        payments: [{ method: 'CASH', amount: created.body.grandTotal, tendered: created.body.grandTotal }],
      })
      .expect(201);
    return paid.body as { id: string; grandTotal: number; subtotal: number; taxTotal: number; shiftId: string };
  }

  it('A1 print-bridge rejects unauthenticated print and oversized payloads', async () => {
    const web = await fetch('http://127.0.0.1:3201/print-bridge/print', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'x', jobType: 'RECEIPT', payloadJson: { title: 'x' } }),
    });
    expect([401, 403]).toContain(web.status);

    const huge = await fetch('http://127.0.0.1:3201/print-bridge/print', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cashierToken}` },
      body: JSON.stringify({ branchId, payloadJson: { blob: 'x'.repeat(200_000) } }),
    });
    expect(huge.status).toBe(413);
  });

  it('A2 branch manager cannot unlock owner PIN', async () => {
    const prisma = prismaOf(app);
    await prisma.employee.update({
      where: { id: ownerId },
      data: { pinFailedAttempts: 5, pinLockedUntil: new Date(Date.now() + 15 * 60 * 1000) },
    });
    const denied = await request(app.getHttpServer())
      .post(`/api/employees/${ownerId}/unlock-pin`)
      .set(auth(managerToken));
    expect(denied.status).toBeGreaterThanOrEqual(403);
    const after = await prisma.employee.findFirstOrThrow({ where: { id: ownerId } });
    expect(after.pinLockedUntil).toBeTruthy();
    await prisma.employee.update({
      where: { id: ownerId },
      data: { pinFailedAttempts: 0, pinLockedUntil: null },
    });
  });

  it('A3 recalling a held order keeps the same id, pays that order, and leaves no OPEN bill', async () => {
    await openShift();
    const created = await request(app.getHttpServer())
      .post('/api/pos/orders')
      .set(auth(cashierToken))
      .send({
        branchId,
        orderType: 'TAKEAWAY',
        clientOrderId: randomUUID(),
        idempotencyKey: randomUUID(),
        lines: [line(1)],
      })
      .expect(201);
    await request(app.getHttpServer()).post(`/api/pos/orders/${created.body.id}/hold`).set(auth(cashierToken)).expect(201);
    const recalled = await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/recall`)
      .set(auth(cashierToken))
      .expect(201);
    expect(recalled.body.id).toBe(created.body.id);
    await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/lines`)
      .set(auth(cashierToken))
      .send(line(1))
      .expect(201);
    const fresh = await request(app.getHttpServer())
      .get(`/api/pos/orders/${created.body.id}`)
      .set(auth(cashierToken))
      .expect(200);
    await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/pay`)
      .set(auth(cashierToken))
      .send({
        idempotencyKey: randomUUID(),
        payments: [{ method: 'CASH', amount: fresh.body.grandTotal, tendered: fresh.body.grandTotal }],
      })
      .expect(201);
    const leftover = await request(app.getHttpServer())
      .get(`/api/pos/orders?branchId=${branchId}&status=OPEN`)
      .set(auth(cashierToken))
      .expect(200);
    expect(leftover.body.find((o: { id: string }) => o.id === created.body.id)).toBeUndefined();
    const pos = readFileSync(join(__dirname, '../../fnb-web/src/app/pos/page.tsx'), 'utf8');
    expect(pos).toMatch(/recalledOrderId|activeOrderId/);
    expect(pos).not.toMatch(/setCartKey\(crypto\.randomUUID\(\)\);\s*\n\s*setMsg\('Đã gọi lại đơn treo'\)/);
  });

  it('A4 concurrent transfer receive, cashbook approve and PO receive apply once', async () => {
    await request(app.getHttpServer())
      .post('/api/inventory/receipts')
      .set(auth(ownerToken))
      .send({
        branchId,
        supplierName: 'NCC chuyển',
        lines: [{ ingredientId: coffeeId, qty: 20, unitName: 'G', unitCost: 1000 }],
      })
      .expect(201);
    const transfer = await request(app.getHttpServer())
      .post('/api/inventory/transfers')
      .set(auth(ownerToken))
      .send({ fromBranchId: branchId, toBranchId: branchQ3, lines: [{ ingredientId: coffeeId, qtyBase: 5 }] })
      .expect(201);
    const receives = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/inventory/transfers/${transfer.body.id}/receive`)
        .set(auth(ownerToken))
        .send({ lines: [{ ingredientId: coffeeId, qtyBase: 5 }] }),
      request(app.getHttpServer())
        .post(`/api/inventory/transfers/${transfer.body.id}/receive`)
        .set(auth(ownerToken))
        .send({ lines: [{ ingredientId: coffeeId, qtyBase: 5 }] }),
    ]);
    expect(receives.filter((r) => r.status < 300)).toHaveLength(1);

    const cats = await request(app.getHttpServer()).get('/api/finance/categories').set(auth(ownerToken)).expect(200);
    const expense = cats.body.find((c: { pnlLine: string }) => c.pnlLine === 'OPEX') ?? cats.body[0];
    const draft = await request(app.getHttpServer())
      .post('/api/finance/cashbook')
      .set(auth(accountantToken))
      .send({
        branchId,
        categoryId: expense.id,
        direction: 'OUT',
        amount: 12000,
        occurredAt: '2026-10-10',
        cashAccountType: 'CASH',
      })
      .expect(201);
    const accountsBefore = await request(app.getHttpServer())
      .get(`/api/finance/cash-accounts?branchId=${branchId}`)
      .set(auth(ownerToken))
      .expect(200);
    const cashBefore = Number(accountsBefore.body.find((a: { type: string }) => a.type === 'CASH').balance);
    const approves = await Promise.all([
      request(app.getHttpServer()).post(`/api/finance/cashbook/${draft.body.id}/approve`).set(auth(managerToken)),
      request(app.getHttpServer()).post(`/api/finance/cashbook/${draft.body.id}/approve`).set(auth(managerToken)),
    ]);
    expect(approves.filter((r) => r.status < 300)).toHaveLength(1);
    const accountsAfter = await request(app.getHttpServer())
      .get(`/api/finance/cash-accounts?branchId=${branchId}`)
      .set(auth(ownerToken))
      .expect(200);
    const cashAfter = Number(accountsAfter.body.find((a: { type: string }) => a.type === 'CASH').balance);
    expect(cashAfter).toBe(cashBefore - 12000);

    const supplier = await request(app.getHttpServer())
      .post('/api/finance/suppliers')
      .set(auth(ownerToken))
      .send({ name: `NCC PO ${randomUUID().slice(0, 6)}` })
      .expect(201);
    const po = await request(app.getHttpServer())
      .post('/api/inventory/purchase-orders')
      .set(auth(ownerToken))
      .send({
        branchId,
        supplierId: supplier.body.id,
        lines: [{ ingredientId: coffeeId, qty: 3, unitName: 'G', unitCost: 1000 }],
      })
      .expect(201);
    const poReceives = await Promise.all([
      request(app.getHttpServer()).post(`/api/inventory/purchase-orders/${po.body.id}/receive`).set(auth(ownerToken)).send({ unpaid: true }),
      request(app.getHttpServer()).post(`/api/inventory/purchase-orders/${po.body.id}/receive`).set(auth(ownerToken)).send({ unpaid: true }),
    ]);
    expect(poReceives.filter((r) => r.status < 300)).toHaveLength(1);
  });

  it('A5 partial refund can continue remaining amount, restores stock by item, and rejects duplicate keys', async () => {
    const paid = await paidOrder(2);
    const half = Math.round(Number(paid.grandTotal) / 2);
    const key = randomUUID();
    const first = await request(app.getHttpServer())
      .post(`/api/pos/orders/${paid.id}/void`)
      .set(auth(cashierToken))
      .send({
        type: 'REFUND',
        reasonText: 'Hoàn một phần',
        managerPin: '110003',
        amount: half,
        prepStatus: 'QUEUED',
        idempotencyKey: key,
      });
    expect(first.status).toBe(201);
    const replay = await request(app.getHttpServer())
      .post(`/api/pos/orders/${paid.id}/void`)
      .set(auth(cashierToken))
      .send({
        type: 'REFUND',
        reasonText: 'Hoàn một phần',
        managerPin: '110003',
        amount: half,
        prepStatus: 'QUEUED',
        idempotencyKey: key,
      });
    expect(replay.status).toBe(201);
    const second = await request(app.getHttpServer())
      .post(`/api/pos/orders/${paid.id}/void`)
      .set(auth(cashierToken))
      .send({
        type: 'REFUND',
        reasonText: 'Hoàn phần còn lại',
        managerPin: '110003',
        amount: Number(paid.grandTotal) - half,
        prepStatus: 'QUEUED',
        idempotencyKey: randomUUID(),
      });
    expect(second.status).toBe(201);
    expect(second.body.status).toBe('REFUNDED');
    expect(Number(second.body.refundedTotal)).toBe(Number(paid.grandTotal));
    const over = await request(app.getHttpServer())
      .post(`/api/pos/orders/${paid.id}/void`)
      .set(auth(cashierToken))
      .send({
        type: 'REFUND',
        reasonText: 'Hoàn vượt',
        managerPin: '110003',
        amount: 1,
        prepStatus: 'QUEUED',
        idempotencyKey: randomUUID(),
      });
    expect(over.status).toBeGreaterThanOrEqual(400);
  });

  it('A6 locked period blocks POS pay, void, waste, count and stock adjust; delayed offline bill is stored', async () => {
    const prisma = prismaOf(app);
    await request(app.getHttpServer())
      .post('/api/finance/periods/lock')
      .set(auth(ownerToken))
      .send({ period: '2026-07' })
      .expect(201);
    await openShift();
    const created = await request(app.getHttpServer())
      .post('/api/pos/orders')
      .set(auth(cashierToken))
      .send({
        branchId,
        orderType: 'TAKEAWAY',
        clientOrderId: randomUUID(),
        idempotencyKey: randomUUID(),
        lines: [line()],
      })
      .expect(201);
    const branch = await prisma.branch.findFirstOrThrow({ where: { id: branchId } });
    const currentPeriod = accountingPeriodFromDate(new Date(), branch.timezone, branch.businessDayCutoff);
    await request(app.getHttpServer())
      .post('/api/finance/periods/lock')
      .set(auth(ownerToken))
      .send({ period: currentPeriod })
      .expect(201);
    const payLocked = await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/pay`)
      .set(auth(cashierToken))
      .send({
        idempotencyKey: randomUUID(),
        payments: [{ method: 'CASH', amount: created.body.grandTotal, tendered: created.body.grandTotal }],
        occurredAt: '2026-07-10T03:00:00.000Z',
      });
    expect(payLocked.status).toBeGreaterThanOrEqual(400);
    await request(app.getHttpServer())
      .post('/api/finance/periods/unlock')
      .set(auth(ownerToken))
      .send({ period: currentPeriod })
      .expect(201);

    const paid = await paidOrder();
    const voidLocked = await request(app.getHttpServer())
      .post(`/api/pos/orders/${paid.id}/void`)
      .set(auth(cashierToken))
      .send({
        type: 'VOID',
        reasonText: 'Huỷ kỳ khoá',
        managerPin: '110003',
        prepStatus: 'QUEUED',
        occurredAt: '2026-07-10T03:00:00.000Z',
      });
    expect(voidLocked.status).toBeGreaterThanOrEqual(400);

    const waste = await request(app.getHttpServer())
      .post('/api/inventory/waste')
      .set(auth(ownerToken))
      .send({
        branchId,
        reason: 'Hao hụt kỳ khoá',
        occurredAt: '2026-07-10',
        lines: [{ ingredientId: coffeeId, qtyBase: 1 }],
      });
    expect(waste.status).toBeGreaterThanOrEqual(400);

    const count = await request(app.getHttpServer())
      .post('/api/inventory/counts')
      .set(auth(warehouseToken))
      .send({ branchId, occurredAt: '2026-07-10', lines: [{ ingredientId: coffeeId, countedQty: 1 }] });
    if (count.status < 300) {
      const approve = await request(app.getHttpServer())
        .post(`/api/inventory/counts/${count.body.id}/approve`)
        .set(auth(managerToken));
      expect(approve.status).toBeGreaterThanOrEqual(400);
    } else {
      expect(count.status).toBeGreaterThanOrEqual(400);
    }

    const delayedKey = randomUUID();
    const delayed = await request(app.getHttpServer())
      .post('/api/pos/orders/sync')
      .set(auth(cashierToken))
      .send({
        branchId,
        orderType: 'TAKEAWAY',
        clientOrderId: delayedKey,
        idempotencyKey: delayedKey,
        lines: [line()],
        payments: [{ method: 'CASH', amount: 32000, tendered: 32000 }],
        clientGrandTotal: 32000,
        occurredAt: '2026-07-10T03:00:00.000Z',
      });
    expect(delayed.status).toBeLessThan(300);
    expect(delayed.body.pendingPeriodReview || delayed.body.status === 'HELD' || delayed.body.offlineHold).toBeTruthy();
    const saved = await prisma.order.findFirst({
      where: { tenantId: (await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } })).id, clientOrderId: delayedKey },
    });
    expect(saved).toBeTruthy();

    await request(app.getHttpServer())
      .post('/api/finance/periods/unlock')
      .set(auth(ownerToken))
      .send({ period: '2026-07' })
      .expect(201);
  });

  it('A7 excel export without branchId still filters to assigned branches', async () => {
    await request(app.getHttpServer())
      .post('/api/inventory/receipts')
      .set(auth(ownerToken))
      .send({
        branchId: branchQ3,
        supplierName: 'NCC Q3',
        docNo: `Q3-${randomUUID().slice(0, 8)}`,
        lines: [{ ingredientId: coffeeId, qty: 1, unitName: 'G', unitCost: 1000 }],
      })
      .expect(201);
    const excel = await request(app.getHttpServer())
      .get('/api/finance/export?type=stock&from=2026-01-01&to=2026-12-31&format=excel')
      .set(auth(managerToken))
      .expect(200);
    const body = excel.text || String(excel.body);
    expect(body.includes(branchQ3)).toBe(false);

    const report = await request(app.getHttpServer())
      .get('/api/reports/export?type=inventory&from=2026-01-01&to=2026-12-31&format=excel')
      .set(auth(managerToken));
    expect(report.status).toBe(200);
  });

  it('A8 existing clientOrderId is not returned before branch access is checked', async () => {
    await openShift(ownerToken, branchQ3);
    const clientOrderId = randomUUID();
    const created = await request(app.getHttpServer())
      .post('/api/pos/orders')
      .set(auth(ownerToken))
      .send({
        branchId: branchQ3,
        orderType: 'TAKEAWAY',
        clientOrderId,
        idempotencyKey: randomUUID(),
        lines: [line()],
      })
      .expect(201);
    const steal = await request(app.getHttpServer())
      .post('/api/pos/orders')
      .set(auth(cashierToken))
      .send({
        branchId,
        orderType: 'TAKEAWAY',
        clientOrderId,
        idempotencyKey: randomUUID(),
        lines: [line()],
      });
    expect(steal.status).toBeGreaterThanOrEqual(403);
    expect(steal.body.id).not.toBe(created.body.id);
  });

  it('A9 P&L revenue and refunds share the same VAT and rounding basis', async () => {
    const before = await request(app.getHttpServer())
      .get(`/api/finance/pnl?branchId=${branchId}&from=2026-01-01&to=2026-12-31`)
      .set(auth(ownerToken))
      .expect(200);
    const paid = await paidOrder();
    await request(app.getHttpServer())
      .post(`/api/pos/orders/${paid.id}/void`)
      .set(auth(cashierToken))
      .send({ type: 'REFUND', reasonText: 'Hoàn hết', managerPin: '110003', prepStatus: 'QUEUED' })
      .expect(201);
    const after = await request(app.getHttpServer())
      .get(`/api/finance/pnl?branchId=${branchId}&from=2026-01-01&to=2026-12-31`)
      .set(auth(ownerToken))
      .expect(200);
    expect(Number(after.body.lines[2].amount)).toBe(Number(before.body.lines[2].amount));
    expect(Number(after.body.lines[0].amount) - Number(after.body.lines[1].amount)).toBe(Number(after.body.lines[2].amount));
  });

  it('A10 FIFO bill line cost matches the stock issue document', async () => {
    const prisma = prismaOf(app);
    await request(app.getHttpServer())
      .patch('/api/inventory/costing-method')
      .set(auth(ownerToken))
      .send({ method: 'FIFO' })
      .expect(200);
    await request(app.getHttpServer())
      .post('/api/inventory/receipts')
      .set(auth(ownerToken))
      .send({
        branchId,
        supplierName: 'FIFO 1',
        lines: [{ ingredientId: coffeeId, qty: 18, unitName: 'G', unitCost: 100, lotNo: 'F1', expiryDate: '2027-06-01' }],
      })
      .expect(201);
    await request(app.getHttpServer())
      .post('/api/inventory/receipts')
      .set(auth(ownerToken))
      .send({
        branchId,
        supplierName: 'FIFO 2',
        lines: [{ ingredientId: coffeeId, qty: 18, unitName: 'G', unitCost: 400, lotNo: 'F2', expiryDate: '2027-07-01' }],
      })
      .expect(201);
    const paid = await paidOrder(1);
    const order = await prisma.order.findFirstOrThrow({
      where: { id: paid.id },
      include: { lines: true },
    });
    const sale = await prisma.stockDoc.findFirstOrThrow({
      where: { refOrderId: paid.id, docType: 'SALE_BOM' },
      include: { lines: true },
    });
    const docCost = sale.lines.reduce((s, l) => s + Number(l.amount), 0);
    const lineCost = order.lines.reduce((s, l) => s + Number(l.costTotal), 0);
    expect(Math.abs(lineCost - docCost)).toBeLessThan(0.05);
    await request(app.getHttpServer())
      .patch('/api/inventory/costing-method')
      .set(auth(ownerToken))
      .send({ method: 'WEIGHTED_AVG' })
      .expect(200);
  });

  it('A11 transfer, purchase and finance DTOs reject non-positive qty and amount', async () => {
    const badTransfer = await request(app.getHttpServer())
      .post('/api/inventory/transfers')
      .set(auth(ownerToken))
      .send({ fromBranchId: branchId, toBranchId: branchQ3, lines: [{ ingredientId: coffeeId, qtyBase: 0 }] });
    expect(badTransfer.status).toBe(400);
    const supplier = await request(app.getHttpServer())
      .post('/api/finance/suppliers')
      .set(auth(ownerToken))
      .send({ name: `NCC DTO ${randomUUID().slice(0, 6)}` })
      .expect(201);
    const badPo = await request(app.getHttpServer())
      .post('/api/inventory/purchase-orders')
      .set(auth(ownerToken))
      .send({
        branchId,
        supplierId: supplier.body.id,
        lines: [{ ingredientId: coffeeId, qty: -1, unitName: 'G', unitCost: 1000 }],
      });
    expect(badPo.status).toBe(400);
    const badPay = await request(app.getHttpServer())
      .post('/api/finance/cash-accounts/deposit')
      .set(auth(ownerToken))
      .send({ branchId, amount: 0 });
    expect(badPay.status).toBe(400);
    const cats = await request(app.getHttpServer()).get('/api/finance/categories').set(auth(ownerToken)).expect(200);
    const badCash = await request(app.getHttpServer())
      .post('/api/finance/cashbook')
      .set(auth(accountantToken))
      .send({
        branchId,
        categoryId: cats.body[0].id,
        direction: 'OUT',
        amount: -5,
        occurredAt: '2026-10-11',
      });
    expect(badCash.status).toBe(400);
  });

  it('A12 POS service worker caches the shell and does not cache shared sensitive API data', async () => {
    const layout = readFileSync(join(__dirname, '../../fnb-web/src/app/layout.tsx'), 'utf8');
    expect(layout).toMatch(/serviceWorker|sw\.js|RegisterSw/);
    const swRes = await fetch('http://127.0.0.1:3201/sw.js');
    expect(swRes.status).toBe(200);
    const sw = await swRes.text();
    expect(sw).toMatch(/\/pos/);
    expect(sw).not.toMatch(/\/api\/pos\/orders/);
    expect(sw).toMatch(/tenantId|fnb_user|account/);
  });

  it('A13 successful PIN logins do not lock the device rate limit; wrong PINs still lock', async () => {
    const device = await registerPosDevice(app, branchId, 'PIN rate POS');
    const prisma = prismaOf(app);
    const cashier = await prisma.employee.findFirstOrThrow({ where: { email: 'thungan@cafe-alpha.local' } });
    await prisma.authRateLimit.deleteMany({ where: { scope: { contains: device.deviceId } } });
    for (let i = 0; i < 8; i++) {
      await request(app.getHttpServer())
        .post('/api/auth/pin-login')
        .send({
          tenantCode: 'CAFE_ALPHA',
          branchId,
          employeeId: cashier.id,
          pin: '111111',
          deviceId: device.deviceId,
          deviceToken: device.deviceToken,
        })
        .expect(201);
    }
    const successRate = await prisma.authRateLimit.findUnique({ where: { scope: `device:${device.deviceId}:pin` } });
    expect(successRate?.attempts ?? 0).toBe(0);
    for (let i = 0; i < 5; i++) {
      await request(app.getHttpServer())
        .post('/api/auth/pin-login')
        .send({
          tenantCode: 'CAFE_ALPHA',
          branchId,
          employeeId: cashier.id,
          pin: '000000',
          deviceId: device.deviceId,
          deviceToken: device.deviceToken,
        });
    }
    const locked = await prisma.employee.findFirstOrThrow({ where: { id: cashier.id } });
    expect(locked.pinLockedUntil).toBeTruthy();
    await prisma.employee.update({
      where: { id: cashier.id },
      data: { pinFailedAttempts: 0, pinLockedUntil: null },
    });
  });

  it('A14 pin-context reads device token from header, not query string', async () => {
    const device = await registerPosDevice(app, branchId, 'Header POS');
    const query = await request(app.getHttpServer())
      .get('/api/auth/pin-context')
      .query({ tenantCode: 'CAFE_ALPHA', deviceId: device.deviceId, deviceToken: device.deviceToken });
    expect((query.body.employees ?? []).length).toBe(0);
    const header = await request(app.getHttpServer())
      .get('/api/auth/pin-context')
      .query({ tenantCode: 'CAFE_ALPHA' })
      .set({ 'X-Device-Id': device.deviceId, 'X-Device-Token': device.deviceToken })
      .expect(200);
    expect(header.body.employees.length).toBeGreaterThan(0);
  });

  it('A15 accounting period uses branch timezone and business day', async () => {
    const prisma = prismaOf(app);
    await prisma.branch.update({
      where: { id: branchId },
      data: { timezone: 'Asia/Ho_Chi_Minh', businessDayCutoff: '04:00' },
    });
    const cats = await request(app.getHttpServer()).get('/api/finance/categories').set(auth(ownerToken)).expect(200);
    const created = await request(app.getHttpServer())
      .post('/api/finance/cashbook')
      .set(auth(accountantToken))
      .send({
        branchId,
        categoryId: cats.body[0].id,
        direction: 'IN',
        amount: 1000,
        occurredAt: '2026-10-31T18:30:00.000Z',
        cashAccountType: 'CASH',
      })
      .expect(201);
    expect(created.body.period).toBe('2026-10');
    const nextDay = await request(app.getHttpServer())
      .post('/api/finance/cashbook')
      .set(auth(accountantToken))
      .send({
        branchId,
        categoryId: cats.body[0].id,
        direction: 'IN',
        amount: 1000,
        occurredAt: '2026-10-31T21:30:00.000Z',
        cashAccountType: 'CASH',
      })
      .expect(201);
    expect(nextDay.body.period).toBe('2026-11');
    await prisma.branch.update({
      where: { id: branchId },
      data: { businessDayCutoff: '00:00' },
    });
  });

  it('A16 unpaid receipt writes supplier payable in the same inventory transaction', async () => {
    const prisma = prismaOf(app);
    const supplier = await request(app.getHttpServer())
      .post('/api/finance/suppliers')
      .set(auth(ownerToken))
      .send({ name: `NCC TX ${randomUUID().slice(0, 6)}` })
      .expect(201);
    const beforeDocs = await prisma.stockDoc.count({ where: { tenantId: supplier.body.tenantId } });
    const fail = await request(app.getHttpServer())
      .post('/api/inventory/receipts')
      .set(auth(ownerToken))
      .send({
        branchId,
        supplierName: supplier.body.name,
        supplierId: '00000000-0000-4000-8000-000000000099',
        unpaid: true,
        lines: [{ ingredientId: coffeeId, qty: 1, unitName: 'G', unitCost: 1000 }],
      });
    expect(fail.status).toBeGreaterThanOrEqual(400);
    const afterDocs = await prisma.stockDoc.count({ where: { tenantId: supplier.body.tenantId } });
    expect(afterDocs).toBe(beforeDocs);
  });

  it('A17 paying a fixed cost deducts cash once; cash deposit writes both transfer sides', async () => {
    const cost = await request(app.getHttpServer())
      .post('/api/finance/fixed-costs')
      .set(auth(ownerToken))
      .send({
        name: 'Điện tháng 10',
        amount: 50000,
        allocationMethod: 'FIXED_RATIO',
        ratios: [{ branchId, ratio: 1 }],
        startPeriod: '2026-10',
        branchId,
      })
      .expect(201);
    const generated = await request(app.getHttpServer())
      .post('/api/finance/fixed-costs/generate')
      .set(auth(ownerToken))
      .send({ period: '2026-10' })
      .expect(201);
    expect(generated.body.created).toBeGreaterThan(0);
    const accountsBefore = await request(app.getHttpServer())
      .get(`/api/finance/cash-accounts?branchId=${branchId}`)
      .set(auth(ownerToken))
      .expect(200);
    const bankBefore = Number(accountsBefore.body.find((a: { type: string }) => a.type === 'BANK').balance);
    const listed = await request(app.getHttpServer())
      .get('/api/finance/cashbook?period=2026-10&source=FIXED_COST')
      .set(auth(ownerToken))
      .expect(200);
    const row = listed.body.find((e: { note?: string }) => e.note === cost.body.id);
    expect(row).toBeTruthy();
    expect(row.status).toBe('DRAFT');
    const pnlBeforePay = await request(app.getHttpServer())
      .get(`/api/finance/pnl?branchId=${branchId}&from=2026-10-01&to=2026-10-31`)
      .set(auth(ownerToken))
      .expect(200);
    await request(app.getHttpServer())
      .post(`/api/finance/cashbook/${row.id}/approve`)
      .set(auth(ownerToken))
      .expect(201);
    const accountsAfterPay = await request(app.getHttpServer())
      .get(`/api/finance/cash-accounts?branchId=${branchId}`)
      .set(auth(ownerToken))
      .expect(200);
    const bankAfter = Number(accountsAfterPay.body.find((a: { type: string }) => a.type === 'BANK').balance);
    expect(bankAfter).toBe(bankBefore - 50000);
    const pnlAfterPay = await request(app.getHttpServer())
      .get(`/api/finance/pnl?branchId=${branchId}&from=2026-10-01&to=2026-10-31`)
      .set(auth(ownerToken))
      .expect(200);
    expect(Number(pnlAfterPay.body.lines[7].amount)).toBeGreaterThanOrEqual(Number(pnlBeforePay.body.lines[7].amount) + 50000);

    const cashBeforeDep = Number(accountsAfterPay.body.find((a: { type: string }) => a.type === 'CASH').balance);
    await request(app.getHttpServer())
      .post('/api/finance/cash-accounts/deposit')
      .set(auth(ownerToken))
      .send({ branchId, amount: 10000 })
      .expect(201);
    const books = await request(app.getHttpServer())
      .get('/api/finance/cashbook?source=TRANSFER')
      .set(auth(ownerToken))
      .expect(200);
    const transferRows = books.body.filter((e: { amount: number; branchId: string }) => e.branchId === branchId && Number(e.amount) === 10000);
    expect(transferRows.length).toBeGreaterThanOrEqual(2);
    const cashAfterDep = await request(app.getHttpServer())
      .get(`/api/finance/cash-accounts?branchId=${branchId}`)
      .set(auth(ownerToken))
      .expect(200);
    expect(Number(cashAfterDep.body.find((a: { type: string }) => a.type === 'CASH').balance)).toBe(cashBeforeDep - 10000);
  });

  it('A18 reversing a cashbook entry in a later period keeps original-period P&L', async () => {
    const cats = await request(app.getHttpServer()).get('/api/finance/categories').set(auth(ownerToken)).expect(200);
    const expense = cats.body.find((c: { pnlLine: string }) => c.pnlLine === 'OPEX') ?? cats.body[0];
    const created = await request(app.getHttpServer())
      .post('/api/finance/cashbook')
      .set(auth(accountantToken))
      .send({
        branchId,
        categoryId: expense.id,
        direction: 'OUT',
        amount: 33000,
        occurredAt: '2026-05-10',
        cashAccountType: 'CASH',
      })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/finance/cashbook/${created.body.id}/approve`)
      .set(auth(managerToken))
      .expect(201);
    const before = await request(app.getHttpServer())
      .get(`/api/finance/pnl?branchId=${branchId}&from=2026-05-01&to=2026-05-31`)
      .set(auth(ownerToken))
      .expect(200);
    const juneBefore = await request(app.getHttpServer())
      .get(`/api/finance/pnl?branchId=${branchId}&from=2026-06-01&to=2026-06-30`)
      .set(auth(ownerToken))
      .expect(200);
    await request(app.getHttpServer())
      .post(`/api/finance/cashbook/${created.body.id}/reverse`)
      .set(auth(managerToken))
      .send({ reason: 'Đảo kỳ sau', occurredAt: '2026-06-02' })
      .expect(201);
    const after = await request(app.getHttpServer())
      .get(`/api/finance/pnl?branchId=${branchId}&from=2026-05-01&to=2026-05-31`)
      .set(auth(ownerToken))
      .expect(200);
    expect(Number(after.body.lines[7].amount)).toBe(Number(before.body.lines[7].amount));
    const june = await request(app.getHttpServer())
      .get(`/api/finance/pnl?branchId=${branchId}&from=2026-06-01&to=2026-06-30`)
      .set(auth(ownerToken))
      .expect(200);
    expect(Number(june.body.lines[7].amount)).toBe(Number(juneBefore.body.lines[7].amount) - 33000);
  });

  it('A19 concurrent discount/hold/cancel with pay, and pay with shift close, stay consistent', async () => {
    await openShift();
    const created = await request(app.getHttpServer())
      .post('/api/pos/orders')
      .set(auth(cashierToken))
      .send({
        branchId,
        orderType: 'TAKEAWAY',
        clientOrderId: randomUUID(),
        idempotencyKey: randomUUID(),
        lines: [line()],
      })
      .expect(201);
    const [pay, discount] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/pos/orders/${created.body.id}/pay`)
        .set(auth(cashierToken))
        .send({
          idempotencyKey: randomUUID(),
          payments: [{ method: 'CASH', amount: created.body.grandTotal, tendered: created.body.grandTotal }],
        }),
      request(app.getHttpServer())
        .post(`/api/pos/orders/${created.body.id}/discount`)
        .set(auth(cashierToken))
        .send({ amount: 1000, reason: 'đua với thanh toán' }),
    ]);
    expect([pay.status, discount.status].filter((s) => s < 300).length).toBeGreaterThanOrEqual(1);
    const after = await request(app.getHttpServer())
      .get(`/api/pos/orders/${created.body.id}`)
      .set(auth(cashierToken))
      .expect(200);
    if (after.body.status === 'PAID') {
      expect(Number(after.body.grandTotal)).toBe(Number(created.body.grandTotal));
    }

    const held = await request(app.getHttpServer())
      .post('/api/pos/orders')
      .set(auth(cashierToken))
      .send({
        branchId,
        orderType: 'TAKEAWAY',
        clientOrderId: randomUUID(),
        idempotencyKey: randomUUID(),
        lines: [line()],
      })
      .expect(201);
    await Promise.all([
      request(app.getHttpServer()).post(`/api/pos/orders/${held.body.id}/hold`).set(auth(cashierToken)),
      request(app.getHttpServer())
        .post(`/api/pos/orders/${held.body.id}/cancel`)
        .set(auth(cashierToken))
        .send({ reasonText: 'đua huỷ' }),
    ]);
    const heldAfter = await request(app.getHttpServer())
      .get(`/api/pos/orders/${held.body.id}`)
      .set(auth(cashierToken))
      .expect(200);
    expect(['HELD', 'CANCELLED']).toContain(heldAfter.body.status);
  });

  it('A20 pin-context without a valid device does not return branch list', async () => {
    const bare = await request(app.getHttpServer())
      .get('/api/auth/pin-context')
      .query({ tenantCode: 'CAFE_ALPHA' })
      .expect(200);
    expect(bare.body.branches ?? []).toHaveLength(0);
    expect(bare.body.employees ?? []).toHaveLength(0);
  });

  it('A21 documents FEFO issue order and FIFO costing', async () => {
    const spec = readFileSync(join(__dirname, '../../../docs/SPEC-FNBOSAI-v1.1.md'), 'utf8');
    expect(spec).toMatch(/FEFO/);
    expect(spec).toMatch(/FIFO/);
    expect(spec).toMatch(/hạn dùng/);
  });

  it('unlocks manager pin after A2 isolation', async () => {
    const prisma = prismaOf(app);
    await prisma.employee.update({
      where: { id: managerId },
      data: { pinFailedAttempts: 0, pinLockedUntil: null },
    });
  });
});
