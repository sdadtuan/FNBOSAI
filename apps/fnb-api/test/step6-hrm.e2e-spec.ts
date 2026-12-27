import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { createApp, login, prismaOf, registerPosDevice } from './helpers';

describe('Step 6 HRM', () => {
  let app: INestApplication;
  let ownerToken: string;
  let accountantToken: string;
  let managerToken: string;
  let cashierToken: string;
  let betaOwnerToken: string;
  let branchId: string;
  let cashierId: string;
  let baristaId: string;
  let device: { deviceId: string; deviceToken: string };

  beforeAll(async () => {
    app = await createApp();
    const prisma = prismaOf(app);
    ownerToken = (await login(app, 'owner@cafe-alpha.local')).accessToken;
    accountantToken = (await login(app, 'ketoan@cafe-alpha.local')).accessToken;
    managerToken = (await login(app, 'qlcn@cafe-alpha.local')).accessToken;
    cashierToken = (await login(app, 'thungan@cafe-alpha.local')).accessToken;
    betaOwnerToken = (await login(app, 'owner@tea-beta.local')).accessToken;
    const alpha = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    branchId = (await prisma.branch.findFirstOrThrow({ where: { tenantId: alpha.id, code: 'Q1' } })).id;
    cashierId = (await prisma.employee.findFirstOrThrow({ where: { email: 'thungan@cafe-alpha.local' } })).id;
    baristaId = (await prisma.employee.findFirstOrThrow({ where: { email: 'barista@cafe-alpha.local' } })).id;
    device = await registerPosDevice(app, branchId, 'POS HRM');
    await prisma.payrollAdjustment.deleteMany({ where: { tenantId: alpha.id, period: { in: ['2026-08', '2027-01'] } } });
    await prisma.payrollPayment.deleteMany({ where: { tenantId: alpha.id, payrollRun: { period: '2026-08' } } });
    await prisma.payrollLine.deleteMany({ where: { tenantId: alpha.id, payrollRun: { period: '2026-08' } } });
    await prisma.payrollRun.deleteMany({ where: { tenantId: alpha.id, period: '2026-08' } });
    await prisma.timesheetLine.deleteMany({ where: { tenantId: alpha.id, timesheet: { period: '2026-08' } } });
    await prisma.timesheet.deleteMany({ where: { tenantId: alpha.id, period: '2026-08' } });
    await prisma.salaryAdvance.deleteMany({ where: { tenantId: alpha.id, period: '2026-08' } });
    await prisma.attendanceLog.deleteMany({
      where: { tenantId: alpha.id, punchedAt: { gte: new Date('2026-08-01T00:00:00.000Z'), lt: new Date('2026-09-01T00:00:00.000Z') } },
    });
    await prisma.rosterAssignment.deleteMany({
      where: { tenantId: alpha.id, workDate: new Date('2026-08-15') },
    });
    await prisma.cashbookEntry.deleteMany({ where: { tenantId: alpha.id, source: { in: ['ADVANCE', 'PAYROLL'] }, period: '2026-08' } });
  });

  afterAll(async () => {
    await app.close();
  });

  function auth(token: string) {
    return { Authorization: `Bearer ${token}` };
  }

  it('1. PIN and QR clock-in/out record time, device, branch and late minutes after grace', async () => {
    await request(app.getHttpServer())
      .post('/api/hrm/profiles')
      .set(auth(accountantToken))
      .send({
        employeeId: cashierId,
        contractType: 'FULL_TIME',
        payType: 'HOURLY',
        hourlyRate: 30000,
        allowance: 0,
        hiredAt: '2026-01-01',
      })
      .expect(201);
    const template = await request(app.getHttpServer())
      .post('/api/hrm/shift-templates')
      .set(auth(managerToken))
      .send({ branchId, name: 'Sáng', startTime: '08:00', endTime: '12:00', breakMinutes: 0 })
      .expect(201);
    await request(app.getHttpServer())
      .post('/api/hrm/rosters')
      .set(auth(managerToken))
      .send({
        branchId,
        workDate: '2026-08-15',
        assignments: [{ employeeId: cashierId, shiftTemplateId: template.body.id }],
      })
      .expect(201);

    const pinIn = await request(app.getHttpServer())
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
        punchedAt: '2026-08-15T01:20:00.000Z',
      })
      .expect(201);
    expect(pinIn.body.deviceId).toBe(device.deviceId);
    expect(pinIn.body.branchId).toBe(branchId);
    expect(pinIn.body.lateMinutes).toBeGreaterThan(0);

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
        punchedAt: '2026-08-15T05:00:00.000Z',
      })
      .expect(201);

    const profile = await request(app.getHttpServer())
      .post('/api/hrm/profiles')
      .set(auth(accountantToken))
      .send({
        employeeId: baristaId,
        contractType: 'PART_TIME',
        payType: 'SHIFT',
        shiftRate: 120000,
        hiredAt: '2026-01-01',
      })
      .expect(201);
    const qr = await request(app.getHttpServer())
      .post('/api/hrm/attendance/clock')
      .send({
        tenantCode: 'CAFE_ALPHA',
        branchId,
        deviceId: device.deviceId,
        deviceToken: device.deviceToken,
        method: 'QR',
        qrToken: profile.body.qrToken,
        direction: 'IN',
        punchedAt: '2026-08-15T01:00:00.000Z',
      })
      .expect(201);
    expect(qr.body.employeeId).toBe(baristaId);
    expect(qr.body.method).toBe('QR');
  });

  it('2. approved timesheet payroll equals hours/shift + OT + bonus - penalty - advance', async () => {
    await request(app.getHttpServer())
      .post('/api/hrm/pay-rules')
      .set(auth(accountantToken))
      .send({ overtimeMultiplier: 1.5, latePenaltyPerMin: 1000, lateGraceMinutes: 5 })
      .expect(201);
    await request(app.getHttpServer())
      .post('/api/hrm/advances')
      .set(auth(accountantToken))
      .send({ employeeId: cashierId, branchId, amount: 50000, cashAccountType: 'CASH', period: '2026-08', idempotencyKey: `adv-${Date.now()}` })
      .expect(201);
    const sheet = await request(app.getHttpServer())
      .post('/api/hrm/timesheets/generate')
      .set(auth(managerToken))
      .send({ branchId, period: '2026-08' })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/hrm/timesheets/${sheet.body.id}/approve`)
      .set(auth(managerToken))
      .expect(201);
    const payroll = await request(app.getHttpServer())
      .post('/api/hrm/payroll/compute')
      .set(auth(accountantToken))
      .send({ branchId, period: '2026-08', bonuses: [{ employeeId: cashierId, amount: 20000 }] })
      .expect(201);
    const line = payroll.body.lines.find((l: { employeeId: string }) => l.employeeId === cashierId);
    expect(line).toBeTruthy();
    const expected =
      Number(line.basePay) + Number(line.overtimePay) + Number(line.allowance) + Number(line.bonus) - Number(line.penalty) - Number(line.advance);
    expect(Number(line.netPay)).toBe(expected);
    expect(Number(line.advance)).toBe(50000);
  });

  it('3. approved timesheet and locked payroll cannot be edited; later adjustment is audited', async () => {
    const sheets = await request(app.getHttpServer())
      .get(`/api/hrm/timesheets?branchId=${branchId}&period=2026-08`)
      .set(auth(managerToken))
      .expect(200);
    const sheet = sheets.body[0];
    const editSheet = await request(app.getHttpServer())
      .patch(`/api/hrm/timesheets/${sheet.id}`)
      .set(auth(managerToken))
      .send({ note: 'sửa sau duyệt' });
    expect(editSheet.status).toBeGreaterThanOrEqual(400);

    const runs = await request(app.getHttpServer())
      .get(`/api/hrm/payroll?branchId=${branchId}&period=2026-08`)
      .set(auth(accountantToken))
      .expect(200);
    const run = runs.body[0];
    await request(app.getHttpServer()).post(`/api/hrm/payroll/${run.id}/submit`).set(auth(accountantToken)).expect(201);
    await request(app.getHttpServer()).post(`/api/hrm/payroll/${run.id}/lock`).set(auth(ownerToken)).expect(201);
    const editPay = await request(app.getHttpServer())
      .patch(`/api/hrm/payroll/${run.id}`)
      .set(auth(accountantToken))
      .send({ note: 'sửa sau chốt' });
    expect(editPay.status).toBeGreaterThanOrEqual(400);

    const adj = await request(app.getHttpServer())
      .post('/api/hrm/payroll/adjustments')
      .set(auth(accountantToken))
      .send({ payrollRunId: run.id, employeeId: cashierId, amount: 10000, reason: 'Bổ sung kỳ sau', period: '2027-01' })
      .expect(201);
    expect(adj.body.period).toBe('2027-01');
    const prisma = prismaOf(app);
    const audit = await prisma.auditLog.findFirst({
      where: { entityId: run.id, action: { contains: 'PAYROLL' } },
    });
    expect(audit).toBeTruthy();
  });

  it('4. labor cost percent is provisional until payroll lock', async () => {
    const before = await request(app.getHttpServer())
      .get(`/api/hrm/labor-cost?branchId=${branchId}&from=2026-07-01&to=2026-07-31`)
      .set(auth(ownerToken))
      .expect(200);
    expect(before.body.provisional).toBe(true);
    expect(before.body.label).toMatch(/tạm tính/i);

    const locked = await request(app.getHttpServer())
      .get(`/api/hrm/labor-cost?branchId=${branchId}&from=2026-08-01&to=2026-08-31`)
      .set(auth(ownerToken))
      .expect(200);
    expect(locked.body.provisional).toBe(false);
    expect(Number(locked.body.laborCostPct)).toBeGreaterThanOrEqual(0);
  });

  it('5. locked payroll labor cost appears once on branch P&L', async () => {
    const runs = await request(app.getHttpServer())
      .get(`/api/hrm/payroll?branchId=${branchId}&period=2026-08`)
      .set(auth(accountantToken))
      .expect(200);
    const laborCost = Number(runs.body[0].laborCost);
    const pnl = await request(app.getHttpServer())
      .get(`/api/finance/pnl?branchId=${branchId}&from=2026-08-01&to=2026-08-31`)
      .set(auth(ownerToken))
      .expect(200);
    expect(pnl.body.laborProvisional).toBe(false);
    expect(Number(pnl.body.lines[5].amount)).toBeCloseTo(laborCost, 0);

    await request(app.getHttpServer()).post(`/api/hrm/payroll/${runs.body[0].id}/lock`).set(auth(ownerToken));
    const pnlAgain = await request(app.getHttpServer())
      .get(`/api/finance/pnl?branchId=${branchId}&from=2026-08-01&to=2026-08-31`)
      .set(auth(ownerToken))
      .expect(200);
    expect(Number(pnlAgain.body.lines[5].amount)).toBeCloseTo(laborCost, 0);
  });

  it('6. only owner and accountant can view salary amounts', async () => {
    const owner = await request(app.getHttpServer())
      .get(`/api/hrm/profiles/${cashierId}`)
      .set(auth(ownerToken))
      .expect(200);
    expect(owner.body.hourlyRate).toBeTruthy();
    const accountant = await request(app.getHttpServer())
      .get(`/api/hrm/payroll?branchId=${branchId}&period=2026-08`)
      .set(auth(accountantToken))
      .expect(200);
    expect(accountant.body[0].lines[0].netPay).toBeDefined();

    const manager = await request(app.getHttpServer()).get(`/api/hrm/profiles/${cashierId}`).set(auth(managerToken));
    expect(manager.status).toBe(403);
    const cashier = await request(app.getHttpServer())
      .get(`/api/hrm/payroll?branchId=${branchId}&period=2026-08`)
      .set(auth(cashierToken));
    expect(cashier.status).toBe(403);
  });

  it('isolates HRM APIs by tenant and rejects unregistered device clock', async () => {
    const steal = await request(app.getHttpServer())
      .get(`/api/hrm/labor-cost?branchId=${branchId}&from=2026-08-01&to=2026-08-31`)
      .set(auth(betaOwnerToken));
    expect(steal.status).toBeGreaterThanOrEqual(400);

    const anon = await request(app.getHttpServer()).post('/api/hrm/attendance/clock').send({
      tenantCode: 'CAFE_ALPHA',
      branchId,
      deviceId: randomUUID(),
      deviceToken: 'nope',
      method: 'PIN',
      employeeId: cashierId,
      pin: '111111',
      direction: 'IN',
    });
    expect(anon.status).toBeGreaterThanOrEqual(401);
  });
});
