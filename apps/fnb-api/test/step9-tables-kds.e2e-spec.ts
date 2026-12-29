import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { createApp, login, prismaOf, purgeOrdersForTenant } from './helpers';

describe('Step 9 — Tables + KDS (DoD)', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    process.env.KDS_HEARTBEAT_MS = '250';
    app = await createApp();
    const prisma = prismaOf(app);
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    const item = await prisma.menuItem.findFirstOrThrow({ where: { tenantId: tenant.id, sku: 'CF-DEN' } });
    await prisma.branchItemPrice.updateMany({
      where: { tenantId: tenant.id, menuItemId: item.id },
      data: { isAvailable: true },
    });
  }, 120_000);

  afterAll(async () => {
    const prisma = prismaOf(app);
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    const item = await prisma.menuItem.findFirst({ where: { tenantId: tenant.id, sku: 'CF-DEN' } });
    if (item) {
      await prisma.branchItemPrice.updateMany({
        where: { tenantId: tenant.id, menuItemId: item.id },
        data: { isAvailable: true },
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

  async function addCoffeeLine(token: string, orderId: string) {
    const prisma = prismaOf(app);
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    const item = await prisma.menuItem.findFirstOrThrow({
      where: { tenantId: tenant.id, sku: 'CF-DEN' },
      include: { variants: true },
    });
    const variantM = item.variants.find((v) => v.name === 'M')!.id;
    const sugarId = (
      await prisma.option.findFirstOrThrow({
        where: { tenantId: tenant.id, name: '50%', optionGroup: { name: 'Mức đường' } },
      })
    ).id;
    const iceId = (
      await prisma.option.findFirstOrThrow({
        where: { tenantId: tenant.id, name: 'Đá vừa', optionGroup: { name: 'Mức đá' } },
      })
    ).id;
    const toppingId = (
      await prisma.option.findFirstOrThrow({
        where: { tenantId: tenant.id, name: 'Trân châu đen', optionGroup: { name: 'Topping' } },
      })
    ).id;
    const res = await http()
      .post(`/api/pos/orders/${orderId}/lines`)
      .set(auth(token))
      .send({
        menuItemId: item.id,
        variantId: variantM,
        optionIds: [sugarId, iceId, toppingId],
        qty: 1,
      });
    expect([200, 201]).toContain(res.status);
  }

  it('DoD 1 — BR-01: chỉ một bill mở / bàn (6 request song song)', async () => {
    const owner = await login(app, 'owner@cafe-alpha.local');
    const branchId = owner.user.branchIds[0];
    await openShift(owner.accessToken, branchId);
    const table = await ensureTable(branchId, `T9-${randomUUID().slice(0, 6)}`);
    const attempts = await Promise.allSettled(
      Array.from({ length: 6 }, () =>
        http()
          .post(`/api/tables-kds/tables/${table.id}/open`)
          .set(auth(owner.accessToken))
          .send({ clientOrderId: randomUUID(), idempotencyKey: randomUUID() }),
      ),
    );
    const ok = attempts.filter((a) => a.status === 'fulfilled' && a.value.status === 201);
    const conflict = attempts.filter(
      (a) => a.status === 'fulfilled' && (a.value.status === 409 || a.value.status === 400),
    );
    expect(ok.length).toBe(1);
    expect(conflict.length).toBe(5);
  });

  it('DoD 2 — huỷ món đã gửi: lý do + PIN + hao hụt 50% khi đang làm', async () => {
    const cashier = await login(app, 'thungan@cafe-alpha.local');
    const branchId = cashier.user.branchIds[0];
    await openShift(cashier.accessToken, branchId);
    const table = await ensureTable(branchId, `V9-${randomUUID().slice(0, 6)}`);
    const opened = await http()
      .post(`/api/tables-kds/tables/${table.id}/open`)
      .set(auth(cashier.accessToken))
      .send({ clientOrderId: randomUUID(), idempotencyKey: randomUUID() })
      .expect(201);
    const orderId = opened.body.id as string;
    await addCoffeeLine(cashier.accessToken, orderId);
    const sent = await http()
      .post(`/api/tables-kds/orders/${orderId}/send-kitchen`)
      .set(auth(cashier.accessToken))
      .send({ idempotencyKey: randomUUID() })
      .expect(201);
    expect(sent.body.ticketIds?.length).toBeGreaterThan(0);
    const prisma = prismaOf(app);
    const ticketLine = await prisma.kitchenTicketLine.findFirstOrThrow({
      where: { tenantId: cashier.user.tenantId, orderLine: { orderId } },
    });
    await http()
      .post(`/api/tables-kds/kds/lines/${ticketLine.id}/accept`)
      .set(auth(cashier.accessToken))
      .expect(201);
    const beforeWaste = await prisma.stockDoc.count({
      where: { tenantId: cashier.user.tenantId, docType: 'WASTE' },
    });
    const voidRes = await http()
      .post(`/api/tables-kds/orders/${orderId}/lines/${ticketLine.orderLineId}/void-sent`)
      .set(auth(cashier.accessToken))
      .send({ reason: 'Khách đổi ý', managerPin: '110001' })
      .expect(201);
    expect(voidRes.body.wasteRatio).toBe(0.5);
    const afterWaste = await prisma.stockDoc.count({
      where: { tenantId: cashier.user.tenantId, docType: 'WASTE' },
    });
    expect(afterWaste).toBeGreaterThan(beforeWaste);
    const line = await prisma.orderLine.findFirstOrThrow({ where: { id: ticketLine.orderLineId } });
    expect(line.kitchenLineStatus).toBe('VOIDED');
  });

  it('DoD 3 — KDS: đúng trạm, SLA, tenant isolation event bus', async () => {
    const cashier = await login(app, 'thungan@cafe-alpha.local');
    const beta = await login(app, 'owner@tea-beta.local');
    const branchId = cashier.user.branchIds[0];
    await openShift(cashier.accessToken, branchId);
    const station = await prismaOf(app).kitchenStation.findFirstOrThrow({
      where: { tenantId: cashier.user.tenantId, branchId, code: 'BAR' },
    });
    const table = await ensureTable(branchId, `K9-${randomUUID().slice(0, 6)}`);
    const opened = await http()
      .post(`/api/tables-kds/tables/${table.id}/open`)
      .set(auth(cashier.accessToken))
      .send({ clientOrderId: randomUUID(), idempotencyKey: randomUUID() })
      .expect(201);
    const orderId = opened.body.id as string;
    await addCoffeeLine(cashier.accessToken, orderId);
    await http()
      .post(`/api/tables-kds/orders/${orderId}/send-kitchen`)
      .set(auth(cashier.accessToken))
      .send({ idempotencyKey: randomUUID() })
      .expect(201);
    const tickets = await http()
      .get(`/api/tables-kds/kds/stations/${station.id}/tickets`)
      .set(auth(cashier.accessToken))
      .expect(200);
    expect(tickets.body.length).toBeGreaterThan(0);
    expect(tickets.body[0].stationId).toBe(station.id);
    const svc = app.get((await import('../src/modules/tables-kds/tables-kds.service')).TablesKdsService);
    const sla = svc.slaState(new Date(Date.now() - 12 * 60_000), 15);
    expect(sla).toBe('YELLOW');
    const red = svc.slaState(new Date(Date.now() - 16 * 60_000), 15);
    expect(red).toBe('RED');
    const betaStation = await prismaOf(app).kitchenStation.findFirst({
      where: { tenantId: beta.user.tenantId },
    });
    if (betaStation) {
      const denied = await http()
        .get(`/api/tables-kds/kds/stations/${betaStation.id}/tickets`)
        .set(auth(cashier.accessToken));
      expect([403, 404]).toContain(denied.status);
    }
  });

  it('DoD 4 — BR-13: thanh toán bill bàn trừ BOM một lần', async () => {
    const cashier = await login(app, 'thungan@cafe-alpha.local');
    const branchId = cashier.user.branchIds[0];
    await openShift(cashier.accessToken, branchId);
    const table = await ensureTable(branchId, `P9-${randomUUID().slice(0, 6)}`);
    const opened = await http()
      .post(`/api/tables-kds/tables/${table.id}/open`)
      .set(auth(cashier.accessToken))
      .send({ clientOrderId: randomUUID(), idempotencyKey: randomUUID() })
      .expect(201);
    const orderId = opened.body.id as string;
    await addCoffeeLine(cashier.accessToken, orderId);
    await http()
      .post(`/api/tables-kds/orders/${orderId}/send-kitchen`)
      .set(auth(cashier.accessToken))
      .send({ idempotencyKey: randomUUID() })
      .expect(201);
    const order = await http().get(`/api/pos/orders/${orderId}`).set(auth(cashier.accessToken)).expect(200);
    const grand = Number(order.body.grandTotal);
    await http()
      .post(`/api/pos/orders/${orderId}/pay`)
      .set(auth(cashier.accessToken))
      .send({
        idempotencyKey: randomUUID(),
        payments: [{ method: 'CASH', amount: grand, tendered: grand }],
      })
      .expect(201);
    const prisma = prismaOf(app);
    const bomDocs = await prisma.stockDoc.count({
      where: { tenantId: cashier.user.tenantId, refOrderId: orderId, docType: 'SALE_BOM' },
    });
    expect(bomDocs).toBe(1);
    const tbl = await prisma.diningTable.findFirstOrThrow({ where: { id: table.id } });
    expect(tbl.status).toBe('CLEANING');
  });

  it('DoD 3 — SSE: Xong → sự kiện ≤ 2s, heartbeat, tenant cách ly', async () => {
    const { KdsEventsService } = await import('../src/modules/tables-kds/kds-events.service');
    const events = app.get(KdsEventsService);
    const cashier = await login(app, 'thungan@cafe-alpha.local');
    const beta = await login(app, 'owner@tea-beta.local');
    const branchId = cashier.user.branchIds[0];
    await openShift(cashier.accessToken, branchId);
    const station = await prismaOf(app).kitchenStation.findFirstOrThrow({
      where: { tenantId: cashier.user.tenantId, branchId, code: 'BAR' },
    });
    const ticketRes = await http()
      .post('/api/tables-kds/kds/stream-ticket')
      .set(auth(cashier.accessToken))
      .send({ branchId, stationId: station.id })
      .expect(201);
    expect(ticketRes.body.ticket).toBeTruthy();
    const { KdsStreamTicketService } = await import('../src/modules/tables-kds/kds-stream-ticket.service');
    const ticketCtx = app.get(KdsStreamTicketService).verify(ticketRes.body.ticket as string);
    expect(ticketCtx.kind).toBe('KDS');
    expect(ticketCtx.stationId).toBe(station.id);

    const table = await ensureTable(branchId, `SSE-${randomUUID().slice(0, 6)}`);
    const opened = await http()
      .post(`/api/tables-kds/tables/${table.id}/open`)
      .set(auth(cashier.accessToken))
      .send({ clientOrderId: randomUUID(), idempotencyKey: randomUUID() })
      .expect(201);
    const orderId = opened.body.id as string;
    await addCoffeeLine(cashier.accessToken, orderId);
    await http()
      .post(`/api/tables-kds/orders/${orderId}/send-kitchen`)
      .set(auth(cashier.accessToken))
      .send({ idempotencyKey: randomUUID() })
      .expect(201);
    const tl = await prismaOf(app).kitchenTicketLine.findFirstOrThrow({
      where: { tenantId: cashier.user.tenantId, orderLine: { orderId } },
    });
    await http().post(`/api/tables-kds/kds/lines/${tl.id}/accept`).set(auth(cashier.accessToken)).expect(201);

    const { firstValueFrom } = await import('rxjs');
    const { filter, timeout } = await import('rxjs/operators');
    let sseMs = 0;
    const got = firstValueFrom(
      events.streamKds(cashier.user.tenantId, branchId, station.id).pipe(
        filter((m) => {
          const p = JSON.parse(m.data as string);
          return p.type === 'LINE_UPDATED';
        }),
        timeout(2500),
      ),
    );
    const t0 = Date.now();
    await http().post(`/api/tables-kds/kds/lines/${tl.id}/done`).set(auth(cashier.accessToken)).expect(201);
    const msg = await got;
    sseMs = Date.now() - t0;
    const parsed = JSON.parse(msg.data as string);
    expect(parsed.type).toBe('LINE_UPDATED');
    expect(sseMs).toBeLessThan(2000);

    const heartbeatMsg = await firstValueFrom(
      events.streamKds(cashier.user.tenantId, branchId, station.id).pipe(
        filter((m) => JSON.parse(m.data as string).type === 'HEARTBEAT'),
        timeout(Number(process.env.KDS_HEARTBEAT_MS ?? 17_000) + 500),
      ),
    );
    expect(JSON.parse(heartbeatMsg.data as string).type).toBe('HEARTBEAT');

    let betaHeard = false;
    const sub = events.streamKds(beta.user.tenantId, branchId, station.id).subscribe((m) => {
      const p = JSON.parse(m.data as string) as { tenantId?: string };
      if (p.tenantId === cashier.user.tenantId) betaHeard = true;
    });
    events.emitKds(cashier.user.tenantId, branchId, { type: 'SNAPSHOT', stationId: station.id });
    await new Promise((r) => setTimeout(r, 50));
    sub.unsubscribe();
    expect(betaHeard).toBe(false);
  }, 30_000);

  it('DoD 4 — pay() song song gửi bếp: không 40P01, tổng khớp', async () => {
    const cashier = await login(app, 'thungan@cafe-alpha.local');
    const branchId = cashier.user.branchIds[0];
    await openShift(cashier.accessToken, branchId);
    const table = await ensureTable(branchId, `CY-${randomUUID().slice(0, 6)}`);
    const opened = await http()
      .post(`/api/tables-kds/tables/${table.id}/open`)
      .set(auth(cashier.accessToken))
      .send({ clientOrderId: randomUUID(), idempotencyKey: randomUUID() })
      .expect(201);
    const orderId = opened.body.id as string;
    await addCoffeeLine(cashier.accessToken, orderId);
    await http()
      .post(`/api/tables-kds/orders/${orderId}/send-kitchen`)
      .set(auth(cashier.accessToken))
      .send({ idempotencyKey: randomUUID() })
      .expect(201);
    const order = await http().get(`/api/pos/orders/${orderId}`).set(auth(cashier.accessToken)).expect(200);
    const grand = Number(order.body.grandTotal);
    const payKey = randomUUID();
    const results = await Promise.allSettled([
      http()
        .post(`/api/pos/orders/${orderId}/pay`)
        .set(auth(cashier.accessToken))
        .send({
          idempotencyKey: payKey,
          payments: [{ method: 'CASH', amount: grand, tendered: grand }],
        }),
      http()
        .post(`/api/tables-kds/orders/${orderId}/send-kitchen`)
        .set(auth(cashier.accessToken))
        .send({ idempotencyKey: randomUUID() }),
      addCoffeeLine(cashier.accessToken, orderId),
    ]);
    const payOk = results.filter(
      (r) =>
        r.status === 'fulfilled' &&
        r.value != null &&
        typeof r.value === 'object' &&
        'status' in r.value &&
        (r.value as { status: number }).status === 201,
    );
    expect(payOk.length).toBeGreaterThanOrEqual(1);
    expect(results.every((r) => r.status !== 'rejected' || !String(r.reason).includes('40P01'))).toBe(true);
    const after = await http().get(`/api/pos/orders/${orderId}`).set(auth(cashier.accessToken)).expect(200);
    expect(after.body.status).toBe('PAID');
    expect(Number(after.body.grandTotal)).toBe(grand);
  });

  it('Chia bill BY_HEAD — tổng khớp, BOM một lần trên bill gốc', async () => {
    const cashier = await login(app, 'thungan@cafe-alpha.local');
    const branchId = cashier.user.branchIds[0];
    await openShift(cashier.accessToken, branchId);
    const table = await ensureTable(branchId, `SP-${randomUUID().slice(0, 6)}`);
    const opened = await http()
      .post(`/api/tables-kds/tables/${table.id}/open`)
      .set(auth(cashier.accessToken))
      .send({ clientOrderId: randomUUID(), idempotencyKey: randomUUID() })
      .expect(201);
    const orderId = opened.body.id as string;
    await addCoffeeLine(cashier.accessToken, orderId);
    await http()
      .post(`/api/tables-kds/orders/${orderId}/send-kitchen`)
      .set(auth(cashier.accessToken))
      .send({ idempotencyKey: randomUUID() })
      .expect(201);
    const parent = await http().get(`/api/pos/orders/${orderId}`).set(auth(cashier.accessToken)).expect(200);
    const total = Number(parent.body.grandTotal);
    const split = await http()
      .post(`/api/tables-kds/orders/${orderId}/split-bill`)
      .set(auth(cashier.accessToken))
      .send({ mode: 'BY_HEAD', parts: 3 })
      .expect(201);
    const partsSum = split.body.parts.reduce((s: number, p: { targetAmount: number }) => s + p.targetAmount, 0);
    expect(partsSum).toBe(total);
    for (const part of split.body.parts) {
      const amt = Number(part.order.grandTotal);
      await http()
        .post(`/api/pos/orders/${part.order.id}/pay`)
        .set(auth(cashier.accessToken))
        .send({
          idempotencyKey: randomUUID(),
          payments: [{ method: 'CASH', amount: amt, tendered: amt }],
        })
        .expect(201);
    }
    const prisma = prismaOf(app);
    const bom = await prisma.stockDoc.count({
      where: { tenantId: cashier.user.tenantId, refOrderId: orderId, docType: 'SALE_BOM' },
    });
    expect(bom).toBe(1);
    const host = await prisma.order.findFirstOrThrow({ where: { id: orderId } });
    expect(host.status).toBe('PAID');
  });

  it('Báo hết món — khoá bán đúng chi nhánh', async () => {
    const barista = await login(app, 'barista@cafe-alpha.local');
    const branchId = barista.user.branchIds[0];
    const tenant = await prismaOf(app).tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    const item = await prismaOf(app).menuItem.findFirstOrThrow({ where: { tenantId: tenant.id, sku: 'CF-DEN' } });
    await http()
      .post(`/api/tables-kds/kds/menu-items/${item.id}/sold-out`)
      .set(auth(barista.accessToken))
      .send({ branchId, reason: 'Hết liệu' })
      .expect(201);
    const menu = await http().get(`/api/pos/branches/${branchId}/menu`).set(auth(barista.accessToken)).expect(200);
    const row = menu.body.categories.flatMap((c: { items: { id: string; isAvailable: boolean }[] }) => c.items).find((i: { id: string }) => i.id === item.id);
    expect(row.isAvailable).toBe(false);
  });
});