import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import request from 'supertest';
import { createApp, login, prismaOf, registerPosDevice } from './helpers';

describe('Review Step 6 before pilot', () => {
  let app: INestApplication;
  let ownerToken: string;
  let accountantToken: string;
  let managerToken: string;
  let cashierToken: string;
  let chainToken: string;
  let branchId: string;
  let branchQ3: string;
  let cashierId: string;
  let baristaId: string;
  let coffeeId: string;
  let device: { deviceId: string; deviceToken: string };
  const period = '2026-04';

  beforeAll(async () => {
    app = await createApp();
    const prisma = prismaOf(app);
    ownerToken = (await login(app, 'owner@cafe-alpha.local')).accessToken;
    accountantToken = (await login(app, 'ketoan@cafe-alpha.local')).accessToken;
    managerToken = (await login(app, 'qlcn@cafe-alpha.local')).accessToken;
    cashierToken = (await login(app, 'thungan@cafe-alpha.local')).accessToken;
    chainToken = (await login(app, 'chain@cafe-alpha.local')).accessToken;
    const alpha = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    branchId = (await prisma.branch.findFirstOrThrow({ where: { tenantId: alpha.id, code: 'Q1' } })).id;
    branchQ3 = (await prisma.branch.findFirstOrThrow({ where: { tenantId: alpha.id, code: 'Q3' } })).id;
    cashierId = (await prisma.employee.findFirstOrThrow({ where: { email: 'thungan@cafe-alpha.local' } })).id;
    baristaId = (await prisma.employee.findFirstOrThrow({ where: { email: 'barista@cafe-alpha.local' } })).id;
    coffeeId = (await prisma.ingredient.findFirstOrThrow({ where: { tenantId: alpha.id, sku: 'CF-BOT' } })).id;
    device = await registerPosDevice(app, branchId, 'POS review HRM');
    await prisma.payrollAdjustment.deleteMany({ where: { tenantId: alpha.id, period: { in: [period, '2026-05', '2026-03', '2026-01', '2026-02', '2026-07'] } } });
    await prisma.payrollPayment.deleteMany({ where: { tenantId: alpha.id, payrollRun: { period: { in: [period, '2026-05', '2026-03', '2026-01', '2026-02', '2026-07'] } } } });
    await prisma.payrollLine.deleteMany({ where: { tenantId: alpha.id, payrollRun: { period: { in: [period, '2026-05', '2026-03', '2026-01', '2026-02', '2026-07'] } } } });
    await prisma.payrollRun.deleteMany({ where: { tenantId: alpha.id, period: { in: [period, '2026-05', '2026-03', '2026-01', '2026-02', '2026-07'] } } });
    await prisma.timesheetLine.deleteMany({ where: { tenantId: alpha.id, timesheet: { period: { in: [period, '2026-05', '2026-03', '2026-01', '2026-02', '2026-07'] } } } });
    await prisma.timesheet.deleteMany({ where: { tenantId: alpha.id, period: { in: [period, '2026-05', '2026-03', '2026-01', '2026-02', '2026-07'] } } });
    await prisma.salaryAdvance.deleteMany({ where: { tenantId: alpha.id, period: { in: [period, '2026-05'] } } });
    await prisma.attendanceLog.deleteMany({
      where: { tenantId: alpha.id, punchedAt: { gte: new Date('2025-12-31T00:00:00.000Z'), lt: new Date('2026-08-02T00:00:00.000Z') } },
    });
    await prisma.attendanceAdjustment.deleteMany({ where: { tenantId: alpha.id, workDate: { gte: new Date('2026-04-01'), lt: new Date('2026-06-01') } } });
    await prisma.cashbookEntry.deleteMany({
      where: { tenantId: alpha.id, source: { in: ['ADVANCE', 'PAYROLL'] }, period: { in: [period, '2026-05'] } },
    });
    await request(app.getHttpServer())
      .post('/api/hrm/profiles')
      .set(auth(accountantToken))
      .send({ employeeId: cashierId, contractType: 'FULL_TIME', payType: 'HOURLY', hourlyRate: 30000, hiredAt: '2026-01-01' })
      .expect(201);
  });

  afterAll(async () => {
    const prisma = prismaOf(app);
    await prisma.employee.updateMany({
      where: { id: { in: [cashierId, baristaId] } },
      data: { pinFailedAttempts: 0, pinLockedUntil: null },
    });
    await app.close();
  });

  function auth(token: string) {
    return { Authorization: `Bearer ${token}` };
  }

  async function unpaidPayable(amountQty = 2) {
    const supplier = await request(app.getHttpServer())
      .post('/api/finance/suppliers')
      .set(auth(ownerToken))
      .send({ name: `NCC B ${randomUUID().slice(0, 6)}` })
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
    return payables.body.find((p: { stockDocId: string }) => p.stockDocId === receipt.body.id);
  }

  async function lockedPayroll() {
    const template = await request(app.getHttpServer())
      .post('/api/hrm/shift-templates')
      .set(auth(managerToken))
      .send({ branchId, name: `Ca B ${randomUUID().slice(0, 4)}`, startTime: '08:00', endTime: '12:00', breakMinutes: 0 })
      .expect(201);
    await request(app.getHttpServer())
      .post('/api/hrm/rosters')
      .set(auth(managerToken))
      .send({ branchId, workDate: '2026-04-10', assignments: [{ employeeId: cashierId, shiftTemplateId: template.body.id }] })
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
        direction: 'IN',
        punchedAt: '2026-04-10T01:00:00.000Z',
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
        punchedAt: '2026-04-10T05:00:00.000Z',
      })
      .expect(201);
    const sheet = await request(app.getHttpServer())
      .post('/api/hrm/timesheets/generate')
      .set(auth(managerToken))
      .send({ branchId, period })
      .expect(201);
    if (sheet.body.status !== 'APPROVED') {
      await request(app.getHttpServer()).post(`/api/hrm/timesheets/${sheet.body.id}/approve`).set(auth(managerToken)).expect(201);
    }
    const payroll = await request(app.getHttpServer())
      .post('/api/hrm/payroll/compute')
      .set(auth(accountantToken))
      .send({ branchId, period })
      .expect(201);
    if (payroll.body.status === 'DRAFT') {
      await request(app.getHttpServer()).post(`/api/hrm/payroll/${payroll.body.id}/submit`).set(auth(accountantToken)).expect(201);
    }
    await request(app.getHttpServer()).post(`/api/hrm/payroll/${payroll.body.id}/lock`).set(auth(ownerToken)).expect(201);
    return payroll.body as { id: string; lines: Array<{ netPay: number }> };
  }

  it('B1 concurrent payroll pay writes cashbook once', async () => {
    const run = await lockedPayroll();
    const pays = await Promise.all(
      Array.from({ length: 8 }, () =>
        request(app.getHttpServer()).post(`/api/hrm/payroll/${run.id}/pay`).set(auth(accountantToken)).send({ cashAccountType: 'BANK' }),
      ),
    );
    expect(pays.every((p) => p.status < 300)).toBe(true);
    const prisma = prismaOf(app);
    const books = await prisma.cashbookEntry.findMany({
      where: { source: 'PAYROLL', note: run.id, status: 'APPROVED' },
    });
    expect(books).toHaveLength(1);
    const schema = readFileSync(join(__dirname, '../prisma/schema.prisma'), 'utf8');
    expect(schema).toMatch(/payrollRunId|paidPayroll|PAYROLL.*unique|@@unique\(\[tenantId, payrollRunId\]\)/);
  });

  it('B2 payable pay requires bound idempotency key and concurrent replay is stable', async () => {
    const payable = await unpaidPayable(2);
    const missing = await request(app.getHttpServer())
      .post(`/api/finance/payables/${payable.id}/pay`)
      .set(auth(accountantToken))
      .send({ amount: 500, cashAccountType: 'BANK' });
    expect(missing.status).toBe(400);

    const key = randomUUID();
    const first = await request(app.getHttpServer())
      .post(`/api/finance/payables/${payable.id}/pay`)
      .set(auth(accountantToken))
      .send({ amount: 500, cashAccountType: 'BANK', idempotencyKey: key })
      .expect(201);
    const reuse = await request(app.getHttpServer())
      .post(`/api/finance/payables/${payable.id}/pay`)
      .set(auth(accountantToken))
      .send({ amount: 400, cashAccountType: 'BANK', idempotencyKey: key });
    expect(reuse.status).toBeGreaterThanOrEqual(400);

    const other = await unpaidPayable(2);
    const cross = await request(app.getHttpServer())
      .post(`/api/finance/payables/${other.id}/pay`)
      .set(auth(accountantToken))
      .send({ amount: 500, cashAccountType: 'BANK', idempotencyKey: key });
    expect(cross.status).toBeGreaterThanOrEqual(400);

    const key2 = randomUUID();
    const raced = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/finance/payables/${other.id}/pay`)
        .set(auth(accountantToken))
        .send({ amount: 300, cashAccountType: 'CASH', idempotencyKey: key2 }),
      request(app.getHttpServer())
        .post(`/api/finance/payables/${other.id}/pay`)
        .set(auth(accountantToken))
        .send({ amount: 300, cashAccountType: 'CASH', idempotencyKey: key2 }),
    ]);
    expect(raced.every((r) => r.status < 300)).toBe(true);
    expect(raced.some((r) => r.status === 500)).toBe(false);
    const after = await request(app.getHttpServer()).get('/api/finance/payables').set(auth(accountantToken)).expect(200);
    const row = after.body.find((p: { id: string }) => p.id === other.id);
    expect(Number(row.paidAmount)).toBe(300);

    const over = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/finance/payables/${payable.id}/pay`)
        .set(auth(accountantToken))
        .send({ amount: Number(first.body.find((p: { id: string }) => p.id === payable.id).remaining), cashAccountType: 'BANK', idempotencyKey: randomUUID() }),
      request(app.getHttpServer())
        .post(`/api/finance/payables/${payable.id}/pay`)
        .set(auth(accountantToken))
        .send({ amount: Number(first.body.find((p: { id: string }) => p.id === payable.id).remaining), cashAccountType: 'BANK', idempotencyKey: randomUUID() }),
    ]);
    expect(over.filter((r) => r.status < 300)).toHaveLength(1);

    const web = readFileSync(join(__dirname, '../../fnb-web/src/app/admin/finance/suppliers/page.tsx'), 'utf8');
    expect(web).toMatch(/paying|disabled/);
    expect(web).not.toMatch(/idempotencyKey: crypto\.randomUUID\(\)/);
  });

  it('B3 concurrent payable reverse applies once', async () => {
    const payable = await unpaidPayable(1);
    await request(app.getHttpServer())
      .post(`/api/finance/payables/${payable.id}/pay`)
      .set(auth(accountantToken))
      .send({ amount: 400, cashAccountType: 'BANK', idempotencyKey: randomUUID() })
      .expect(201);
    const listed = await request(app.getHttpServer()).get('/api/finance/payables').set(auth(accountantToken)).expect(200);
    const paymentId = listed.body.find((p: { id: string }) => p.id === payable.id).payments.slice(-1)[0].id;
    const raced = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/finance/payables/${payable.id}/payments/${paymentId}/reverse`)
        .set(auth(accountantToken))
        .send({ reason: 'đảo 1' }),
      request(app.getHttpServer())
        .post(`/api/finance/payables/${payable.id}/payments/${paymentId}/reverse`)
        .set(auth(accountantToken))
        .send({ reason: 'đảo 2' }),
    ]);
    expect(raced.filter((r) => r.status < 300)).toHaveLength(1);
    const after = await request(app.getHttpServer()).get('/api/finance/payables').set(auth(accountantToken)).expect(200);
    expect(Number(after.body.find((p: { id: string }) => p.id === payable.id).paidAmount)).toBe(0);
  });

  it('B4 profiles hide qrToken from managers; only owner/accountant issue or reissue QR', async () => {
    const managerList = await request(app.getHttpServer()).get('/api/hrm/profiles').set(auth(managerToken)).expect(200);
    expect(managerList.body.every((p: { qrToken?: string }) => !p.qrToken)).toBe(true);
    const chainList = await request(app.getHttpServer()).get('/api/hrm/profiles').set(auth(chainToken)).expect(200);
    expect(chainList.body.every((p: { qrToken?: string }) => !p.qrToken)).toBe(true);

    const denied = await request(app.getHttpServer())
      .post(`/api/hrm/profiles/${cashierId}/qr`)
      .set(auth(managerToken));
    expect(denied.status).toBeGreaterThanOrEqual(403);

    const issued = await request(app.getHttpServer())
      .post(`/api/hrm/profiles/${cashierId}/qr`)
      .set(auth(accountantToken))
      .expect(201);
    const old = issued.body.qrToken as string;
    expect(old).toBeTruthy();
    const reissued = await request(app.getHttpServer())
      .post(`/api/hrm/profiles/${cashierId}/qr`)
      .set(auth(ownerToken))
      .expect(201);
    expect(reissued.body.qrToken).not.toBe(old);
    const stale = await request(app.getHttpServer()).post('/api/hrm/attendance/clock').send({
      tenantCode: 'CAFE_ALPHA',
      branchId,
      deviceId: device.deviceId,
      deviceToken: device.deviceToken,
      method: 'QR',
      qrToken: old,
      direction: 'IN',
    });
    expect(stale.status).toBeGreaterThanOrEqual(400);

    const web = readFileSync(join(__dirname, '../../fnb-web/src/app/admin/hrm/profiles/page.tsx'), 'utf8');
    expect(web).toMatch(/canIssueQr|OWNER|ACCOUNTANT_HR/);
    expect(web).toMatch(/qr/);
  });

  it('B5 PIN clock uses the same fail lock and rate limit as POS PIN login', async () => {
    const prisma = prismaOf(app);
    await prisma.employee.update({ where: { id: cashierId }, data: { pinFailedAttempts: 0, pinLockedUntil: null } });
    await prisma.authRateLimit.deleteMany({ where: { scope: { contains: device.deviceId } } });
    for (let i = 0; i < 5; i++) {
      await request(app.getHttpServer()).post('/api/hrm/attendance/clock').send({
        tenantCode: 'CAFE_ALPHA',
        branchId,
        deviceId: device.deviceId,
        deviceToken: device.deviceToken,
        method: 'PIN',
        employeeId: cashierId,
        pin: '000000',
        direction: 'IN',
      });
    }
    const locked = await prisma.employee.findFirstOrThrow({ where: { id: cashierId } });
    expect(locked.pinLockedUntil).toBeTruthy();
    const audit = await prisma.auditLog.findFirst({
      where: { entityId: cashierId, action: { in: ['PIN_LOCKED', 'PIN_LOGIN_FAIL', 'HRM_PIN_FAIL'] } },
    });
    expect(audit).toBeTruthy();
    await prisma.employee.update({ where: { id: cashierId }, data: { pinFailedAttempts: 0, pinLockedUntil: null } });
  });

  it('B6 overnight shift pairs next-day OUT with previous evening IN across month end', async () => {
    const template = await request(app.getHttpServer())
      .post('/api/hrm/shift-templates')
      .set(auth(managerToken))
      .send({ branchId, name: 'Đêm B', startTime: '22:00', endTime: '06:00', breakMinutes: 0 })
      .expect(201);
    await request(app.getHttpServer())
      .post('/api/hrm/rosters')
      .set(auth(managerToken))
      .send({ branchId, workDate: '2026-07-31', assignments: [{ employeeId: baristaId, shiftTemplateId: template.body.id }] })
      .expect(201);
    await request(app.getHttpServer())
      .post('/api/hrm/profiles')
      .set(auth(accountantToken))
      .send({ employeeId: baristaId, contractType: 'PART_TIME', payType: 'SHIFT', shiftRate: 120000, hiredAt: '2026-01-01' })
      .expect(201);
    await request(app.getHttpServer())
      .post('/api/hrm/attendance/clock')
      .send({
        tenantCode: 'CAFE_ALPHA',
        branchId,
        deviceId: device.deviceId,
        deviceToken: device.deviceToken,
        method: 'PIN',
        employeeId: baristaId,
        pin: '110005',
        direction: 'IN',
        punchedAt: '2026-07-31T15:05:00.000Z',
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
        employeeId: baristaId,
        pin: '110005',
        direction: 'OUT',
        punchedAt: '2026-07-31T23:00:00.000Z',
      })
      .expect(201);
    const sheet = await request(app.getHttpServer())
      .post('/api/hrm/timesheets/generate')
      .set(auth(managerToken))
      .send({ branchId, period: '2026-07' })
      .expect(201);
    const line = sheet.body.lines.find((l: { employeeId: string }) => l.employeeId === baristaId);
    expect(line).toBeTruthy();
    expect(Number(line.workHours)).toBeGreaterThanOrEqual(7.5);
  });

  it('B7 advances require positive amount, YYYY-MM, tenant employee on branch, no duplicate, unlocked payroll', async () => {
    const badAmount = await request(app.getHttpServer())
      .post('/api/hrm/advances')
      .set(auth(accountantToken))
      .send({ employeeId: cashierId, branchId, amount: 0, period: '2026-05' });
    expect(badAmount.status).toBe(400);
    const badPeriod = await request(app.getHttpServer())
      .post('/api/hrm/advances')
      .set(auth(accountantToken))
      .send({ employeeId: cashierId, branchId, amount: 1000, period: '2026/05' });
    expect(badPeriod.status).toBe(400);
    const beta = await prismaOf(app).employee.findFirstOrThrow({ where: { email: 'thungan@tea-beta.local' } });
    const foreign = await request(app.getHttpServer())
      .post('/api/hrm/advances')
      .set(auth(accountantToken))
      .send({ employeeId: beta.id, branchId, amount: 1000, period: '2026-05' });
    expect(foreign.status).toBeGreaterThanOrEqual(400);

    const key = randomUUID();
    await request(app.getHttpServer())
      .post('/api/hrm/advances')
      .set(auth(accountantToken))
      .send({ employeeId: cashierId, branchId, amount: 1500, period: '2026-05', idempotencyKey: key })
      .expect(201);
    const replay = await request(app.getHttpServer())
      .post('/api/hrm/advances')
      .set(auth(accountantToken))
      .send({ employeeId: cashierId, branchId, amount: 1500, period: '2026-05', idempotencyKey: key })
      .expect(201);
    expect(replay.body.id).toBeTruthy();
    const prisma = prismaOf(app);
    const count = await prisma.salaryAdvance.count({ where: { employeeId: cashierId, period: '2026-05', amount: 1500 } });
    expect(count).toBe(1);

    const runs = await request(app.getHttpServer()).get(`/api/hrm/payroll?branchId=${branchId}&period=${period}`).set(auth(accountantToken));
    if (runs.body[0]?.status === 'LOCKED') {
      const lockedAdv = await request(app.getHttpServer())
        .post('/api/hrm/advances')
        .set(auth(accountantToken))
        .send({ employeeId: cashierId, branchId, amount: 1000, period, idempotencyKey: randomUUID() });
      expect(lockedAdv.status).toBeGreaterThanOrEqual(400);
    }
  });

  it('B8 HR APIs filter assigned branches when branchId is omitted', async () => {
    await request(app.getHttpServer())
      .post('/api/hrm/timesheets/generate')
      .set(auth(ownerToken))
      .send({ branchId: branchQ3, period: '2026-05' });
    const sheets = await request(app.getHttpServer()).get('/api/hrm/timesheets?period=2026-05').set(auth(managerToken)).expect(200);
    expect(sheets.body.every((s: { branchId: string }) => s.branchId !== branchQ3)).toBe(true);
    const profiles = await request(app.getHttpServer()).get('/api/hrm/profiles').set(auth(managerToken)).expect(200);
    const q3Emp = await request(app.getHttpServer())
      .post('/api/employees')
      .set(auth(ownerToken))
      .send({
        fullName: 'NV Q3 B8',
        email: `q3-b8-${randomUUID().slice(0, 6)}@cafe-alpha.local`,
        roleCode: 'BARISTA',
        pin: '119903',
        password: 'Owner@123',
        branchIds: [branchQ3],
      })
      .expect(201);
    await request(app.getHttpServer())
      .post('/api/hrm/profiles')
      .set(auth(accountantToken))
      .send({ employeeId: q3Emp.body.id, contractType: 'PART_TIME', payType: 'HOURLY', hourlyRate: 20000, hiredAt: '2026-01-01' })
      .expect(201);
    const scoped = await request(app.getHttpServer()).get('/api/hrm/profiles').set(auth(managerToken)).expect(200);
    expect(scoped.body.find((p: { employeeId: string }) => p.employeeId === q3Emp.body.id)).toBeUndefined();
    const payrolls = await request(app.getHttpServer()).get('/api/hrm/payroll').set(auth(accountantToken)).expect(200);
    expect(Array.isArray(payrolls.body)).toBe(true);
  });

  it('B9 timesheet adjustments are scoped, accept requested times, approve once, and roll to next period if approved', async () => {
    const steal = await request(app.getHttpServer())
      .post('/api/hrm/attendance/adjustments')
      .set(auth(cashierToken))
      .send({ employeeId: baristaId, workDate: '2026-04-11', reason: 'không phải mình', requestedIn: '08:00', requestedOut: '12:00' });
    expect(steal.status).toBeGreaterThanOrEqual(403);

    const created = await request(app.getHttpServer())
      .post('/api/hrm/attendance/adjustments')
      .set(auth(cashierToken))
      .send({ employeeId: cashierId, workDate: '2026-04-12', reason: 'Quên chấm', requestedIn: '08:10', requestedOut: '12:05' })
      .expect(201);
    expect(created.body.requestedIn || created.body.requested_in).toBeTruthy();

    const raced = await Promise.all([
      request(app.getHttpServer()).post(`/api/hrm/attendance/adjustments/${created.body.id}/approve`).set(auth(managerToken)),
      request(app.getHttpServer()).post(`/api/hrm/attendance/adjustments/${created.body.id}/approve`).set(auth(managerToken)),
    ]);
    expect(raced.filter((r) => r.status < 300).length).toBeGreaterThanOrEqual(1);
    const prisma = prismaOf(app);
    const logs = await prisma.attendanceLog.findMany({
      where: { employeeId: cashierId, punchedAt: { gte: new Date('2026-04-12T00:00:00+07:00'), lte: new Date('2026-04-12T23:59:00+07:00') } },
    });
    expect(logs.filter((l) => l.direction === 'IN')).toHaveLength(1);

    const sheets = await request(app.getHttpServer()).get(`/api/hrm/timesheets?branchId=${branchId}&period=${period}`).set(auth(managerToken));
    if (sheets.body[0]?.status === 'APPROVED') {
      const later = await request(app.getHttpServer())
        .post('/api/hrm/attendance/adjustments')
        .set(auth(cashierToken))
        .send({ employeeId: cashierId, workDate: '2026-04-13', reason: 'Bổ sung sau duyệt', requestedIn: '08:00', requestedOut: '12:00' })
        .expect(201);
      await request(app.getHttpServer()).post(`/api/hrm/attendance/adjustments/${later.body.id}/approve`).set(auth(managerToken)).expect(201);
      const next = await prisma.payrollAdjustment.findFirst({
        where: { employeeId: cashierId, period: '2026-05' },
      });
      const nextAdj = await prisma.attendanceAdjustment.findFirst({ where: { id: later.body.id } });
      expect(next || nextAdj?.status === 'APPROVED').toBeTruthy();
      const audit = await prisma.auditLog.findFirst({ where: { action: { contains: 'ADJUST' }, entityId: later.body.id } });
      expect(audit || next).toBeTruthy();
    }
  });

  it('B10 post-lock payroll adjustment belongs to a later unlocked period and applies once', async () => {
    const runs = await request(app.getHttpServer())
      .get(`/api/hrm/payroll?branchId=${branchId}&period=${period}`)
      .set(auth(accountantToken))
      .expect(200);
    const run = runs.body[0];
    expect(run?.status).toBe('LOCKED');
    const same = await request(app.getHttpServer())
      .post('/api/hrm/payroll/adjustments')
      .set(auth(accountantToken))
      .send({ payrollRunId: run.id, employeeId: cashierId, amount: 2000, reason: 'cùng kỳ', period });
    expect(same.status).toBeGreaterThanOrEqual(400);
    const adj = await request(app.getHttpServer())
      .post('/api/hrm/payroll/adjustments')
      .set(auth(accountantToken))
      .send({ payrollRunId: run.id, employeeId: cashierId, amount: 2000, reason: 'kỳ sau', period: '2026-05' })
      .expect(201);
    const again = await request(app.getHttpServer())
      .post('/api/hrm/payroll/adjustments')
      .set(auth(accountantToken))
      .send({ payrollRunId: run.id, employeeId: cashierId, amount: 2000, reason: 'kỳ sau', period: '2026-05' });
    expect(again.status === 201 ? again.body.id === adj.body.id : again.status >= 400).toBe(true);
    const prisma = prismaOf(app);
    const audit = await prisma.auditLog.findFirst({ where: { action: 'PAYROLL_ADJUST', entityId: run.id } });
    expect(audit).toBeTruthy();
  });

  it('B11 daily labor cost uses that day only and does not double monthly salary across branches', async () => {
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
        punchedAt: '2026-04-11T01:00:00.000Z',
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
        punchedAt: '2026-04-11T05:00:00.000Z',
      })
      .expect(201);
    const day = await request(app.getHttpServer())
      .get(`/api/hrm/labor-cost?branchId=${branchId}&from=2026-04-10&to=2026-04-10`)
      .set(auth(ownerToken))
      .expect(200);
    const week = await request(app.getHttpServer())
      .get(`/api/hrm/labor-cost?branchId=${branchId}&from=2026-04-10&to=2026-04-11`)
      .set(auth(ownerToken))
      .expect(200);
    expect(Number(week.body.laborCost)).toBeGreaterThan(0);
    expect(Number(day.body.laborCost)).toBeLessThan(Number(week.body.laborCost));
    const pnlDay = await request(app.getHttpServer())
      .get(`/api/finance/pnl?branchId=${branchId}&from=2026-04-10&to=2026-04-10`)
      .set(auth(ownerToken))
      .expect(200);
    expect(Math.abs(Number(pnlDay.body.lines[5].amount) - Number(day.body.laborCost))).toBeLessThan(1);
  });

  it('B12 submitted payroll cannot be recomputed; DTO rejects bad HR and payable payloads', async () => {
    const sheet = await request(app.getHttpServer())
      .post('/api/hrm/timesheets/generate')
      .set(auth(managerToken))
      .send({ branchId, period: '2026-05' })
      .expect(201);
    await request(app.getHttpServer()).post(`/api/hrm/timesheets/${sheet.body.id}/approve`).set(auth(managerToken));
    const computed = await request(app.getHttpServer())
      .post('/api/hrm/payroll/compute')
      .set(auth(accountantToken))
      .send({ branchId, period: '2026-05' });
    if (computed.status < 300) {
      await request(app.getHttpServer()).post(`/api/hrm/payroll/${computed.body.id}/submit`).set(auth(accountantToken)).expect(201);
      const again = await request(app.getHttpServer())
        .post('/api/hrm/payroll/compute')
        .set(auth(accountantToken))
        .send({ branchId, period: '2026-05' });
      expect(again.status).toBeGreaterThanOrEqual(400);
      const reverted = await request(app.getHttpServer())
        .post(`/api/hrm/payroll/${computed.body.id}/draft`)
        .set(auth(ownerToken));
      expect([200, 201]).toContain(reverted.status);
    }
    const badRate = await request(app.getHttpServer())
      .post('/api/hrm/profiles')
      .set(auth(accountantToken))
      .send({ employeeId: cashierId, contractType: 'FULL_TIME', payType: 'HOURLY', hourlyRate: -1 });
    expect(badRate.status).toBe(400);
    const badShift = await request(app.getHttpServer())
      .post('/api/hrm/shift-templates')
      .set(auth(managerToken))
      .send({ branchId, name: 'Sai', startTime: '25:00', endTime: '12:00' });
    expect(badShift.status).toBe(400);
    const badClock = await request(app.getHttpServer()).post('/api/hrm/attendance/clock').send({
      tenantCode: 'CAFE_ALPHA',
      branchId,
      deviceId: device.deviceId,
      deviceToken: device.deviceToken,
      method: 'PIN',
      employeeId: cashierId,
      pin: '111111',
      direction: 'SIDE',
    });
    expect(badClock.status).toBe(400);
  });

  it('B13 UI supports payroll bonus, employee adjustment request and QR clock scan', async () => {
    const payroll = readFileSync(join(__dirname, '../../fnb-web/src/app/admin/hrm/payroll/page.tsx'), 'utf8');
    expect(payroll).toMatch(/bonuses/);
    expect(payroll).toMatch(/Thưởng|thưởng/);
    const adj = readFileSync(join(__dirname, '../../fnb-web/src/app/admin/hrm/timesheets/page.tsx'), 'utf8')
      + readFileSync(join(__dirname, '../../fnb-web/src/app/pos/attendance/page.tsx'), 'utf8');
    expect(adj).toMatch(/adjustments|bổ sung công|Bổ sung công/);
    const attendance = readFileSync(join(__dirname, '../../fnb-web/src/app/pos/attendance/page.tsx'), 'utf8');
    expect(attendance).toMatch(/getUserMedia|BarcodeDetector|qrScanner|Quét QR|scanQr/i);
  });

  it('B14 client punchedAt is accepted only in test', async () => {
    const src = readFileSync(join(__dirname, '../src/modules/hrm/hrm.service.ts'), 'utf8');
    expect(src).toMatch(/NODE_ENV === 'test'/);
    expect(src).not.toMatch(/env === 'development'/);
  });

  it('B15 timesheet month bounds follow branch timezone', async () => {
    const prisma = prismaOf(app);
    await prisma.branch.update({ where: { id: branchId }, data: { timezone: 'Asia/Ho_Chi_Minh' } });
    const before = await request(app.getHttpServer())
      .post('/api/hrm/timesheets/generate')
      .set(auth(managerToken))
      .send({ branchId, period: '2026-01' })
      .expect(201);
    const beforeShifts = Number(
      (before.body.lines as Array<{ employeeId: string; shiftCount: number }>).find((l) => l.employeeId === cashierId)?.shiftCount ?? 0,
    );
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
        punchedAt: '2026-01-31T18:30:00.000Z',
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
        punchedAt: '2026-01-31T20:00:00.000Z',
      })
      .expect(201);
    const january = await request(app.getHttpServer())
      .post('/api/hrm/timesheets/generate')
      .set(auth(managerToken))
      .send({ branchId, period: '2026-01' })
      .expect(201);
    const february = await request(app.getHttpServer())
      .post('/api/hrm/timesheets/generate')
      .set(auth(managerToken))
      .send({ branchId, period: '2026-02' })
      .expect(201);
    const januaryLine = (january.body.lines as Array<{ employeeId: string; shiftCount: number }>).find((l) => l.employeeId === cashierId);
    const februaryLine = (february.body.lines as Array<{ employeeId: string; shiftCount: number }>).find((l) => l.employeeId === cashierId);
    expect(Number(januaryLine?.shiftCount ?? 0)).toBe(beforeShifts);
    expect(Number(februaryLine?.shiftCount ?? 0)).toBeGreaterThan(0);
    const src = readFileSync(join(__dirname, '../src/modules/hrm/hrm.service.ts'), 'utf8');
    expect(src).toMatch(/timezone/);
    expect(src).not.toMatch(/\$\{dto\.period\}-01T00:00:00\.000Z/);
  });

  it('B16 monthly overtime uses hourlyRateVnd and late penalty is capped', async () => {
    await request(app.getHttpServer())
      .post('/api/hrm/pay-rules')
      .set(auth(accountantToken))
      .send({ overtimeMultiplier: 1.5, latePenaltyPerMin: 100000, lateGraceMinutes: 0, latePenaltyMaxVnd: 200000 })
      .expect(201);
    const rule = await request(app.getHttpServer()).get('/api/hrm/pay-rules').set(auth(accountantToken)).expect(200);
    expect(Number(rule.body.latePenaltyMaxVnd ?? rule.body.latePenaltyMax ?? 0)).toBe(200000);
    const src = readFileSync(join(__dirname, '../src/modules/hrm/payroll-engine.ts'), 'utf8');
    expect(src).toMatch(/hourlyRateVnd|standardHours|monthlyRate/);
  });

  it('B17 roster warns when staffing is below shift quota', async () => {
    const template = await request(app.getHttpServer())
      .post('/api/hrm/shift-templates')
      .set(auth(managerToken))
      .send({ branchId, name: 'Định mức B', startTime: '13:00', endTime: '17:00', minStaff: 2 })
      .expect(201);
    const assigned = await request(app.getHttpServer())
      .post('/api/hrm/rosters')
      .set(auth(managerToken))
      .send({ branchId, workDate: '2026-04-20', assignments: [{ employeeId: cashierId, shiftTemplateId: template.body.id }] })
      .expect(201);
    expect((assigned.body.warnings as string[]).some((w) => /thiếu người/i.test(w))).toBe(true);
  });

  it('B18 documents partial-month salary and PATCH timesheet/payroll either updates draft or is removed', async () => {
    const spec = readFileSync(join(__dirname, '../../../docs/SPEC-FNBOSAI-v1.1.md'), 'utf8');
    expect(spec).toMatch(/một phần tháng|partial.?month|ngày công chuẩn/i);
    const sheets = await request(app.getHttpServer())
      .get(`/api/hrm/timesheets?branchId=${branchId}&period=2026-05`)
      .set(auth(managerToken))
      .expect(200);
    const draft = sheets.body.find((s: { status: string }) => s.status === 'DRAFT') ?? sheets.body[0];
    const originalHours = Number(draft.lines?.[0]?.workHours ?? 0);
    const patchSheet = await request(app.getHttpServer())
      .patch(`/api/hrm/timesheets/${draft.id}`)
      .set(auth(managerToken))
      .send({ reason: 'Điều chỉnh giờ nháp', lines: (draft.lines ?? []).map((l: { workHours: number }) => ({ ...l, workHours: originalHours + 1 })) });
    if (draft.status === 'APPROVED') {
      expect(patchSheet.status).toBeGreaterThanOrEqual(400);
    } else if (patchSheet.status === 404 || patchSheet.status === 405) {
      expect([404, 405]).toContain(patchSheet.status);
    } else {
      expect(patchSheet.status).toBeLessThan(300);
      const after = await request(app.getHttpServer())
        .get(`/api/hrm/timesheets?branchId=${branchId}&period=2026-05`)
        .set(auth(managerToken))
        .expect(200);
      expect(Number(after.body[0].lines[0].workHours)).toBe(originalHours + 1);
    }
    const runs = await request(app.getHttpServer())
      .get(`/api/hrm/payroll?branchId=${branchId}&period=${period}`)
      .set(auth(accountantToken))
      .expect(200);
    const patchPay = await request(app.getHttpServer())
      .patch(`/api/hrm/payroll/${runs.body[0].id}`)
      .set(auth(accountantToken))
      .send({ laborCost: 1 });
    expect(patchPay.status).toBeGreaterThanOrEqual(400);
  });
});
