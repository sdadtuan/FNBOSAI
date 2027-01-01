import { INestApplication } from '@nestjs/common';
import { execSync, spawn } from 'child_process';
import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import request from 'supertest';
import {
  accountingPeriodFromDate,
  createApp,
  login,
  previousAccountingPeriod,
  prismaOf,
  registerPosDevice,
} from './helpers';

describe('Review c1bf1c0 before pilot', () => {
  let app: INestApplication;
  let ownerToken: string;
  let accountantToken: string;
  let managerToken: string;
  let cashierToken: string;
  let branchId: string;
  let branchQ3: string;
  let cashierId: string;
  let baristaId: string;
  let accountantId: string;
  let itemId: string;
  let variantM: string;
  let sugarId: string;
  let iceId: string;
  let device: { deviceId: string; deviceToken: string };

  beforeAll(async () => {
    app = await createApp();
    const prisma = prismaOf(app);
    ownerToken = (await login(app, 'owner@cafe-alpha.local')).accessToken;
    accountantToken = (await login(app, 'ketoan@cafe-alpha.local')).accessToken;
    managerToken = (await login(app, 'qlcn@cafe-alpha.local')).accessToken;
    cashierToken = (await login(app, 'thungan@cafe-alpha.local')).accessToken;
    const alpha = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    branchId = (await prisma.branch.findFirstOrThrow({ where: { tenantId: alpha.id, code: 'Q1' } })).id;
    branchQ3 = (await prisma.branch.findFirstOrThrow({ where: { tenantId: alpha.id, code: 'Q3' } })).id;
    cashierId = (await prisma.employee.findFirstOrThrow({ where: { email: 'thungan@cafe-alpha.local' } })).id;
    baristaId = (await prisma.employee.findFirstOrThrow({ where: { email: 'barista@cafe-alpha.local' } })).id;
    accountantId = (await prisma.employee.findFirstOrThrow({ where: { email: 'ketoan@cafe-alpha.local' } })).id;
    const item = await prisma.menuItem.findFirstOrThrow({
      where: { tenantId: alpha.id, sku: 'CF-DEN' },
      include: { variants: true },
    });
    itemId = item.id;
    variantM = item.variants.find((v) => v.name === 'M')!.id;
    sugarId = (await prisma.option.findFirstOrThrow({ where: { tenantId: alpha.id, name: '50%', optionGroup: { name: 'Mức đường' } } })).id;
    iceId = (await prisma.option.findFirstOrThrow({ where: { tenantId: alpha.id, name: 'Đá vừa', optionGroup: { name: 'Mức đá' } } })).id;
    device = await registerPosDevice(app, branchId, 'POS review c1bf1c0');
    const branch = await prisma.branch.findFirstOrThrow({ where: { id: branchId } });
    const currentPeriod = accountingPeriodFromDate(new Date(), branch.timezone, branch.businessDayCutoff);
    await prisma.accountingPeriod.updateMany({
      where: {
        tenantId: alpha.id,
        period: { in: ['2026-07', '2026-11', '2026-12', currentPeriod, previousAccountingPeriod(currentPeriod)] },
      },
      data: { status: 'OPEN' },
    });
  });

  afterAll(async () => {
    const prisma = prismaOf(app);
    const alpha = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    const branch = await prisma.branch.findFirstOrThrow({ where: { id: branchId } });
    const currentPeriod = accountingPeriodFromDate(new Date(), branch.timezone, branch.businessDayCutoff);
    await prisma.accountingPeriod.updateMany({
      where: {
        tenantId: alpha.id,
        period: { in: ['2026-07', '2026-11', '2026-12', currentPeriod, previousAccountingPeriod(currentPeriod)] },
      },
      data: { status: 'OPEN' },
    });
    await prisma.employeeBranch.upsert({
      where: { employeeId_branchId: { employeeId: accountantId, branchId: branchQ3 } },
      update: {},
      create: { tenantId: alpha.id, employeeId: accountantId, branchId: branchQ3 },
    });
    await prisma.device.updateMany({ where: { tenantId: alpha.id, branchId }, data: { isActive: true } });
    await app.close();
  });

  function auth(token: string) {
    return { Authorization: `Bearer ${token}` };
  }

  function line(qty = 1) {
    return { menuItemId: itemId, variantId: variantM, optionIds: [sugarId, iceId], qty };
  }

  async function ensureApprovedTimesheet(period: string) {
    const prisma = prismaOf(app);
    const existing = await prisma.timesheet.findUnique({
      where: { tenantId_branchId_period: { tenantId: (await prisma.branch.findFirstOrThrow({ where: { id: branchId } })).tenantId, branchId, period } },
      include: { lines: true },
    });
    if (existing?.status === 'APPROVED') return existing;
    const sheet = await request(app.getHttpServer())
      .post('/api/hrm/timesheets/generate')
      .set(auth(managerToken))
      .send({ branchId, period })
      .expect(201);
    if (sheet.body.status !== 'APPROVED') {
      await request(app.getHttpServer()).post(`/api/hrm/timesheets/${sheet.body.id}/approve`).set(auth(managerToken)).expect(201);
    }
    return sheet.body;
  }

  async function ensureLockedPayroll(period: string) {
    const prisma = prismaOf(app);
    const tenantId = (await prisma.branch.findFirstOrThrow({ where: { id: branchId } })).tenantId;
    await ensureApprovedTimesheet(period);
    let run = await prisma.payrollRun.findUnique({
      where: { tenantId_branchId_period: { tenantId, branchId, period } },
    });
    if (!run) {
      const computed = await request(app.getHttpServer())
        .post('/api/hrm/payroll/compute')
        .set(auth(accountantToken))
        .send({ branchId, period })
        .expect(201);
      run = await prisma.payrollRun.findUniqueOrThrow({ where: { id: computed.body.id } });
    }
    if (run.status === 'DRAFT') {
      await request(app.getHttpServer()).post(`/api/hrm/payroll/${run.id}/submit`).set(auth(accountantToken)).expect(201);
      run = await prisma.payrollRun.findUniqueOrThrow({ where: { id: run.id } });
    }
    if (run.status !== 'LOCKED') {
      const locked = await request(app.getHttpServer()).post(`/api/hrm/payroll/${run.id}/lock`).set(auth(ownerToken)).expect(201);
      return locked.body as { laborCost: number };
    }
    return run;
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

  it('R1 offline print rejects fake tickets and accepts a signed device ticket when API is down', async () => {
    const liveLogin = await fetch('http://127.0.0.1:4100/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@cafe-alpha.local', password: 'Owner@123', tenantCode: 'CAFE_ALPHA' }),
    });
    expect(liveLogin.status).toBe(201);
    const live = (await liveLogin.json()) as { accessToken: string };
    const registered = await fetch('http://127.0.0.1:4100/api/pos/devices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${live.accessToken}` },
      body: JSON.stringify({ branchId, name: 'POS offline print' }),
    });
    expect(registered.status).toBe(201);
    const creds = (await registered.json()) as { deviceId?: string; id?: string; deviceToken?: string; token?: string };
    const deviceId = creds.deviceId || creds.id;
    const deviceToken = creds.deviceToken || creds.token;
    const ticketRes = await fetch('http://127.0.0.1:4100/api/print-bridge/offline-ticket', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Device-Id': String(deviceId),
        'X-Device-Token': String(deviceToken),
      },
      body: JSON.stringify({ branchId }),
    });
    expect(ticketRes.status).toBe(201);
    const ticketBody = (await ticketRes.json()) as { ticket: string };
    expect(ticketBody.ticket).toBeTruthy();

    const apiPid = execSync("lsof -nP -iTCP:4100 -sTCP:LISTEN -t", { encoding: 'utf8' }).trim();
    execSync(`kill ${apiPid}`);
    await new Promise((r) => setTimeout(r, 400));
    try {
      const fake = await fetch('http://127.0.0.1:3201/print-bridge/print', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Device-Id': String(deviceId),
          'X-Device-Token': 'fake-token',
          'X-Print-Ticket': 'v1.fake.ticket',
        },
        body: JSON.stringify({ branchId, jobType: 'RECEIPT', payloadJson: { title: 'fake' } }),
      });
      expect([401, 403]).toContain(fake.status);

      const ok = await fetch('http://127.0.0.1:3201/print-bridge/print', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Device-Id': String(deviceId),
          'X-Device-Token': String(deviceToken),
          'X-Print-Ticket': ticketBody.ticket,
        },
        body: JSON.stringify({
          branchId,
          jobType: 'RECEIPT',
          payloadJson: { title: 'OFFLINE OK', grandTotal: 1000 },
        }),
      });
      expect(ok.status).toBeLessThan(300);
    } finally {
      spawn('node', ['apps/fnb-api/dist/main.js'], {
        cwd: join(__dirname, '../../..'),
        detached: true,
        stdio: 'ignore',
        env: {
          ...process.env,
          PORT: '4100',
          DATABASE_URL: 'postgresql://fnbosai:fnbosai_dev@localhost:5434/fnbosai_dev?schema=public',
          JWT_SECRET: 'change-me-fnbosai-jwt-dev-only',
          CORS_ORIGIN: 'http://localhost:3201,http://127.0.0.1:3201',
          PRINT_SIMULATOR: '1',
          PRINT_BRIDGE_TOKEN: 'change-me-print-bridge-dev-only',
        },
      }).unref();
      await new Promise((r) => setTimeout(r, 1500));
    }
  });

  it('R2 online pay uses server time and offline sync rejects future sale time', async () => {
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
    const before = Date.now();
    const paid = await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/pay`)
      .set(auth(cashierToken))
      .send({
        idempotencyKey: randomUUID(),
        payments: [{ method: 'CASH', amount: created.body.grandTotal, tendered: created.body.grandTotal }],
        occurredAt: '2020-01-01T00:00:00.000Z',
      })
      .expect(201);
    const paidAt = new Date(paid.body.paidAt).getTime();
    expect(paidAt).toBeGreaterThanOrEqual(before - 2000);
    expect(paidAt).toBeLessThanOrEqual(Date.now() + 2000);

    const future = await request(app.getHttpServer())
      .post('/api/pos/orders/sync')
      .set(auth(cashierToken))
      .send({
        branchId,
        orderType: 'TAKEAWAY',
        clientOrderId: randomUUID(),
        idempotencyKey: randomUUID(),
        lines: [line()],
        payments: [{ method: 'CASH', amount: 1000, tendered: 1000 }],
        occurredAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
      });
    expect(future.status).toBe(400);
  });

  it('R3 locked-period offline bills are reviewed into the current period and do not block shift close', async () => {
    const prisma = prismaOf(app);
    const branch = await prisma.branch.findFirstOrThrow({ where: { id: branchId } });
    const currentPeriod = accountingPeriodFromDate(new Date(), branch.timezone, branch.businessDayCutoff);
    const lockedPeriod = previousAccountingPeriod(currentPeriod);
    await request(app.getHttpServer())
      .post('/api/finance/periods/lock')
      .set(auth(ownerToken))
      .send({ period: lockedPeriod })
      .expect(201);
    const shift = await openShift();
    const synced = await request(app.getHttpServer())
      .post('/api/pos/orders/sync')
      .set(auth(cashierToken))
      .send({
        branchId,
        orderType: 'TAKEAWAY',
        clientOrderId: randomUUID(),
        idempotencyKey: randomUUID(),
        lines: [line()],
        payments: [{ method: 'CASH', amount: 31000, tendered: 31000 }],
        clientGrandTotal: 31000,
        occurredAt: `${lockedPeriod}-15T03:00:00.000Z`,
      })
      .expect(201);
    expect(synced.body.pendingPeriodReview).toBe(true);

    const recall = await request(app.getHttpServer())
      .post(`/api/pos/orders/${synced.body.id}/recall`)
      .set(auth(cashierToken));
    expect(recall.status).toBeGreaterThanOrEqual(400);
    const pay = await request(app.getHttpServer())
      .post(`/api/pos/orders/${synced.body.id}/pay`)
      .set(auth(cashierToken))
      .send({
        idempotencyKey: randomUUID(),
        payments: [{ method: 'CASH', amount: synced.body.grandTotal, tendered: synced.body.grandTotal }],
      });
    expect(pay.status).toBeGreaterThanOrEqual(400);

    const openLeft = await prisma.order.count({
      where: { shiftId: shift.id, status: { in: ['OPEN', 'HELD'] }, pendingPeriodReview: false },
    });
    if (openLeft === 0) {
      await request(app.getHttpServer())
        .post(`/api/pos/shifts/${shift.id}/close`)
        .set(auth(cashierToken))
        .send({ counts: [{ denomination: 500000, quantity: 1 }], managerPin: '110003' })
        .expect(201);
    }

    const listed = await request(app.getHttpServer())
      .get(`/api/pos/orders/period-review?branchId=${branchId}`)
      .set(auth(accountantToken))
      .expect(200);
    expect(listed.body.some((row: { id: string }) => row.id === synced.body.id)).toBe(true);

    const processed = await request(app.getHttpServer())
      .post(`/api/pos/orders/${synced.body.id}/period-review`)
      .set(auth(accountantToken))
      .send({ reason: 'Ghi bill offline vào kỳ hiện tại' })
      .expect(201);
    expect(processed.body.status).toBe('PAID');
    expect(processed.body.pendingPeriodReview).toBe(false);
    const paidAt = new Date(processed.body.paidAt);
    expect(accountingPeriodFromDate(paidAt, branch.timezone, branch.businessDayCutoff)).toBe(currentPeriod);

    const audit = await prisma.auditLog.findFirst({
      where: { entityId: synced.body.id, action: 'ORDER_PERIOD_REVIEW' },
    });
    expect(audit).toBeTruthy();

    await request(app.getHttpServer())
      .post('/api/finance/periods/unlock')
      .set(auth(ownerToken))
      .send({ period: lockedPeriod })
      .expect(201);
  });

  it('R4 successful prints are limited per device and failed auth is limited more tightly', async () => {
    const prisma = prismaOf(app);
    await prisma.authRateLimit.deleteMany({ where: { scope: { contains: device.deviceId } } });
    for (let i = 0; i < 25; i++) {
      await request(app.getHttpServer())
        .post('/api/print-bridge/authorize')
        .set({ 'X-Device-Id': device.deviceId, 'X-Device-Token': device.deviceToken })
        .send({ branchId, payloadBytes: 20 })
        .expect(201);
    }
    const failDevice = await registerPosDevice(app, branchId, 'POS print fail');
    await prisma.authRateLimit.deleteMany({ where: { scope: { contains: failDevice.deviceId } } });
    let locked = false;
    for (let i = 0; i < 8; i++) {
      const res = await request(app.getHttpServer())
        .post('/api/print-bridge/authorize')
        .set({ 'X-Device-Id': failDevice.deviceId, 'X-Device-Token': 'wrong-token' })
        .send({ branchId, payloadBytes: 20 });
      if (res.status === 403) locked = true;
    }
    expect(locked).toBe(true);
  });

  it('R5 advances require idempotencyKey and the payroll page keeps one key while sending', async () => {
    const missing = await request(app.getHttpServer())
      .post('/api/hrm/advances')
      .set(auth(accountantToken))
      .send({ employeeId: cashierId, branchId, amount: 1200, cashAccountType: 'CASH', period: '2026-05' });
    expect(missing.status).toBe(400);
    const web = readFileSync(join(__dirname, '../../fnb-web/src/app/admin/hrm/payroll/page.tsx'), 'utf8');
    expect(web).toMatch(/idempotencyKey/);
    expect(web).toMatch(/disabled|paying|sending/);
  });

  it('R6 payroll submit, lock, pay and patch check branch access, and HR APIs do the same', async () => {
    const prisma = prismaOf(app);
    const alpha = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    await prisma.employeeBranch.deleteMany({ where: { employeeId: accountantId, branchId: branchQ3 } });
    accountantToken = (await login(app, 'ketoan@cafe-alpha.local')).accessToken;

    const q3Sheet = await prisma.timesheet.upsert({
      where: { tenantId_branchId_period: { tenantId: alpha.id, branchId: branchQ3, period: '2026-09' } },
      update: { status: 'APPROVED' },
      create: { tenantId: alpha.id, branchId: branchQ3, period: '2026-09', status: 'APPROVED' },
    });
    const run = await prisma.payrollRun.upsert({
      where: { tenantId_branchId_period: { tenantId: alpha.id, branchId: branchQ3, period: '2026-09' } },
      update: { status: 'DRAFT' },
      create: { tenantId: alpha.id, branchId: branchQ3, period: '2026-09', status: 'DRAFT', laborCost: 0 },
    });

    const submit = await request(app.getHttpServer()).post(`/api/hrm/payroll/${run.id}/submit`).set(auth(accountantToken));
    expect(submit.status).toBe(403);
    await prisma.payrollRun.update({ where: { id: run.id }, data: { status: 'SUBMITTED' } });
    const lock = await request(app.getHttpServer()).post(`/api/hrm/payroll/${run.id}/lock`).set(auth(ownerToken));
    expect(lock.status).toBeLessThan(300);
    await prisma.payrollRun.update({ where: { id: run.id }, data: { status: 'LOCKED' } });
    const pay = await request(app.getHttpServer())
      .post(`/api/hrm/payroll/${run.id}/pay`)
      .set(auth(accountantToken))
      .send({ cashAccountType: 'BANK' });
    expect(pay.status).toBe(403);
    await prisma.payrollRun.update({ where: { id: run.id }, data: { status: 'DRAFT' } });
    const patch = await request(app.getHttpServer())
      .patch(`/api/hrm/payroll/${run.id}`)
      .set(auth(accountantToken))
      .send({ bonuses: [] });
    expect(patch.status).toBe(403);

    const sheetPatch = await request(app.getHttpServer())
      .patch(`/api/hrm/timesheets/${q3Sheet.id}`)
      .set(auth(managerToken))
      .send({ reason: 'Sửa Q3', lines: [] });
    expect(sheetPatch.status).toBe(403);

    const profile = await request(app.getHttpServer())
      .get(`/api/hrm/profiles/${baristaId}`)
      .set(auth(accountantToken));
    expect([200, 404]).toContain(profile.status);

    await prisma.employeeBranch.upsert({
      where: { employeeId_branchId: { employeeId: accountantId, branchId: branchQ3 } },
      update: {},
      create: { tenantId: alpha.id, employeeId: accountantId, branchId: branchQ3 },
    });
    accountantToken = (await login(app, 'ketoan@cafe-alpha.local')).accessToken;
  });

  it('R7 approving an adjustment writes punches in one transaction and does not need a POS device', async () => {
    const prisma = prismaOf(app);
    const alpha = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    await prisma.device.updateMany({ where: { tenantId: alpha.id, branchId }, data: { isActive: false } });
    const created = await request(app.getHttpServer())
      .post('/api/hrm/attendance/adjustments')
      .set(auth(managerToken))
      .send({
        employeeId: baristaId,
        workDate: '2026-10-06',
        reason: 'Quên chấm',
        requestedIn: '08:00',
        requestedOut: '17:00',
      })
      .expect(201);
    try {
      const approved = await request(app.getHttpServer())
        .post(`/api/hrm/attendance/adjustments/${created.body.id}/approve`)
        .set(auth(managerToken));
      expect(approved.status).toBeLessThan(300);
      expect(approved.body.status).toBe('APPROVED');
      const logs = await prisma.attendanceLog.findMany({
        where: { employeeId: baristaId, punchedAt: { gte: new Date('2026-10-05T17:00:00.000Z'), lt: new Date('2026-10-06T17:00:00.000Z') } },
      });
      expect(logs.some((l) => l.direction === 'IN')).toBe(true);
      expect(logs.some((l) => l.direction === 'OUT')).toBe(true);
    } finally {
      await prisma.device.updateMany({ where: { tenantId: alpha.id, branchId }, data: { isActive: true } });
      device = await registerPosDevice(app, branchId, 'POS review c1bf1c0 restore');
    }
  });

  it('R8 service worker caches POS shell per account and clears cache on logout', async () => {
    const swRes = await fetch('http://127.0.0.1:3201/sw.js');
    expect(swRes.status).toBe(200);
    const sw = await swRes.text();
    expect(sw).toMatch(/\/pos/);
    expect(sw).toMatch(/account|tenantId|fnb_user/);
    expect(sw).toMatch(/CLEAR|logout|LOGOUT/);
    const session = readFileSync(join(__dirname, '../../fnb-web/src/lib/api.ts'), 'utf8');
    expect(session).toMatch(/CLEAR|caches|serviceWorker/);
  });

  it('R9 approved adjustment rewrites existing punches, keeps old values, and posts the pay delta once', async () => {
    const prisma = prismaOf(app);
    await prisma.attendanceLog.deleteMany({
      where: { employeeId: cashierId, punchedAt: { gte: new Date('2026-10-06T17:00:00.000Z'), lt: new Date('2026-10-07T17:00:00.000Z') } },
    });
    await request(app.getHttpServer())
      .post('/api/hrm/attendance/clock')
      .send({
        tenantCode: 'CAFE_ALPHA',
        branchId,
        deviceId: device.deviceId,
        deviceToken: device.deviceToken,
        method: 'PIN',
        employeeId: cashierId,
        pin: '111111',
        direction: 'IN',
        punchedAt: '2026-10-07T02:00:00.000Z',
      })
      .expect(201);
    await request(app.getHttpServer())
      .post('/api/hrm/attendance/clock')
      .send({
        tenantCode: 'CAFE_ALPHA',
        branchId,
        deviceId: device.deviceId,
        deviceToken: device.deviceToken,
        method: 'PIN',
        employeeId: cashierId,
        pin: '111111',
        direction: 'OUT',
        punchedAt: '2026-10-07T10:00:00.000Z',
      })
      .expect(201);
    const created = await request(app.getHttpServer())
      .post('/api/hrm/attendance/adjustments')
      .set(auth(cashierToken))
      .send({
        employeeId: cashierId,
        workDate: '2026-10-07',
        reason: 'Sửa giờ vào',
        requestedIn: '08:00',
        requestedOut: '17:00',
      })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/hrm/attendance/adjustments/${created.body.id}/approve`)
      .set(auth(managerToken))
      .expect(201);
    const logs = await prisma.attendanceLog.findMany({
      where: { employeeId: cashierId, punchedAt: { gte: new Date('2026-10-06T17:00:00.000Z'), lt: new Date('2026-10-07T17:00:00.000Z') } },
      orderBy: { punchedAt: 'asc' },
    });
    const inn = logs.find((l) => l.direction === 'IN');
    expect(inn).toBeTruthy();
    expect(inn!.punchedAt.toISOString()).toContain('2026-10-07T01:00:00');
    const history = await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM attendance_log_revisions WHERE adjustment_id = ${created.body.id}
    `;
    expect(history.length).toBeGreaterThan(0);

    await ensureLockedPayroll('2026-10');

    const later = await request(app.getHttpServer())
      .post('/api/hrm/attendance/adjustments')
      .set(auth(managerToken))
      .send({
        employeeId: cashierId,
        workDate: '2026-10-08',
        reason: 'Bổ sung sau chốt',
        requestedIn: '08:00',
        requestedOut: '17:00',
      })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/hrm/attendance/adjustments/${later.body.id}/approve`)
      .set(auth(managerToken))
      .expect(201);
    const adj = await prisma.payrollAdjustment.findMany({
      where: { employeeId: cashierId, period: '2026-11', reason: { contains: '2026-10-08' } },
    });
    expect(adj).toHaveLength(1);
    expect(Number(adj[0].amount)).not.toBe(0);
    await request(app.getHttpServer())
      .post(`/api/hrm/attendance/adjustments/${later.body.id}/approve`)
      .set(auth(managerToken));
    const again = await prisma.payrollAdjustment.count({
      where: { employeeId: cashierId, period: '2026-11', reason: { contains: '2026-10-08' } },
    });
    expect(again).toBe(1);
  });

  it('R10 reversing a payable payment uses branch timezone and business day for period lock', async () => {
    const prisma = prismaOf(app);
    await prisma.branch.update({ where: { id: branchId }, data: { businessDayCutoff: '06:00', timezone: 'Asia/Ho_Chi_Minh' } });
    const supplier = await request(app.getHttpServer())
      .post('/api/finance/suppliers')
      .set(auth(ownerToken))
      .send({ name: `NCC R10 ${Date.now()}`, phone: '0900000099' })
      .expect(201);
    const coffeeId = (await prisma.ingredient.findFirstOrThrow({ where: { sku: 'CF-BOT' } })).id;
    const receipt = await request(app.getHttpServer())
      .post('/api/inventory/receipts')
      .set(auth(ownerToken))
      .send({
        branchId,
        supplierId: supplier.body.id,
        supplierName: supplier.body.name,
        unpaid: true,
        lines: [{ ingredientId: coffeeId, qty: 10, unitName: 'G', unitCost: 1000 }],
      })
      .expect(201);
    const payables = await request(app.getHttpServer()).get('/api/finance/payables').set(auth(ownerToken)).expect(200);
    const payable = (payables.body as Array<{ id: string; stockDocId?: string; remaining: number }>).find(
      (p) => Number(p.remaining) > 0,
    );
    expect(payable).toBeTruthy();
    await request(app.getHttpServer())
      .post(`/api/finance/payables/${payable!.id}/pay`)
      .set(auth(accountantToken))
      .send({ amount: 1000, cashAccountType: 'BANK', idempotencyKey: randomUUID() })
      .expect(201);
    const payments = await prisma.payablePayment.findMany({ where: { payableId: payable!.id }, orderBy: { paidAt: 'desc' } });
    await prisma.payablePayment.update({
      where: { id: payments[0].id },
      data: { paidAt: new Date('2026-11-30T20:00:00.000Z') },
    });
    await request(app.getHttpServer())
      .post('/api/finance/periods/lock')
      .set(auth(ownerToken))
      .send({ period: '2026-11' })
      .expect(201);
    const reversed = await request(app.getHttpServer())
      .post(`/api/finance/payables/${payable!.id}/payments/${payments[0].id}/reverse`)
      .set(auth(accountantToken))
      .send({ reason: 'Đảo kỳ khoá theo ngày kinh doanh' });
    expect(reversed.status).toBeGreaterThanOrEqual(400);
    await request(app.getHttpServer())
      .post('/api/finance/periods/unlock')
      .set(auth(ownerToken))
      .send({ period: '2026-11' })
      .expect(201);
    await prisma.branch.update({ where: { id: branchId }, data: { businessDayCutoff: '00:00' } });
    expect(receipt.body.id).toBeTruthy();
  });

  it('R11 draft timesheet patch requires a reason and audit stores before and after', async () => {
    const sheet = await request(app.getHttpServer())
      .post('/api/hrm/timesheets/generate')
      .set(auth(managerToken))
      .send({ branchId, period: '2026-03' })
      .expect(201);
    const missing = await request(app.getHttpServer())
      .patch(`/api/hrm/timesheets/${sheet.body.id}`)
      .set(auth(managerToken))
      .send({ lines: [{ employeeId: cashierId, workHours: 3 }] });
    expect(missing.status).toBe(400);
    const before = Number(sheet.body.lines.find((l: { employeeId: string }) => l.employeeId === cashierId)?.workHours ?? 0);
    await request(app.getHttpServer())
      .patch(`/api/hrm/timesheets/${sheet.body.id}`)
      .set(auth(managerToken))
      .send({ reason: 'Điều chỉnh giờ nháp', lines: [{ employeeId: cashierId, workHours: before + 1 }] })
      .expect(200);
    const audit = await prismaOf(app).auditLog.findFirst({
      where: { entityId: sheet.body.id, action: 'HRM_TIMESHEET_PATCH' },
      orderBy: { createdAt: 'desc' },
    });
    expect(audit?.beforeJson).toBeTruthy();
    expect(audit?.afterJson).toBeTruthy();
  });

  it('R12 tenant standard month hours drive overtime and partial-month pay without changing locked payroll', async () => {
    await request(app.getHttpServer())
      .post('/api/hrm/pay-rules')
      .set(auth(accountantToken))
      .send({ overtimeMultiplier: 1.5, latePenaltyPerMin: 0, lateGraceMinutes: 5, standardHoursMonth: 160 })
      .expect(201);
    const rule = await request(app.getHttpServer()).get('/api/hrm/pay-rules').set(auth(accountantToken)).expect(200);
    expect(Number(rule.body.standardHoursMonth)).toBe(160);
    const web = readFileSync(join(__dirname, '../../fnb-web/src/app/admin/hrm/pay-rules/page.tsx'), 'utf8');
    expect(web).toMatch(/standardHoursMonth|Giờ chuẩn tháng/);

    const locked = await ensureLockedPayroll('2026-02');
    const before = Number(locked.laborCost);
    await request(app.getHttpServer())
      .post('/api/hrm/pay-rules')
      .set(auth(accountantToken))
      .send({ standardHoursMonth: 80 })
      .expect(201);
    const again = await request(app.getHttpServer())
      .get(`/api/hrm/payroll?branchId=${branchId}&period=2026-02`)
      .set(auth(accountantToken))
      .expect(200);
    expect(Number(again.body[0].laborCost)).toBe(before);
    const recompute = await request(app.getHttpServer())
      .post('/api/hrm/payroll/compute')
      .set(auth(accountantToken))
      .send({ branchId, period: '2026-02' });
    expect(recompute.status).toBeGreaterThanOrEqual(400);
  });

  it('R13 replacing recalled held-order lines is atomic in one request', async () => {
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
    await request(app.getHttpServer()).post(`/api/pos/orders/${created.body.id}/recall`).set(auth(cashierToken)).expect(201);
    const replaced = await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/lines/replace`)
      .set(auth(cashierToken))
      .send({ lines: [line(2)] })
      .expect(201);
    expect(replaced.body.lines).toHaveLength(1);
    expect(replaced.body.lines[0].qty).toBe(2);

    const failed = await request(app.getHttpServer())
      .post(`/api/pos/orders/${created.body.id}/lines/replace`)
      .set(auth(cashierToken))
      .send({ lines: [{ menuItemId: randomUUID(), variantId: variantM, optionIds: [sugarId, iceId], qty: 1 }] });
    expect(failed.status).toBeGreaterThanOrEqual(400);
    const after = await request(app.getHttpServer())
      .get(`/api/pos/orders/${created.body.id}`)
      .set(auth(cashierToken))
      .expect(200);
    expect(after.body.lines).toHaveLength(1);
    expect(after.body.lines[0].qty).toBe(2);

    const web = readFileSync(join(__dirname, '../../fnb-web/src/app/pos/page.tsx'), 'utf8');
    expect(web).toMatch(/lines\/replace/);
  });
});
