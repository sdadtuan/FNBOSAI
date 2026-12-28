import { INestApplication } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { createApp, login, prismaOf } from './helpers';

const PASSWORD = 'Owner@12345';
const MANAGER_PIN = '246810';
const DAY = 86_400_000;

type Tenant = { id: string; code: string; branchId: string; ownerEmail: string; token: string };
type Line = { menuItemId: string; variantId: string; qty: number };

describe('Step 7 review fixes — payment race, plan limits, module flags, vouchers, Menu Engineering', () => {
  let app: INestApplication;
  let superToken: string;
  const suffix = randomUUID().slice(0, 6).toUpperCase();
  let seq = 0;

  const http = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const today = () =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

  async function onboard(planCode: string): Promise<Tenant> {
    seq += 1;
    const code = `T7R_${suffix}_${seq}`;
    const ownerEmail = `owner${seq}.${suffix.toLowerCase()}@step7r.local`;
    const res = await http()
      .post('/api/super-admin/tenants')
      .set(auth(superToken))
      .send({
        code,
        name: `Step7R ${code}`,
        ownerFullName: 'Chủ quán test',
        ownerEmail,
        ownerPassword: PASSWORD,
        branchCode: 'CN1',
        branchName: 'Chi nhánh 1',
        planCode,
        billingCycle: 'MONTHLY',
        sampleData: 'none',
      })
      .expect(201);
    const logged = await http().post('/api/auth/login').send({ tenantCode: code, email: ownerEmail, password: PASSWORD }).expect(201);
    return { id: res.body.tenant.id, code, branchId: res.body.branch.id, ownerEmail, token: logged.body.accessToken };
  }

  async function createItem(token: string, name: string, price: number) {
    const c = await http().post('/api/categories').set(auth(token)).send({ name: `Nhóm ${name}` }).expect(201);
    const res = await http()
      .post('/api/menu-items')
      .set(auth(token))
      .send({
        categoryId: c.body.id,
        sku: `SKU-${randomUUID().slice(0, 8).toUpperCase()}`,
        name,
        basePrice: price,
        trackStock: false,
        variants: [{ name: 'M', price, isDefault: true }],
      })
      .expect(201);
    return { id: res.body.id as string, variantId: res.body.variants[0].id as string };
  }

  async function openShift(token: string, branchId: string) {
    const cur = await http().get(`/api/pos/shifts/current?branchId=${branchId}`).set(auth(token));
    if (cur.body?.id && cur.body.status === 'OPEN') return;
    await http().post('/api/pos/shifts/open').set(auth(token)).send({ branchId, openingCash: 0 }).expect(201);
  }

  async function createOrder(token: string, branchId: string, lines: Line[], orderType = 'TAKEAWAY') {
    const res = await http()
      .post('/api/pos/orders')
      .set(auth(token))
      .send({ branchId, orderType, clientOrderId: randomUUID(), idempotencyKey: randomUUID(), lines })
      .expect(201);
    return res.body;
  }

  function payRequest(token: string, orderId: string, amount: number) {
    return http()
      .post(`/api/pos/orders/${orderId}/pay`)
      .set(auth(token))
      .send({ idempotencyKey: randomUUID(), payments: [{ method: 'CASH', amount, tendered: amount }] });
  }

  async function setManagerPin(t: Tenant) {
    await prismaOf(app).employee.updateMany({
      where: { tenantId: t.id, email: t.ownerEmail },
      data: { pinHash: await bcrypt.hash(MANAGER_PIN, 10) },
    });
  }

  beforeAll(async () => {
    app = await createApp();
    const res = await http().post('/api/auth/login').send({ tenantCode: 'PTT_PLATFORM', email: 'super@ptt.local', password: 'Owner@123' });
    expect(res.status).toBe(201);
    superToken = res.body.accessToken;
  });

  afterAll(async () => {
    await app.close();
  });

  it('H1 — pay racing a line edit never closes PAID with money different from grandTotal', async () => {
    const t = await onboard('PRO');
    const a = await createItem(t.token, 'Cà phê race', 50000);
    const b = await createItem(t.token, 'Trà race', 50000);
    await openShift(t.token, t.branchId);
    const prisma = prismaOf(app);
    let paidCount = 0;
    let editWins = 0;
    for (let i = 0; i < 8; i++) {
      const order = await createOrder(t.token, t.branchId, [{ menuItemId: a.id, variantId: a.variantId, qty: 1 }]);
      expect(Number(order.grandTotal)).toBe(54000);
      const [payRes, addRes] = await Promise.all([
        payRequest(t.token, order.id, 54000),
        http().post(`/api/pos/orders/${order.id}/lines`).set(auth(t.token)).send({ menuItemId: b.id, variantId: b.variantId, qty: 1 }),
      ]);
      const final = await prisma.order.findUniqueOrThrow({ where: { id: order.id }, include: { lines: true, payments: true } });
      const qty = final.lines.reduce((s, l) => s + l.qty, 0);
      if (final.status === 'PAID') {
        paidCount++;
        const collected = final.payments.reduce((s, p) => s + Number(p.amount), 0);
        expect(collected).toBe(Number(final.grandTotal));
        expect(Number(final.grandTotal)).toBe(54000 * qty);
        expect(addRes.status).toBe(400);
      } else {
        editWins++;
        expect(payRes.status).toBe(400);
        expect(final.payments).toHaveLength(0);
        expect(qty).toBe(2);
      }
    }
    expect(paidCount + editWins).toBe(8);

    // Deterministic stale-total case: the cashier's amount predates a line edit.
    const stale = await createOrder(t.token, t.branchId, [{ menuItemId: a.id, variantId: a.variantId, qty: 1 }]);
    await http().post(`/api/pos/orders/${stale.id}/lines`).set(auth(t.token)).send({ menuItemId: b.id, variantId: b.variantId, qty: 1 }).expect(201);
    const rejected = await payRequest(t.token, stale.id, 54000);
    expect(rejected.status).toBe(400);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: stale.id } })).status).toBe('OPEN');
    expect((await payRequest(t.token, stale.id, 108000)).status).toBe(201);
  });

  it('H2/H3 — POS devices on Starter stay ≤ 2 under parallel requests on both routes; branches respect PRO limit', async () => {
    const t = await onboard('STARTER');
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        i % 2 === 0
          ? http().post('/api/pos/devices').set(auth(t.token)).send({ branchId: t.branchId, name: `POS ${i}` })
          : http().post('/api/auth/pos-device').set(auth(t.token)).send({ tenantCode: t.code, branchId: t.branchId, name: `POS ${i}` }),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(2);
    const refused = results.filter((r) => r.status === 403);
    expect(refused).toHaveLength(4);
    for (const r of refused) expect(r.body.code).toBe('PLAN_LIMIT');
    expect(await prismaOf(app).device.count({ where: { tenantId: t.id, type: 'POS', isActive: true } })).toBe(2);

    const legacy = await http().post('/api/auth/pos-device').set(auth(t.token)).send({ tenantCode: t.code, branchId: t.branchId, name: 'POS legacy' });
    expect(legacy.status).toBe(403);
    expect(legacy.body.code).toBe('PLAN_LIMIT');

    const pro = await onboard('PRO');
    const plan = await prismaOf(app).saasPlan.findUniqueOrThrow({ where: { code: 'PRO' } });
    const branches = await Promise.all(
      Array.from({ length: 6 }, (_, i) => http().post('/api/branches').set(auth(pro.token)).send({ code: `P${i}`, name: `Chi nhánh P${i}` })),
    );
    expect(branches.filter((r) => r.status === 201)).toHaveLength(plan.maxBranches! - 1);
    expect(await prismaOf(app).branch.count({ where: { tenantId: pro.id, status: 'ACTIVE' } })).toBe(plan.maxBranches);
  });

  it('M1 — inventory/cash reports, exports and POS stock warnings follow the module flags', async () => {
    const t = await onboard('PRO');
    const range = `from=${today()}&to=${today()}`;
    await http().get(`/api/reports/inventory?${range}`).set(auth(t.token)).expect(200);
    await http().get(`/api/reports/cash?${range}`).set(auth(t.token)).expect(200);
    const setFlag = (featureCode: string, enabled: boolean | null) =>
      http().put(`/api/super-admin/tenants/${t.id}/features`).set(auth(superToken)).send({ featureCode, enabled }).expect(200);

    await setFlag('INVENTORY', false);
    await setFlag('FINANCE', false);
    const blocked = [
      `/api/reports/inventory?${range}`,
      `/api/reports/export?type=inventory&format=csv&${range}`,
      `/api/pos/branches/${t.branchId}/stock-warnings`,
    ];
    for (const path of blocked) {
      const res = await http().get(path).set(auth(t.token));
      expect({ path, status: res.status, code: res.body.code }).toEqual({ path, status: 403, code: 'FEATURE_DISABLED' });
    }
    await http().get(`/api/reports/cash?${range}`).set(auth(t.token)).expect(200);
    await http().get(`/api/reports/export?type=cash&format=csv&${range}`).set(auth(t.token)).expect(200);
    await http().get(`/api/reports/export?type=revenue&format=csv&${range}`).set(auth(t.token)).expect(200);
    const dash = await http().get(`/api/reports/dashboard?${range}`).set(auth(t.token)).expect(200);
    expect(dash.body.inventory).toBeNull();
    expect(dash.body.cash).not.toBeNull();
    expect(dash.body.modules).toEqual({ inventory: false, cash: true });
    expect(dash.body.revenueDay).toBeDefined();

    await setFlag('INVENTORY', null);
    await setFlag('FINANCE', null);
    await http().get(`/api/pos/branches/${t.branchId}/stock-warnings`).set(auth(t.token)).expect(200);
    const restored = await http().get(`/api/reports/dashboard?${range}`).set(auth(t.token)).expect(200);
    expect(restored.body.inventory).not.toBeNull();
    expect(restored.body.cash).not.toBeNull();
  });

  it('M2 — changing DINE_IN/TAKEAWAY re-prices promotions scoped to an order type', async () => {
    const t = await onboard('PRO');
    const item = await createItem(t.token, 'Bạc xỉu', 50000);
    await openShift(t.token, t.branchId);
    await http()
      .post('/api/promotions')
      .set(auth(t.token))
      .send({
        code: 'DINE5K',
        name: 'Ngồi tại chỗ giảm 5k',
        type: 'AMOUNT',
        value: 5000,
        orderTypes: ['DINE_IN'],
        startAt: new Date(Date.now() - DAY).toISOString(),
        endAt: new Date(Date.now() + DAY).toISOString(),
      })
      .expect(201);
    const order = await createOrder(t.token, t.branchId, [{ menuItemId: item.id, variantId: item.variantId, qty: 1 }]);
    expect(Number(order.promotionDiscount)).toBe(0);
    const dine = await http().patch(`/api/pos/orders/${order.id}`).set(auth(t.token)).send({ orderType: 'DINE_IN' }).expect(200);
    expect(Number(dine.body.promotionDiscount)).toBe(5000);
    expect(Number(dine.body.grandTotal)).toBeLessThan(Number(order.grandTotal));
    const back = await http().patch(`/api/pos/orders/${order.id}`).set(auth(t.token)).send({ orderType: 'TAKEAWAY' }).expect(200);
    expect(Number(back.body.promotionDiscount)).toBe(0);
    expect(Number(back.body.grandTotal)).toBe(Number(order.grandTotal));
  });

  it('M3 — voiding a bill returns its voucher use, never below zero', async () => {
    const t = await onboard('PRO');
    await setManagerPin(t);
    const prisma = prismaOf(app);
    const item = await createItem(t.token, 'Trà vải', 50000);
    await openShift(t.token, t.branchId);
    const promo = await http()
      .post('/api/promotions')
      .set(auth(t.token))
      .send({
        code: 'VC_VOID',
        name: 'Voucher 10k',
        type: 'AMOUNT',
        value: 10000,
        requiresVoucher: true,
        startAt: new Date(Date.now() - DAY).toISOString(),
        endAt: new Date(Date.now() + DAY).toISOString(),
      })
      .expect(201);
    const code = `VV${suffix}`;
    await http().post('/api/vouchers/issue').set(auth(t.token)).send({ promotionId: promo.body.id, quantity: 1, code, maxUses: 1 }).expect(201);

    const order = await createOrder(t.token, t.branchId, [{ menuItemId: item.id, variantId: item.variantId, qty: 1 }]);
    const priced = (await http().post(`/api/pos/orders/${order.id}/voucher`).set(auth(t.token)).send({ code }).expect(201)).body;
    expect((await payRequest(t.token, order.id, Number(priced.grandTotal))).status).toBe(201);
    expect((await prisma.voucher.findFirstOrThrow({ where: { tenantId: t.id, code } })).usedCount).toBe(1);

    await http()
      .post(`/api/pos/orders/${order.id}/void`)
      .set(auth(t.token))
      .send({ type: 'VOID', reasonText: 'Khách huỷ', managerPin: MANAGER_PIN, prepStatus: 'QUEUED' })
      .expect(201);
    expect((await prisma.voucher.findFirstOrThrow({ where: { tenantId: t.id, code } })).usedCount).toBe(0);

    const next = await createOrder(t.token, t.branchId, [{ menuItemId: item.id, variantId: item.variantId, qty: 1 }]);
    const reused = await http().post(`/api/pos/orders/${next.id}/voucher`).set(auth(t.token)).send({ code });
    expect(reused.status).toBe(201);
    expect((await payRequest(t.token, next.id, Number(reused.body.grandTotal))).status).toBe(201);

    // A voucher counter already at zero (e.g. reset by an admin) is not pushed negative by a void.
    await prisma.voucher.updateMany({ where: { tenantId: t.id, code }, data: { usedCount: 0 } });
    await http()
      .post(`/api/pos/orders/${next.id}/void`)
      .set(auth(t.token))
      .send({ type: 'VOID', reasonText: 'Khách huỷ', managerPin: MANAGER_PIN, prepStatus: 'QUEUED' })
      .expect(201);
    expect((await prisma.voucher.findFirstOrThrow({ where: { tenantId: t.id, code } })).usedCount).toBe(0);
  });

  it('M4/M5 — Menu Engineering nets manual discounts, drops full refunds, and GET never writes', async () => {
    const t = await onboard('PRO');
    await setManagerPin(t);
    const prisma = prismaOf(app);
    const kept = await createItem(t.token, 'Món giảm tay', 50000);
    const refunded = await createItem(t.token, 'Món hoàn tiền', 40000);
    await openShift(t.token, t.branchId);

    const o1 = await createOrder(t.token, t.branchId, [{ menuItemId: kept.id, variantId: kept.variantId, qty: 2 }]);
    const discounted = (
      await http().post(`/api/pos/orders/${o1.id}/discount`).set(auth(t.token)).send({ amount: 10000, reason: 'Khách quen' }).expect(201)
    ).body;
    expect((await payRequest(t.token, o1.id, Number(discounted.grandTotal))).status).toBe(201);

    const o2 = await createOrder(t.token, t.branchId, [{ menuItemId: refunded.id, variantId: refunded.variantId, qty: 1 }]);
    expect((await payRequest(t.token, o2.id, Number(o2.grandTotal))).status).toBe(201);
    await http()
      .post(`/api/pos/orders/${o2.id}/void`)
      .set(auth(t.token))
      .send({ type: 'REFUND', reasonText: 'Trả hàng', managerPin: MANAGER_PIN, prepStatus: 'QUEUED' })
      .expect(201);

    const day = today();
    const me = await http().get(`/api/business/menu-engineering?from=${day}&to=${day}`).set(auth(t.token)).expect(200);
    const rows = Object.fromEntries(me.body.items.map((i: { itemName: string; revenue: number; qty: number }) => [i.itemName, i]));
    expect(rows['Món giảm tay']).toMatchObject({ qty: 2, revenue: 90000 });
    expect(rows['Món hoàn tiền']).toBeUndefined();
    expect(await prisma.menuEngineeringResult.count({ where: { tenantId: t.id } })).toBe(0);

    await http()
      .patch(`/api/super-admin/tenants/${t.id}/subscription`)
      .set(auth(superToken))
      .send({ endAt: new Date(Date.now() - 30 * DAY).toISOString(), note: 'Test chỉ xem' })
      .expect(200);
    await http().get(`/api/business/menu-engineering?from=${day}&to=${day}`).set(auth(t.token)).expect(200);
    const snap = await http().post(`/api/business/menu-engineering/snapshot?from=${day}&to=${day}`).set(auth(t.token));
    expect(snap.status).toBe(403);
    expect(snap.body.code).toBe('SUBSCRIPTION_READ_ONLY');
    expect(await prisma.menuEngineeringResult.count({ where: { tenantId: t.id } })).toBe(0);
  });

  it('updateCombo rejects branches of another tenant; a CANCELLED subscription is not in service', async () => {
    const t = await onboard('PRO');
    const a = await createItem(t.token, 'Combo A', 30000);
    const b = await createItem(t.token, 'Combo B', 30000);
    const combo = await http()
      .post('/api/combos')
      .set(auth(t.token))
      .send({ code: 'CBX', name: 'Combo X', price: 50000, items: [{ menuItemId: a.id }, { menuItemId: b.id }] })
      .expect(201);
    const alpha = await login(app, 'owner@cafe-alpha.local');
    const foreignBranch = alpha.user.branchIds[0];
    const bad = await http().patch(`/api/combos/${combo.body.id}`).set(auth(t.token)).send({ branchIds: [foreignBranch] });
    expect(bad.status).toBe(400);
    await http().patch(`/api/combos/${combo.body.id}`).set(auth(t.token)).send({ branchIds: [t.branchId, t.branchId] }).expect(200);

    const before = await http().get('/api/super-admin/dashboard').set(auth(superToken)).expect(200);
    expect(before.body.breakdown.some((r: { tenantId: string }) => r.tenantId === t.id)).toBe(true);
    await http().post(`/api/super-admin/tenants/${t.id}/status`).set(auth(superToken)).send({ status: 'CANCELLED', reason: 'Khách huỷ hợp đồng' }).expect(201);
    await http().post(`/api/super-admin/tenants/${t.id}/status`).set(auth(superToken)).send({ status: 'ACTIVE', reason: 'Mở lại để xem dữ liệu' }).expect(201);
    const relogged = await http().post('/api/auth/login').send({ tenantCode: t.code, email: t.ownerEmail, password: PASSWORD }).expect(201);
    const me = await http().get('/api/saas/me').set(auth(relogged.body.accessToken)).expect(200);
    expect(me.body.state).toBe('READ_ONLY');
    expect(me.body.readOnly).toBe(true);
    const write = await http().post('/api/categories').set(auth(relogged.body.accessToken)).send({ name: 'Sau huỷ' });
    expect(write.status).toBe(403);
    expect(write.body.code).toBe('SUBSCRIPTION_READ_ONLY');
    const after = await http().get('/api/super-admin/dashboard').set(auth(superToken)).expect(200);
    expect(after.body.breakdown.some((r: { tenantId: string }) => r.tenantId === t.id)).toBe(false);
  });
});
