import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { createApp, login, prismaOf } from './helpers';
import { maskPii } from '../src/modules/ai-agent/pii-mask';

describe('Step 8 review fixes (H1–H3, M1–M2)', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    process.env.FNB_AI_MODE = 'mock';
    app = await createApp();
  }, 120_000);

  afterAll(async () => {
    await app.close();
  });

  it('H1 — CASHIER 403 on briefs/anomalies/drafts/conversations', async () => {
    const cashier = await login(app, 'thungan@cafe-alpha.local');
    expect((await http().get('/api/ai-agent/briefs').set(auth(cashier.accessToken))).status).toBe(403);
    expect((await http().get('/api/ai-agent/anomalies').set(auth(cashier.accessToken))).status).toBe(403);
    expect((await http().get('/api/ai-agent/drafts').set(auth(cashier.accessToken))).status).toBe(403);
    expect((await http().get('/api/ai-agent/conversations').set(auth(cashier.accessToken))).status).toBe(403);
  });

  it('H1 — BRANCH_MANAGER cannot approve draft of another branch', async () => {
    const prisma = prismaOf(app);
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    const q3 = await prisma.branch.findFirstOrThrow({ where: { tenantId: tenant.id, code: 'Q3' } });
    const managerQ1 = await login(app, 'qlcn@cafe-alpha.local');
    const draft = await prisma.aiActionDraft.create({
      data: {
        tenantId: tenant.id,
        branchId: q3.id,
        draftType: 'PRICE',
        payloadJson: { sku: 'X' },
        reason: 'test branch scope',
        expiresAt: new Date(Date.now() + 7 * 86_400_000),
      },
    });
    const res = await http().post(`/api/ai-agent/drafts/${draft.id}/approve`).set(auth(managerQ1.accessToken));
    expect(res.status).toBe(403);
  });

  it('H2 — WAREHOUSE revenue question blocked at tool layer', async () => {
    const wh = await login(app, 'kho@cafe-alpha.local');
    const res = await http()
      .post('/api/ai-agent/chat')
      .set(auth(wh.accessToken))
      .send({ message: 'Doanh thu tháng này' })
      .expect(201);
    const tools = res.body.tools as { tool: string; summary: string }[];
    const rev = tools.find((t) => t.tool === 'revenue');
    expect(rev?.summary).toMatch(/không có quyền|chưa có dữ liệu/i);
  });

  it('H3 — concurrent approve/reject only one wins + single audit', async () => {
    const owner = await login(app, 'owner@cafe-alpha.local');
    const prisma = prismaOf(app);
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    const branch = await prisma.branch.findFirstOrThrow({ where: { tenantId: tenant.id, code: 'Q1' } });
    const draft = await prisma.aiActionDraft.create({
      data: {
        tenantId: tenant.id,
        branchId: branch.id,
        draftType: 'PRICE',
        payloadJson: {},
        reason: 'race test',
        expiresAt: new Date(Date.now() + 7 * 86_400_000),
      },
    });
    const [a, b] = await Promise.all([
      http().post(`/api/ai-agent/drafts/${draft.id}/approve`).set(auth(owner.accessToken)).send({ note: 'a' }),
      http().post(`/api/ai-agent/drafts/${draft.id}/reject`).set(auth(owner.accessToken)).send({ note: 'b' }),
    ]);
    const ok = [a.status, b.status].filter((s) => s === 201).length;
    const fail = [a.status, b.status].filter((s) => s === 403).length;
    expect(ok).toBe(1);
    expect(fail).toBe(1);
    const audits = await prisma.auditLog.count({
      where: { tenantId: tenant.id, entityId: draft.id, action: { in: ['AI_DRAFT_APPROVE', 'AI_DRAFT_REJECT'] } },
    });
    expect(audits).toBe(1);
  });

  it('M2 — maskPii does not mask VNĐ amounts but masks phones/CCCD', () => {
    const masked = maskPii('Doanh thu 15.000.000 ₫, gọi 0912345678, CCCD 001234567890');
    expect(masked).toContain('15.000.000');
    expect(masked).toContain('[SĐT]');
    expect(masked).toContain('[CCCD]');
  });

  it('M1 — budget counters rollover after VN day change simulation', async () => {
    const prisma = prismaOf(app);
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    const yesterday = new Date(Date.now() - 86_400_000);
    await prisma.aiTenantBudget.upsert({
      where: { tenantId: tenant.id },
      create: { tenantId: tenant.id, dailyCapUsd: 5, monthlyCapUsd: 50, usedTodayUsd: 2, usedMonthUsd: 3 },
      update: { usedTodayUsd: 2, usedMonthUsd: 3, updatedAt: yesterday },
    });
    const owner = await login(app, 'owner@cafe-alpha.local');
    const snap = await http().get('/api/ai-agent/budget').set(auth(owner.accessToken)).expect(200);
    expect(Number(snap.body.usedTodayUsd)).toBe(0);
  });

  it('deadlock — parallel pay + addLine on same order', async () => {
    const cashier = await login(app, 'thungan@cafe-alpha.local');
    const prisma = prismaOf(app);
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    const branchId = (await prisma.branch.findFirstOrThrow({ where: { tenantId: tenant.id, code: 'Q1' } })).id;
    const item = await prisma.menuItem.findFirstOrThrow({ where: { tenantId: tenant.id, sku: 'CF-DEN' }, include: { variants: true } });
    const variantM = item.variants.find((v) => v.name === 'M')!;
    const sugarId = (await prisma.option.findFirstOrThrow({ where: { tenantId: tenant.id, name: '50%', optionGroup: { name: 'Mức đường' } } })).id;
    const iceId = (await prisma.option.findFirstOrThrow({ where: { tenantId: tenant.id, name: 'Đá vừa', optionGroup: { name: 'Mức đá' } } })).id;
    const toppingId = (await prisma.option.findFirstOrThrow({ where: { tenantId: tenant.id, name: 'Trân châu đen', optionGroup: { name: 'Topping' } } })).id;
    const cur = await http().get(`/api/pos/shifts/current?branchId=${branchId}`).set(auth(cashier.accessToken));
    if (!cur.body?.id) {
      await http().post('/api/pos/shifts/open').set(auth(cashier.accessToken)).send({ branchId, openingCash: 0 }).expect(201);
    }
    const linePayload = { menuItemId: item.id, variantId: variantM.id, optionIds: [sugarId, iceId, toppingId], qty: 1 };
    const order = await http()
      .post('/api/pos/orders')
      .set(auth(cashier.accessToken))
      .send({
        branchId,
        orderType: 'TAKEAWAY',
        clientOrderId: randomUUID(),
        idempotencyKey: randomUUID(),
        lines: [linePayload],
      })
      .expect(201);
    const line = linePayload;
    const refreshed = await http().get(`/api/pos/orders/${order.body.id}`).set(auth(cashier.accessToken));
    const total = Number(refreshed.body.grandTotal);
    const results = await Promise.allSettled([
      http()
        .post(`/api/pos/orders/${order.body.id}/pay`)
        .set(auth(cashier.accessToken))
        .send({ idempotencyKey: randomUUID(), payments: [{ method: 'CASH', amount: total, tendered: total }] }),
      http()
        .post(`/api/pos/orders/${order.body.id}/lines`)
        .set(auth(cashier.accessToken))
        .send(line),
    ]);
    const codes = results.map((r) => (r.status === 'fulfilled' ? r.value.status : 500));
    expect(codes.every((c) => c !== 500)).toBe(true);
  });
});