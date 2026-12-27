import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createApp, prismaOf } from './helpers';

describe('PIN lock after 5 failed attempts', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('locks PIN for 15 minutes, rejects the 6th correct PIN, and writes AuditLog', async () => {
    const prisma = prismaOf(app);
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    const cashier = await prisma.employee.findFirstOrThrow({
      where: { tenantId: tenant.id, email: 'thungan@cafe-alpha.local' },
      include: { employeeBranches: true },
    });
    const branchId = cashier.employeeBranches[0].branchId;
    const registered = await request(app.getHttpServer())
      .post('/api/auth/pos-device')
      .send({ tenantCode: 'CAFE_ALPHA', branchId, name: 'PIN lock device' });
    const device = registered.body as { deviceId: string; deviceToken: string };

    await prisma.employee.update({
      where: { id: cashier.id },
      data: { pinFailedAttempts: 0, pinLockedUntil: null },
    });

    for (let i = 1; i <= 4; i++) {
      const res = await request(app.getHttpServer()).post('/api/auth/pin-login').send({
        tenantCode: 'CAFE_ALPHA',
        branchId,
        employeeId: cashier.id,
        deviceId: device.deviceId,
        deviceToken: device.deviceToken,
        pin: '000000',
      });
      expect(res.status).toBe(401);
    }

    const fifth = await request(app.getHttpServer()).post('/api/auth/pin-login').send({
      tenantCode: 'CAFE_ALPHA',
      branchId,
      employeeId: cashier.id,
      deviceId: device.deviceId,
      deviceToken: device.deviceToken,
      pin: '000000',
    });
    expect(fifth.status).toBe(403);
    expect(String(fifth.body.message)).toMatch(/khoá/i);

    const locked = await prisma.employee.findFirstOrThrow({ where: { id: cashier.id } });
    expect(locked.pinFailedAttempts).toBeGreaterThanOrEqual(5);
    expect(locked.pinLockedUntil).toBeTruthy();
    expect(locked.pinLockedUntil!.getTime()).toBeGreaterThan(Date.now() + 10 * 60 * 1000);

    const sixth = await request(app.getHttpServer()).post('/api/auth/pin-login').send({
      tenantCode: 'CAFE_ALPHA',
      branchId,
        employeeId: cashier.id,
        deviceId: device.deviceId,
        deviceToken: device.deviceToken,
        pin: '111111',
    });
    expect(sixth.status).toBe(403);
    expect(String(sixth.body.message)).toMatch(/khoá/i);

    const audits = await prisma.auditLog.findMany({
      where: { tenantId: tenant.id, entityId: cashier.id, action: { in: ['PIN_LOCKED', 'PIN_LOGIN_LOCKED'] } },
    });
    expect(audits.length).toBeGreaterThan(0);

    await prisma.employee.update({
      where: { id: cashier.id },
      data: { pinFailedAttempts: 0, pinLockedUntil: null },
    });
  });
});
