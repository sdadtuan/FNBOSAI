import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { createApp, login, prismaOf } from './helpers';

const PASSWORD = 'Owner@12345';
const DAY = 86_400_000;

type Tenant = { id: string; code: string; branchId: string; ownerEmail: string; token: string };

describe('Step 7 — business KPI, promotions, Super Admin SaaS (DoD)', () => {
  let app: INestApplication;
  let superToken: string;
  const suffix = randomUUID().slice(0, 6).toUpperCase();
  let seq = 0;

  const http = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function loginTenant(tenantCode: string, email: string, password = PASSWORD) {
    const res = await http().post('/api/auth/login').send({ tenantCode, email, password });
    return res;
  }

  async function onboard(planCode: string, billingCycle: 'MONTHLY' | 'YEARLY', trial = false): Promise<Tenant> {
    seq += 1;
    const code = `T7_${suffix}_${seq}`;
    const ownerEmail = `owner${seq}.${suffix.toLowerCase()}@step7.local`;
    const res = await http()
      .post('/api/super-admin/tenants')
      .set(auth(superToken))
      .send({
        code,
        name: `Step7 ${code}`,
        ownerFullName: 'Chủ quán test',
        ownerEmail,
        ownerPassword: PASSWORD,
        branchCode: 'CN1',
        branchName: 'Chi nhánh 1',
        planCode,
        billingCycle,
        trial,
        sampleData: 'none',
      })
      .expect(201);
    const logged = await loginTenant(code, ownerEmail);
    expect(logged.status).toBe(201);
    return { id: res.body.tenant.id, code, branchId: res.body.branch.id, ownerEmail, token: logged.body.accessToken };
  }

  async function createItem(token: string, name: string, price: number, categoryId?: string) {
    let cat = categoryId;
    if (!cat) {
      const c = await http().post('/api/categories').set(auth(token)).send({ name: `Nhóm ${name}` }).expect(201);
      cat = c.body.id;
    }
    const sku = `SKU-${randomUUID().slice(0, 8).toUpperCase()}`;
    const res = await http()
      .post('/api/menu-items')
      .set(auth(token))
      .send({ categoryId: cat, sku, name, basePrice: price, trackStock: false, variants: [{ name: 'M', price, isDefault: true }] })
      .expect(201);
    return { id: res.body.id as string, variantId: res.body.variants[0].id as string, categoryId: cat! };
  }

  async function openShift(token: string, branchId: string) {
    const cur = await http().get(`/api/pos/shifts/current?branchId=${branchId}`).set(auth(token));
    if (cur.body?.id && cur.body.status === 'OPEN') return;
    await http().post('/api/pos/shifts/open').set(auth(token)).send({ branchId, openingCash: 0 }).expect(201);
  }

  async function createOrder(token: string, branchId: string, lines: { menuItemId: string; variantId: string; qty: number }[]) {
    const res = await http()
      .post('/api/pos/orders')
      .set(auth(token))
      .send({ branchId, orderType: 'TAKEAWAY', clientOrderId: randomUUID(), idempotencyKey: randomUUID(), lines })
      .expect(201);
    return res.body;
  }

  async function pay(token: string, order: { id: string; grandTotal: number | string }) {
    const amount = Number(order.grandTotal);
    const res = await http()
      .post(`/api/pos/orders/${order.id}/pay`)
      .set(auth(token))
      .send({ idempotencyKey: randomUUID(), payments: [{ method: 'CASH', amount, tendered: amount }] })
      .expect(201);
    return res.body;
  }

  function vnBusinessDay(date = new Date()) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
  }

  beforeAll(async () => {
    app = await createApp();
    const res = await loginTenant('PTT_PLATFORM', 'super@ptt.local', 'Owner@123');
    expect(res.status).toBe(201);
    expect(res.body.user.isPlatform).toBe(true);
    superToken = res.body.accessToken;
  });

  afterAll(async () => {
    await app.close();
  });

  it('DoD 1 — KPI % achieved and end-of-month forecast by business day', async () => {
    const t = await onboard('PRO', 'MONTHLY');
    const item = await createItem(t.token, 'Cà phê KPI', 50000);
    await openShift(t.token, t.branchId);
    for (let i = 0; i < 2; i++) {
      const order = await createOrder(t.token, t.branchId, [{ menuItemId: item.id, variantId: item.variantId, qty: 1 }]);
      expect(Number(order.grandTotal)).toBe(54000);
      await pay(t.token, order);
    }
    const asOf = new Date();
    const today = vnBusinessDay(asOf);
    const periodKey = today.slice(0, 7);
    await http()
      .post('/api/business/kpi-targets')
      .set(auth(t.token))
      .send({ branchId: t.branchId, periodType: 'MONTH', periodKey, metric: 'REVENUE', targetValue: 1_000_000 })
      .expect(201);
    const res = await http()
      .get(`/api/business/kpi?branchId=${t.branchId}&periodType=MONTH&periodKey=${periodKey}&asOf=${asOf.toISOString()}`)
      .set(auth(t.token))
      .expect(200);
    const rev = res.body.branches[0].metrics.find((m: { metric: string }) => m.metric === 'REVENUE');
    const [y, m] = periodKey.split('-').map(Number);
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const day = Number(today.slice(8, 10));
    expect(rev.actual).toBe(108000);
    expect(rev.pct).toBeCloseTo(10.8, 2);
    expect(rev.forecast).toBe(Math.round(108000 / (day / daysInMonth)));
    const orders = res.body.branches[0].metrics.find((x: { metric: string }) => x.metric === 'ORDERS');
    expect(orders.actual).toBe(2);
    const audit = await prismaOf(app).auditLog.count({ where: { tenantId: t.id, action: 'KPI_TARGET_CREATE' } });
    expect(audit).toBe(1);

    const dash = await http().get('/api/business/dashboard').set(auth(t.token)).expect(200);
    expect(dash.body.today.revenue).toBe(108000);
    expect(dash.body.kpi.pct).toBeCloseTo(10.8, 2);
    expect(dash.body.pnl).not.toBeNull();
  });

  it('DoD 2 — Menu Engineering classifies items into 4 quadrants with suggestions', async () => {
    const t = await onboard('PRO', 'MONTHLY');
    const prisma = prismaOf(app);
    const specs = [
      { name: 'Ngôi sao', price: 50000, qty: 10, unitCost: 10000 },
      { name: 'Bò sữa', price: 30000, qty: 10, unitCost: 25000 },
      { name: 'Dấu hỏi', price: 50000, qty: 2, unitCost: 10000 },
      { name: 'Nên bỏ', price: 30000, qty: 2, unitCost: 25000 },
    ];
    await openShift(t.token, t.branchId);
    const ids: Record<string, string> = {};
    for (const s of specs) {
      const item = await createItem(t.token, s.name, s.price);
      ids[s.name] = item.id;
      const order = await createOrder(t.token, t.branchId, [{ menuItemId: item.id, variantId: item.variantId, qty: s.qty }]);
      await pay(t.token, order);
      // Simulates the BOM cost snapshot written at payment for items with recipes.
      await prisma.orderLine.updateMany({ where: { orderId: order.id }, data: { costTotal: s.unitCost * s.qty } });
      await prisma.order.update({ where: { id: order.id }, data: { stockPosted: true } });
    }
    const today = vnBusinessDay();
    const res = await http()
      .get(`/api/business/menu-engineering?from=${today}&to=${today}`)
      .set(auth(t.token))
      .expect(200);
    expect(res.body.avgQty).toBe(6);
    expect(res.body.avgMargin).toBe(22500);
    const q = Object.fromEntries(res.body.items.map((i: { itemName: string; quadrant: string }) => [i.itemName, i.quadrant]));
    expect(q).toEqual({ 'Ngôi sao': 'STAR', 'Bò sữa': 'PLOWHORSE', 'Dấu hỏi': 'PUZZLE', 'Nên bỏ': 'DOG' });
    expect(res.body.counts).toEqual({ STAR: 1, PLOWHORSE: 1, PUZZLE: 1, DOG: 1 });
    for (const i of res.body.items) expect(i.suggestion.length).toBeGreaterThan(10);
    expect(await prisma.menuEngineeringResult.count({ where: { tenantId: t.id } })).toBe(0);
    await http()
      .post(`/api/business/menu-engineering/snapshot?from=${today}&to=${today}`)
      .set(auth(t.token))
      .expect(201);
    expect(await prisma.menuEngineeringResult.count({ where: { tenantId: t.id } })).toBe(4);

    const bill = await http().get(`/api/business/bill-structure?from=${today}&to=${today}`).set(auth(t.token)).expect(200);
    expect(bill.body.bills).toBe(4);
    expect(bill.body.attachRatePct).toBe(100);
    const csv = await http()
      .get(`/api/business/export?type=menu-engineering&format=csv&from=${today}&to=${today}`)
      .set(auth(t.token))
      .expect(200);
    expect(csv.text).toContain('Ngôi sao');
  });

  it('DoD 3 — Starter plan blocks a 2nd branch and a 3rd POS with an upgrade hint (BR-21)', async () => {
    const t = await onboard('STARTER', 'MONTHLY');
    const res = await http().post('/api/branches').set(auth(t.token)).send({ code: 'CN2', name: 'Chi nhánh 2' });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PLAN_LIMIT');
    expect(res.body.suggestedPlan.code).toBe('PRO');
    expect(res.body.message).toContain('Nâng cấp');
    expect(await prismaOf(app).branch.count({ where: { tenantId: t.id } })).toBe(1);

    for (let i = 0; i < 2; i++) {
      await http().post('/api/pos/devices').set(auth(t.token)).send({ branchId: t.branchId, name: `POS ${i}` }).expect(201);
    }
    const third = await http().post('/api/pos/devices').set(auth(t.token)).send({ branchId: t.branchId, name: 'POS 3' });
    expect(third.status).toBe(403);
    expect(third.body.code).toBe('PLAN_LIMIT');

    await http()
      .post(`/api/super-admin/tenants/${t.id}/subscription`)
      .set(auth(superToken))
      .send({ planCode: 'PRO', billingCycle: 'MONTHLY' })
      .expect(201);
    await http().post('/api/branches').set(auth(t.token)).send({ code: 'CN2', name: 'Chi nhánh 2' }).expect(201);
    const subs = await prismaOf(app).tenantSubscription.findMany({ where: { tenantId: t.id } });
    expect(subs).toHaveLength(2);
    expect(subs.filter((s) => s.isCurrent)).toHaveLength(1);
  });

  it('DoD 4 — disabling the HRM flag blocks the HRM API and hides the module', async () => {
    const t = await onboard('PRO', 'MONTHLY');
    await http().get('/api/hrm/profiles').set(auth(t.token)).expect(200);
    await http()
      .put(`/api/super-admin/tenants/${t.id}/features`)
      .set(auth(superToken))
      .send({ featureCode: 'HRM', enabled: false })
      .expect(200);
    const blocked = await http().get('/api/hrm/profiles').set(auth(t.token));
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe('FEATURE_DISABLED');
    // The attendance kiosk has no JWT, so the flag must also be enforced inside the service.
    const device = await http().post('/api/pos/devices').set(auth(t.token)).send({ branchId: t.branchId, name: 'Kiosk' }).expect(201);
    const kiosk = await http()
      .post('/api/hrm/attendance/clock')
      .send({
        tenantCode: t.code,
        branchId: t.branchId,
        deviceId: device.body.deviceId || device.body.id,
        deviceToken: device.body.deviceToken || device.body.token,
        method: 'PIN',
        employeeId: randomUUID(),
        pin: '0000',
        direction: 'IN',
      });
    expect(kiosk.status).toBe(403);
    expect(kiosk.body.code).toBe('FEATURE_DISABLED');
    const me = await http().get('/api/saas/me').set(auth(t.token)).expect(200);
    expect(me.body.features.HRM).toBe(false);
    expect(me.body.features.POS).toBe(true);
    await http().get('/api/branches').set(auth(t.token)).expect(200);

    await http()
      .put(`/api/super-admin/tenants/${t.id}/features`)
      .set(auth(superToken))
      .send({ featureCode: 'HRM', enabled: null })
      .expect(200);
    await http().get('/api/hrm/profiles').set(auth(t.token)).expect(200);
    expect(await prismaOf(app).auditLog.count({ where: { tenantId: t.id, action: 'FEATURE_FLAG_SET' } })).toBe(2);
  });

  it('DoD 5 — expired past grace becomes read-only, data kept; locking blocks login', async () => {
    const t = await onboard('PRO', 'MONTHLY');
    const prisma = prismaOf(app);
    const item = await createItem(t.token, 'Món giữ lại', 30000);
    await http()
      .patch(`/api/super-admin/tenants/${t.id}/subscription`)
      .set(auth(superToken))
      .send({ endAt: new Date(Date.now() - 3 * DAY).toISOString(), note: 'Test hết hạn trong ân hạn' })
      .expect(200);
    let me = await http().get('/api/saas/me').set(auth(t.token)).expect(200);
    expect(me.body.state).toBe('GRACE');
    await http().post('/api/categories').set(auth(t.token)).send({ name: 'Trong ân hạn' }).expect(201);

    await http()
      .patch(`/api/super-admin/tenants/${t.id}/subscription`)
      .set(auth(superToken))
      .send({ endAt: new Date(Date.now() - 10 * DAY).toISOString(), note: 'Test quá ân hạn' })
      .expect(200);
    me = await http().get('/api/saas/me').set(auth(t.token)).expect(200);
    expect(me.body.state).toBe('READ_ONLY');
    expect(me.body.readOnly).toBe(true);
    const write = await http().post('/api/categories').set(auth(t.token)).send({ name: 'Bị chặn' });
    expect(write.status).toBe(403);
    expect(write.body.code).toBe('SUBSCRIPTION_READ_ONLY');
    const shift = await http().post('/api/pos/shifts/open').set(auth(t.token)).send({ branchId: t.branchId, openingCash: 0 });
    expect(shift.status).toBe(403);
    const items = await http().get('/api/menu-items').set(auth(t.token)).expect(200);
    expect(items.body.map((i: { id: string }) => i.id)).toContain(item.id);
    expect(await prisma.category.count({ where: { tenantId: t.id } })).toBe(2);

    await http().post(`/api/super-admin/tenants/${t.id}/subscription/renew`).set(auth(superToken)).send({ cycles: 1 }).expect(201);
    me = await http().get('/api/saas/me').set(auth(t.token)).expect(200);
    expect(me.body.state).toBe('ACTIVE');
    await http().post('/api/categories').set(auth(t.token)).send({ name: 'Sau gia hạn' }).expect(201);

    await http()
      .post(`/api/super-admin/tenants/${t.id}/status`)
      .set(auth(superToken))
      .send({ status: 'SUSPENDED', reason: 'Test khoá tenant' })
      .expect(201);
    const locked = await http().get('/api/branches').set(auth(t.token));
    expect(locked.status).toBe(403);
    expect(locked.body.code).toBe('TENANT_LOCKED');
    expect((await loginTenant(t.code, t.ownerEmail)).status).toBe(401);
    expect(await prisma.menuItem.count({ where: { tenantId: t.id } })).toBe(1);
    await http()
      .post(`/api/super-admin/tenants/${t.id}/status`)
      .set(auth(superToken))
      .send({ status: 'ACTIVE', reason: 'Mở lại sau test' })
      .expect(201);
    expect((await loginTenant(t.code, t.ownerEmail)).status).toBe(201);
  });

  it('DoD 6 — MRR counts monthly price and yearly ÷ 12; trial excluded', async () => {
    const plans = await http().get('/api/super-admin/plans').set(auth(superToken)).expect(200);
    const pro = plans.body.find((p: { code: string }) => p.code === 'PRO');
    const monthly = Number(pro.priceMonthly);
    const yearly = Number(pro.priceYearly);
    const before = await http().get('/api/super-admin/dashboard').set(auth(superToken)).expect(200);
    const m = await onboard('PRO', 'MONTHLY');
    const y = await onboard('PRO', 'YEARLY');
    const tr = await onboard('PRO', 'MONTHLY', true);
    const after = await http().get('/api/super-admin/dashboard').set(auth(superToken)).expect(200);
    const row = (id: string) => after.body.breakdown.find((b: { tenantId: string }) => b.tenantId === id);
    expect(row(m.id).mrr).toBe(monthly);
    expect(row(y.id).mrr).toBeCloseTo(yearly / 12, 2);
    expect(row(tr.id)).toBeUndefined();
    expect(after.body.mrr - before.body.mrr).toBeCloseTo(monthly + yearly / 12, 1);
    expect(after.body.arr - before.body.arr).toBeCloseTo(monthly * 12 + yearly, 1);
    expect(after.body.counts.trial - before.body.counts.trial).toBe(1);
    const invoices = await prismaOf(app).saasInvoice.findMany({ where: { tenantId: { in: [m.id, y.id, tr.id] } } });
    expect(invoices).toHaveLength(2);
    await http().post(`/api/super-admin/invoices/${invoices[0].id}/pay`).set(auth(superToken)).send({ method: 'BANK_TRANSFER' }).expect(201);
  });

  it('DoD 7 — SUPER_ADMIN needs an owner-approved, unexpired support session; access is audited (BR-22)', async () => {
    const t = await onboard('PRO', 'MONTHLY');
    const prisma = prismaOf(app);
    const denied = await http().get(`/api/super-admin/tenants/${t.id}/support/dashboard`).set(auth(superToken));
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('SUPPORT_SESSION_REQUIRED');

    const session = await http()
      .post(`/api/super-admin/tenants/${t.id}/support-sessions`)
      .set(auth(superToken))
      .send({ reason: 'Kiểm tra số liệu doanh thu theo yêu cầu chủ quán', durationMinutes: 30 })
      .expect(201);
    expect(session.body.status).toBe('PENDING');
    expect((await http().get(`/api/super-admin/tenants/${t.id}/support/dashboard`).set(auth(superToken))).status).toBe(403);

    await http().post(`/api/support-sessions/${session.body.id}/approve`).set(auth(t.token)).expect(201);
    const ok = await http().get(`/api/super-admin/tenants/${t.id}/support/dashboard`).set(auth(superToken)).expect(200);
    expect(ok.body).toHaveProperty('today');
    const access = await prisma.auditLog.findMany({ where: { tenantId: t.id, action: 'SUPPORT_DATA_ACCESS' } });
    expect(access).toHaveLength(1);
    expect(access[0].entityId).toBe(session.body.id);
    expect(await prisma.auditLog.count({ where: { tenantId: t.id, action: 'SUPPORT_DATA_ACCESS_DENIED' } })).toBe(2);

    await http().post(`/api/support-sessions/${session.body.id}/revoke`).set(auth(t.token)).expect(201);
    expect((await http().get(`/api/super-admin/tenants/${t.id}/support/dashboard`).set(auth(superToken))).status).toBe(403);

    const tenantSuper = await login(app, 'super@cafe-alpha.local');
    expect((await http().get('/api/super-admin/dashboard').set(auth(tenantSuper.accessToken))).status).toBe(403);
    expect((await http().get('/api/super-admin/tenants').set(auth(t.token))).status).toBe(403);
    expect((await http().get('/api/branches').set(auth(superToken))).status).toBe(403);
  });

  it('DoD 8 — promotions: BR-04 price order, exclusivity (BR-03), voucher limit, combo, tenant isolation', async () => {
    const t = await onboard('PRO', 'MONTHLY');
    const prisma = prismaOf(app);
    const tea = await createItem(t.token, 'Trà đào', 40000);
    const coffee = await createItem(t.token, 'Cà phê sữa', 30000, tea.categoryId);
    await http()
      .put('/api/branch-item-prices')
      .set(auth(t.token))
      .send({ branchId: t.branchId, menuItemId: tea.id, variantId: tea.variantId, price: 36000, isAvailable: true })
      .expect(200);
    await openShift(t.token, t.branchId);
    let order = await createOrder(t.token, t.branchId, [{ menuItemId: tea.id, variantId: tea.variantId, qty: 2 }]);
    expect(Number(order.lines[0].unitPrice)).toBe(36000);
    expect(order.lines[0].priceSource).toBe('BRANCH');
    expect(Number(order.subtotal)).toBe(72000);

    const window = { startAt: new Date(Date.now() - DAY).toISOString(), endAt: new Date(Date.now() + DAY).toISOString() };
    const mk = async (body: Record<string, unknown>) =>
      (await http().post('/api/promotions').set(auth(t.token)).send({ ...window, ...body }).expect(201)).body;
    const fixed = await mk({ code: 'P_FIXED', name: 'Đồng giá 25k', type: 'FIXED_PRICE', value: 25000, priority: 5, rules: [{ menuItemId: tea.id }] });
    await mk({ code: 'P_AMT', name: 'Giảm 5k', type: 'AMOUNT', value: 5000, priority: 1 });
    order = (await http().post(`/api/pos/orders/${order.id}/reprice`).set(auth(t.token)).expect(201)).body;
    expect(Number(order.promotionDiscount)).toBe(27000);
    expect(order.discounts.map((d: { name: string }) => d.name).sort()).toEqual(['Giảm 5k', 'Đồng giá 25k'].sort());
    expect(Number(order.lines[0].discountAmount)).toBe(27000);

    const excl = await mk({ code: 'P_EXCL', name: 'Giảm 10% loại trừ', type: 'PERCENT', value: 10, priority: 10, exclusive: true });
    order = (await http().post(`/api/pos/orders/${order.id}/reprice`).set(auth(t.token)).expect(201)).body;
    expect(order.discounts).toHaveLength(1);
    expect(order.discounts[0].promotionId).toBe(excl.id);
    expect(Number(order.promotionDiscount)).toBe(7200);
    const manual = await http()
      .post(`/api/pos/orders/${order.id}/discount`)
      .set(auth(t.token))
      .send({ amount: 1000, reason: 'Khách quen' });
    expect(manual.status).toBe(400);
    expect(manual.body.message).toContain('BR-03');

    await http().patch(`/api/promotions/${excl.id}`).set(auth(t.token)).send({ isActive: false }).expect(200);
    const vcPromo = await mk({ code: 'P_VC', name: 'Voucher 10k', type: 'AMOUNT', value: 10000, requiresVoucher: true });
    const issued = await http()
      .post('/api/vouchers/issue')
      .set(auth(t.token))
      .send({ promotionId: vcPromo.id, quantity: 1, code: `VC${suffix}`, maxUses: 1 })
      .expect(201);
    const code = issued.body[0].code;
    order = (await http().post(`/api/pos/orders/${order.id}/voucher`).set(auth(t.token)).send({ code }).expect(201)).body;
    expect(Number(order.promotionDiscount)).toBe(37000);
    const paid = await pay(t.token, order);
    expect(paid.status).toBe('PAID');
    expect(Number(paid.grandTotal)).toBe(38000);
    expect((await prisma.voucher.findFirstOrThrow({ where: { tenantId: t.id, code } })).usedCount).toBe(1);
    expect(await prisma.orderDiscount.count({ where: { orderId: order.id } })).toBe(3);

    const second = await createOrder(t.token, t.branchId, [{ menuItemId: tea.id, variantId: tea.variantId, qty: 1 }]);
    const reuse = await http().post(`/api/pos/orders/${second.id}/voucher`).set(auth(t.token)).send({ code });
    expect(reuse.status).toBe(400);
    expect(reuse.body.message).toContain('hết lượt');

    const combo = await http()
      .post('/api/combos')
      .set(auth(t.token))
      .send({ code: 'CB1', name: 'Combo đôi', price: 60000, items: [{ menuItemId: tea.id }, { menuItemId: coffee.id }] })
      .expect(201);
    const withCombo = (
      await http().post(`/api/pos/orders/${second.id}/combos`).set(auth(t.token)).send({ comboId: combo.body.id }).expect(201)
    ).body;
    const comboLines = withCombo.lines.filter((l: { comboId: string | null }) => l.comboId === combo.body.id);
    expect(comboLines).toHaveLength(2);
    expect(comboLines.reduce((s: number, l: { lineTotal: string }) => s + Number(l.lineTotal), 0)).toBe(60000);
    expect(comboLines.every((l: { priceSource: string; discountAmount: string }) => l.priceSource === 'COMBO' && Number(l.discountAmount) === 0)).toBe(true);

    // Isolation between CAFE_ALPHA and TEA_BETA (and the fresh tenant).
    const alpha = await login(app, 'owner@cafe-alpha.local');
    const beta = await login(app, 'owner@tea-beta.local');
    const alphaPromo = (
      await http()
        .post('/api/promotions')
        .set(auth(alpha.accessToken))
        .send({ ...window, code: `ISO_${suffix}`, name: 'Isolation', type: 'AMOUNT', value: 1000, isActive: false })
        .expect(201)
    ).body;
    const betaList = await http().get('/api/promotions').set(auth(beta.accessToken)).expect(200);
    expect(betaList.body.map((p: { id: string }) => p.id)).not.toContain(alphaPromo.id);
    expect((await http().get(`/api/promotions/${alphaPromo.id}`).set(auth(beta.accessToken))).status).toBe(404);
    expect((await http().patch(`/api/promotions/${alphaPromo.id}`).set(auth(beta.accessToken)).send({ isActive: true })).status).toBe(404);
    expect((await http().delete(`/api/promotions/${alphaPromo.id}`).set(auth(beta.accessToken))).status).toBe(404);
    expect((await http().get(`/api/promotions/${fixed.id}`).set(auth(alpha.accessToken))).status).toBe(404);
    expect((await http().get(`/api/vouchers/check?code=${code}`).set(auth(alpha.accessToken))).status).toBe(404);
    const betaKpi = await http().get('/api/business/kpi-targets').set(auth(beta.accessToken)).expect(200);
    const alphaTenant = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    expect(betaKpi.body.every((k: { tenantId: string }) => k.tenantId !== alphaTenant.id)).toBe(true);
    expect((await http().get(`/api/business/kpi?branchId=${t.branchId}`).set(auth(beta.accessToken))).status).toBe(404);
    await http().delete(`/api/promotions/${alphaPromo.id}`).set(auth(alpha.accessToken)).expect(200);
  });

  it('menu CSV import is all-or-nothing and export round-trips (FN-0208)', async () => {
    const t = await onboard('STARTER', 'MONTHLY');
    const bad = 'category,sku,name,size,price,isDefault\nTrà,TR-1,Trà chanh,M,25000,1\nTrà,TR-2,Trà tắc,M,abc,1\n';
    const preview = await http().post('/api/menu-io/import/preview').set(auth(t.token)).send({ csv: bad }).expect(201);
    expect(preview.body.canCommit).toBe(false);
    expect(preview.body.errors[0]).toMatchObject({ row: 3, field: 'price' });
    const rejected = await http().post('/api/menu-io/import/commit').set(auth(t.token)).send({ csv: bad });
    expect(rejected.status).toBe(400);
    expect(await prismaOf(app).menuItem.count({ where: { tenantId: t.id } })).toBe(0);

    const good = 'category,sku,name,size,price,isDefault\nTrà,TR-1,Trà chanh,M,25000,1\nTrà,TR-1,Trà chanh,L,30000,0\nTrà,TR-2,Trà tắc,M,20000,1\n';
    const done = await http().post('/api/menu-io/import/commit').set(auth(t.token)).send({ csv: good }).expect(201);
    expect(done.body).toMatchObject({ created: 2, updated: 0, rows: 3 });
    const exported = await http().get('/api/menu-io/export?format=csv').set(auth(t.token)).expect(200);
    expect(exported.text).toContain('TR-1');
    expect(exported.text.split('\n').filter((l) => l.includes('TR-')).length).toBe(3);
  });
});
