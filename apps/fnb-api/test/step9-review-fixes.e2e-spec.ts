import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { createApp, login, prismaOf, purgeOrdersForTenant } from './helpers';
import { businessDate } from '../src/common/business-day';

describe('Step 9 — review fixes (H/M)', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    app = await createApp();
    const prisma = prismaOf(app);
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    const branchQ1 = await prisma.branch.findFirstOrThrow({ where: { tenantId: tenant.id, code: 'Q1' } });
    const skus = ['CF-DEN', 'CF-SUA'];
    for (const sku of skus) {
      const menuItem = await prisma.menuItem.findFirst({ where: { tenantId: tenant.id, sku } });
      if (!menuItem) continue;
      await prisma.branchItemPrice.updateMany({
        where: { tenantId: tenant.id, menuItemId: menuItem.id, branchId: branchQ1.id },
        data: { isAvailable: true },
      });
    }
  }, 120_000);

  afterAll(async () => {
    const prisma = prismaOf(app);
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    const branchQ3 = await prisma.branch.findFirst({ where: { tenantId: tenant.id, code: 'Q3' } });
    const sua = await prisma.menuItem.findFirst({ where: { tenantId: tenant.id, sku: 'CF-SUA' } });
    if (branchQ3 && sua) {
      await prisma.branchItemPrice.updateMany({
        where: { tenantId: tenant.id, menuItemId: sua.id, branchId: branchQ3.id },
        data: { isAvailable: false },
      });
    }
    await purgeOrdersForTenant(prisma, tenant.id);
    await app.close();
  }, 120_000);

  async function openShift(token: string, branchId: string) {
    const cur = await http().get(`/api/pos/shifts/current?branchId=${branchId}`).set(auth(token));
    if (cur.status === 200 && cur.body?.id) return cur.body.id as string;
    const res = await http().post('/api/pos/shifts/open').set(auth(token)).send({ branchId, openingCash: 0 }).expect(201);
    return res.body.id as string;
  }

  async function ensureTable(branchId: string, code: string) {
    const prisma = prismaOf(app);
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    const existing = await prisma.diningTable.findFirst({
      where: { tenantId: tenant.id, branchId, code },
    });
    if (existing) return existing;
    const owner = await login(app, 'owner@cafe-alpha.local');
    const res = await http()
      .post('/api/tables-kds/tables')
      .set(auth(owner.accessToken))
      .send({ branchId, code, name: `Bàn ${code}` })
      .expect(201);
    return res.body;
  }

  async function addMenuLine(token: string, orderId: string, sku: string) {
    const prisma = prismaOf(app);
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    const item = await prisma.menuItem.findFirstOrThrow({
      where: { tenantId: tenant.id, sku },
      include: { variants: true },
    });
    const variantM = item.variants.find((v) => v.name === 'M')?.id ?? item.variants[0]?.id;
    const sugarId = (
      await prisma.option.findFirst({
        where: { tenantId: tenant.id, name: '50%', optionGroup: { name: 'Mức đường' } },
      })
    )?.id;
    const iceId = (
      await prisma.option.findFirst({
        where: { tenantId: tenant.id, name: 'Đá vừa', optionGroup: { name: 'Mức đá' } },
      })
    )?.id;
    const optionIds = [sugarId, iceId].filter(Boolean) as string[];
    const res = await http()
      .post(`/api/pos/orders/${orderId}/lines`)
      .set(auth(token))
      .send({
        menuItemId: item.id,
        variantId: variantM,
        optionIds,
        qty: 1,
      });
    expect([200, 201]).toContain(res.status);
    return item;
  }

  async function openDineInOrder(token: string, branchId: string, tableCode: string) {
    await openShift(token, branchId);
    const table = await ensureTable(branchId, tableCode);
    const opened = await http()
      .post(`/api/tables-kds/tables/${table.id}/open`)
      .set(auth(token))
      .send({ clientOrderId: randomUUID(), idempotencyKey: randomUUID() })
      .expect(201);
    return { table, orderId: opened.body.id as string };
  }

  async function reportDay(branchId: string, ownerToken: string) {
    const prisma = prismaOf(app);
    const branch = await prisma.branch.findFirstOrThrow({ where: { id: branchId } });
    const today = businessDate(new Date(), branch.timezone, branch.businessDayCutoff);
    const revenue = await http()
      .get(`/api/reports/revenue?from=${today}&to=${today}&branchId=${branchId}&groupBy=day`)
      .set(auth(ownerToken))
      .expect(200);
    const pnl = await http()
      .get(`/api/finance/pnl?branchId=${branchId}&from=${today}&to=${today}`)
      .set(auth(ownerToken))
      .expect(200);
    return {
      today,
      revenue: Number(revenue.body.current.revenue),
      /** P&L line 0 = doanh thu (subtotal) trước VAT */
      pnlSubtotal: Number(pnl.body.lines[0].amount),
    };
  }

  it('H1 — gửi bếp dùng trạm đúng chi nhánh', async () => {
    const cashier = await login(app, 'thungan@cafe-alpha.local');
    const branchId = cashier.user.branchIds[0];
    const { orderId } = await openDineInOrder(cashier.accessToken, branchId, `H1-${randomUUID().slice(0, 6)}`);
    const prisma = prismaOf(app);
    const item = await prisma.menuItem.findFirstOrThrow({
      where: { tenantId: cashier.user.tenantId, sku: 'CF-DEN' },
      include: { variants: true },
    });
    const origStationId = item.stationId;
    const barOther = await prisma.kitchenStation.findFirst({
      where: { tenantId: cashier.user.tenantId, code: 'BAR', branchId: { not: branchId } },
    });
    if (barOther) {
      await prisma.menuItem.update({ where: { id: item.id }, data: { stationId: barOther.id } });
    }
    try {
      await addMenuLine(cashier.accessToken, orderId, 'CF-DEN');
    const line = await prisma.orderLine.findFirstOrThrow({ where: { orderId } });
    const barHere = await prisma.kitchenStation.findFirstOrThrow({
      where: { tenantId: cashier.user.tenantId, branchId, code: 'BAR' },
    });
    expect(line.stationId).toBe(barHere.id);
    await http()
      .post(`/api/tables-kds/orders/${orderId}/send-kitchen`)
      .set(auth(cashier.accessToken))
      .send({ idempotencyKey: randomUUID() })
      .expect(201);
    const ticket = await prisma.kitchenTicket.findFirstOrThrow({ where: { orderId } });
      expect(ticket.stationId).toBe(barHere.id);
    } finally {
      if (origStationId) {
        await prisma.menuItem.update({ where: { id: item.id }, data: { stationId: origStationId } });
      }
    }
  });

  it('H2 — huỷ món giảm grandTotal', async () => {
    const cashier = await login(app, 'thungan@cafe-alpha.local');
    const branchId = cashier.user.branchIds[0];
    const { orderId } = await openDineInOrder(cashier.accessToken, branchId, `V-${randomUUID().slice(0, 6)}`);
    const prisma = prismaOf(app);
    await addMenuLine(cashier.accessToken, orderId, 'CF-DEN');
    await http()
      .post(`/api/tables-kds/orders/${orderId}/send-kitchen`)
      .set(auth(cashier.accessToken))
      .send({ idempotencyKey: randomUUID() })
      .expect(201);
    const before = await http().get(`/api/pos/orders/${orderId}`).set(auth(cashier.accessToken)).expect(200);
    const totalBefore = Number(before.body.grandTotal);
    const line = await prisma.orderLine.findFirstOrThrow({ where: { orderId } });
    await http()
      .post(
        `/api/tables-kds/kds/lines/${(await prisma.kitchenTicketLine.findFirstOrThrow({ where: { orderLineId: line.id } })).id}/accept`,
      )
      .set(auth(cashier.accessToken))
      .expect(201);
    await http()
      .post(`/api/tables-kds/orders/${orderId}/lines/${line.id}/void-sent`)
      .set(auth(cashier.accessToken))
      .send({ reason: 'Test', managerPin: '110001' })
      .expect(201);
    const after = await http().get(`/api/pos/orders/${orderId}`).set(auth(cashier.accessToken)).expect(200);
    expect(Number(after.body.grandTotal)).toBeLessThan(totalBefore);
  });

  it('H3 — bill chia không tính trùng revenue / P&L', async () => {
    const cashier = await login(app, 'thungan@cafe-alpha.local');
    const owner = await login(app, 'owner@cafe-alpha.local');
    const branchId = cashier.user.branchIds[0];
    const before = await reportDay(branchId, owner.accessToken);
    const { orderId } = await openDineInOrder(cashier.accessToken, branchId, `R3-${randomUUID().slice(0, 6)}`);
    await addMenuLine(cashier.accessToken, orderId, 'CF-DEN');
    await http()
      .post(`/api/tables-kds/orders/${orderId}/send-kitchen`)
      .set(auth(cashier.accessToken))
      .send({ idempotencyKey: randomUUID() })
      .expect(201);
    const parent = await http().get(`/api/pos/orders/${orderId}`).set(auth(cashier.accessToken)).expect(200);
    const grand = Number(parent.body.grandTotal);
    const subtotal = Number(parent.body.subtotal);
    const split = await http()
      .post(`/api/tables-kds/orders/${orderId}/split-bill`)
      .set(auth(cashier.accessToken))
      .send({ mode: 'BY_HEAD', parts: 2 })
      .expect(201);
    await Promise.all(
      split.body.parts.map((part: { order: { id: string; grandTotal: number } }) => {
        const amt = Number(part.order.grandTotal);
        return http()
          .post(`/api/pos/orders/${part.order.id}/pay`)
          .set(auth(cashier.accessToken))
          .send({
            idempotencyKey: randomUUID(),
            payments: [{ method: 'CASH', amount: amt, tendered: amt }],
          })
          .expect(201);
      }),
    );
    const after = await reportDay(branchId, owner.accessToken);
    expect(after.revenue - before.revenue).toBe(grand);
    expect(after.pnlSubtotal - before.pnlSubtotal).toBe(subtotal);
    const prisma = prismaOf(app);
    const host = await prisma.order.findFirstOrThrow({ where: { id: orderId } });
    const groupPaid = await prisma.order.findMany({
      where: { tenantId: cashier.user.tenantId, splitGroupId: host.splitGroupId!, status: 'PAID' },
    });
    const naiveSum = groupPaid.reduce((s, o) => s + Number(o.grandTotal), 0);
    expect(naiveSum).toBeGreaterThan(grand);
    expect(after.revenue - before.revenue).toBeLessThan(naiveSum);
  });

  it('H4 — trả song song 2 đơn con đóng đơn gốc, BOM một lần', async () => {
    const cashier = await login(app, 'thungan@cafe-alpha.local');
    const branchId = cashier.user.branchIds[0];
    const { orderId, table } = await openDineInOrder(cashier.accessToken, branchId, `H4-${randomUUID().slice(0, 6)}`);
    await addMenuLine(cashier.accessToken, orderId, 'CF-DEN');
    await http()
      .post(`/api/tables-kds/orders/${orderId}/send-kitchen`)
      .set(auth(cashier.accessToken))
      .send({ idempotencyKey: randomUUID() })
      .expect(201);
    const split = await http()
      .post(`/api/tables-kds/orders/${orderId}/split-bill`)
      .set(auth(cashier.accessToken))
      .send({ mode: 'BY_HEAD', parts: 2 })
      .expect(201);
    const pays = await Promise.all(
      split.body.parts.map((part: { order: { id: string; grandTotal: number } }) => {
        const amt = Number(part.order.grandTotal);
        return http()
          .post(`/api/pos/orders/${part.order.id}/pay`)
          .set(auth(cashier.accessToken))
          .send({
            idempotencyKey: randomUUID(),
            payments: [{ method: 'CASH', amount: amt, tendered: amt }],
          });
      }),
    );
    expect(pays.every((r) => r.status === 201)).toBe(true);
    const prisma = prismaOf(app);
    const host = await prisma.order.findFirstOrThrow({ where: { id: orderId } });
    expect(host.status).toBe('PAID');
    const bom = await prisma.stockDoc.count({
      where: { tenantId: cashier.user.tenantId, refOrderId: orderId, docType: 'SALE_BOM' },
    });
    expect(bom).toBe(1);
    const tbl = await prisma.diningTable.findFirstOrThrow({ where: { id: table.id } });
    expect(tbl.status).toBe('CLEANING');
  });

  it('H5 — tách / gộp đơn: tổng khớp, không P2002', async () => {
    const cashier = await login(app, 'thungan@cafe-alpha.local');
    const branchId = cashier.user.branchIds[0];
    const a = await openDineInOrder(cashier.accessToken, branchId, `S5A-${randomUUID().slice(0, 6)}`);
    await addMenuLine(cashier.accessToken, a.orderId, 'CF-DEN');
    await addMenuLine(cashier.accessToken, a.orderId, 'CF-SUA');
    const prisma = prismaOf(app);
    const lines = await prisma.orderLine.findMany({ where: { orderId: a.orderId } });
    const beforeSum = (
      await http().get(`/api/pos/orders/${a.orderId}`).set(auth(cashier.accessToken)).expect(200)
    ).body;
    const totalBefore = Number(beforeSum.grandTotal);
    const splitRes = await http()
      .post(`/api/tables-kds/orders/${a.orderId}/split`)
      .set(auth(cashier.accessToken))
      .send({
        lineIds: [lines[0].id],
        clientOrderId: randomUUID(),
        idempotencyKey: randomUUID(),
      })
      .expect(201);
    const childId = splitRes.body.child.id as string;
    const parentAfter = Number((await http().get(`/api/pos/orders/${a.orderId}`).set(auth(cashier.accessToken)).expect(200)).body.grandTotal);
    const childAfter = Number((await http().get(`/api/pos/orders/${childId}`).set(auth(cashier.accessToken)).expect(200)).body.grandTotal);
    expect(parentAfter + childAfter).toBe(totalBefore);

    const b = await openDineInOrder(cashier.accessToken, branchId, `S5B-${randomUUID().slice(0, 6)}`);
    await addMenuLine(cashier.accessToken, b.orderId, 'CF-DEN');
    const bTotal = Number((await http().get(`/api/pos/orders/${b.orderId}`).set(auth(cashier.accessToken)).expect(200)).body.grandTotal);
    await http()
      .post(`/api/tables-kds/orders/${a.orderId}/merge`)
      .set(auth(cashier.accessToken))
      .send({ sourceOrderId: b.orderId })
      .expect(201);
    const merged = await http().get(`/api/pos/orders/${a.orderId}`).set(auth(cashier.accessToken)).expect(200);
    expect(Number(merged.body.grandTotal)).toBe(parentAfter + bTotal);
  });

  it('H7 — chặn sửa đơn PAID / isSplitHost', async () => {
    const cashier = await login(app, 'thungan@cafe-alpha.local');
    const branchId = cashier.user.branchIds[0];
    const { orderId } = await openDineInOrder(cashier.accessToken, branchId, `P7-${randomUUID().slice(0, 6)}`);
    const item = await addMenuLine(cashier.accessToken, orderId, 'CF-DEN');
    await http()
      .post(`/api/tables-kds/orders/${orderId}/send-kitchen`)
      .set(auth(cashier.accessToken))
      .send({ idempotencyKey: randomUUID() });
    await http()
      .post(`/api/tables-kds/orders/${orderId}/split-bill`)
      .set(auth(cashier.accessToken))
      .send({ mode: 'BY_HEAD', parts: 2 })
      .expect(201);
    const deniedHost = await http()
      .post(`/api/pos/orders/${orderId}/lines`)
      .set(auth(cashier.accessToken))
      .send({ menuItemId: item.id, variantId: item.variants[0]?.id, optionIds: [], qty: 1 });
    expect(deniedHost.status).toBe(400);

    const paidCase = await openDineInOrder(cashier.accessToken, branchId, `P7B-${randomUUID().slice(0, 6)}`);
    await addMenuLine(cashier.accessToken, paidCase.orderId, 'CF-DEN');
    await http()
      .post(`/api/tables-kds/orders/${paidCase.orderId}/send-kitchen`)
      .set(auth(cashier.accessToken))
      .send({ idempotencyKey: randomUUID() })
      .expect(201);
    const ord = await http().get(`/api/pos/orders/${paidCase.orderId}`).set(auth(cashier.accessToken)).expect(200);
    const g = Number(ord.body.grandTotal);
    await http()
      .post(`/api/pos/orders/${paidCase.orderId}/pay`)
      .set(auth(cashier.accessToken))
      .send({ idempotencyKey: randomUUID(), payments: [{ method: 'CASH', amount: g, tendered: g }] })
      .expect(201);
    const deniedPaid = await http()
      .post(`/api/pos/orders/${paidCase.orderId}/lines`)
      .set(auth(cashier.accessToken))
      .send({ menuItemId: item.id, variantId: item.variants[0]?.id, optionIds: [], qty: 1 });
    expect(deniedPaid.status).toBe(400);
  });

  it('H8 — tip và stationId đúng tenant', async () => {
    const cashier = await login(app, 'thungan@cafe-alpha.local');
    const owner = await login(app, 'owner@cafe-alpha.local');
    const betaOwner = await login(app, 'owner@tea-beta.local');
    const branchId = cashier.user.branchIds[0];
    const { orderId } = await openDineInOrder(cashier.accessToken, branchId, `H8-${randomUUID().slice(0, 6)}`);
    await addMenuLine(cashier.accessToken, orderId, 'CF-DEN');
    const prisma = prismaOf(app);
    const betaEmployee = await prisma.employee.findFirstOrThrow({
      where: { tenantId: betaOwner.user.tenantId },
    });
    const badTip = await http()
      .post(`/api/tables-kds/orders/${orderId}/tips`)
      .set(auth(cashier.accessToken))
      .send({ amount: 10000, pool: 'PERSONAL', employeeId: betaEmployee.id });
    expect([400, 403, 404]).toContain(badTip.status);

    const betaStation = await prisma.kitchenStation.findFirstOrThrow({
      where: { tenantId: betaOwner.user.tenantId },
    });
    const item = await prisma.menuItem.findFirstOrThrow({
      where: { tenantId: owner.user.tenantId, sku: 'CF-DEN' },
    });
    const badStation = await http()
      .patch(`/api/menu-items/${item.id}`)
      .set(auth(owner.accessToken))
      .send({ stationId: betaStation.id });
    expect([400, 403, 404]).toContain(badStation.status);
  });

  it('M1 — BY_ITEM phân bổ VAT, BY_AMOUNT tuỳ chỉnh', async () => {
    const cashier = await login(app, 'thungan@cafe-alpha.local');
    const branchId = cashier.user.branchIds[0];
    const { orderId } = await openDineInOrder(cashier.accessToken, branchId, `M1-${randomUUID().slice(0, 6)}`);
    await addMenuLine(cashier.accessToken, orderId, 'CF-DEN');
    await addMenuLine(cashier.accessToken, orderId, 'CF-SUA');
    await http()
      .post(`/api/tables-kds/orders/${orderId}/send-kitchen`)
      .set(auth(cashier.accessToken))
      .send({ idempotencyKey: randomUUID() })
      .expect(201);
    const prisma = prismaOf(app);
    const lines = await prisma.orderLine.findMany({ where: { orderId }, orderBy: { createdAt: 'asc' } });
    const parent = await http().get(`/api/pos/orders/${orderId}`).set(auth(cashier.accessToken)).expect(200);
    const total = Number(parent.body.grandTotal);
    expect(total).toBeGreaterThan(0);

    const byItem = await http()
      .post(`/api/tables-kds/orders/${orderId}/split-bill`)
      .set(auth(cashier.accessToken))
      .send({ mode: 'BY_ITEM', parts: 2, lineIdsPerPart: [[lines[0].id], [lines[1].id]] })
      .expect(201);
    const itemSum = byItem.body.parts.reduce(
      (s: number, p: { order: { grandTotal: number } }) => s + Number(p.order.grandTotal),
      0,
    );
    expect(itemSum).toBe(total);

    const m2 = await openDineInOrder(cashier.accessToken, branchId, `M1B-${randomUUID().slice(0, 6)}`);
    await addMenuLine(cashier.accessToken, m2.orderId, 'CF-DEN');
    await http()
      .post(`/api/tables-kds/orders/${m2.orderId}/send-kitchen`)
      .set(auth(cashier.accessToken))
      .send({ idempotencyKey: randomUUID() })
      .expect(201);
    const o2 = await http().get(`/api/pos/orders/${m2.orderId}`).set(auth(cashier.accessToken)).expect(200);
    const t2 = Number(o2.body.grandTotal);
    const a = Math.floor(t2 / 3);
    const b = t2 - a;
    const byAmt = await http()
      .post(`/api/tables-kds/orders/${m2.orderId}/split-bill`)
      .set(auth(cashier.accessToken))
      .send({ mode: 'BY_AMOUNT', parts: 2, amounts: [a, b] })
      .expect(201);
    expect(byAmt.body.parts.map((p: { targetAmount: number }) => p.targetAmount).sort()).toEqual([a, b].sort());
  });

  it('M5 — stream thiếu vé trả 401', async () => {
    const res = await http().get('/api/tables-kds/kds/stream');
    expect(res.status).toBe(401);
  });
});