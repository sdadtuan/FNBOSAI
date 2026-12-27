import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createApp, login, prismaOf } from './helpers';

describe('Cross-tenant isolation', () => {
  let app: INestApplication;
  let alphaToken: string;
  let betaBranchId: string;
  let betaEmployeeId: string;
  let betaItemId: string;

  beforeAll(async () => {
    app = await createApp();
    const prisma = prismaOf(app);
    const alpha = await login(app, 'owner@cafe-alpha.local');
    alphaToken = alpha.accessToken;
    const beta = await prisma.tenant.findUniqueOrThrow({ where: { code: 'TEA_BETA' } });
    const branch = await prisma.branch.findFirstOrThrow({ where: { tenantId: beta.id } });
    const employee = await prisma.employee.findFirstOrThrow({
      where: { tenantId: beta.id, email: 'owner@tea-beta.local' },
    });
    const item = await prisma.menuItem.findFirstOrThrow({ where: { tenantId: beta.id } });
    betaBranchId = branch.id;
    betaEmployeeId = employee.id;
    betaItemId = item.id;
  });

  afterAll(async () => {
    await app.close();
  });

  it('CAFE_ALPHA JWT cannot read/update/delete TEA_BETA branch, employee, or menu item', async () => {
    const server = app.getHttpServer();
    const auth = { Authorization: `Bearer ${alphaToken}` };

    const branchGet = await request(server).get(`/api/branches/${betaBranchId}`).set(auth);
    expect([403, 404]).toContain(branchGet.status);

    const branchPatch = await request(server)
      .patch(`/api/branches/${betaBranchId}`)
      .set(auth)
      .send({ name: 'Hack' });
    expect([403, 404]).toContain(branchPatch.status);

    const branchDelete = await request(server).delete(`/api/branches/${betaBranchId}`).set(auth);
    expect([403, 404]).toContain(branchDelete.status);

    const empGet = await request(server).get(`/api/employees/${betaEmployeeId}`).set(auth);
    expect([403, 404]).toContain(empGet.status);

    const empPatch = await request(server)
      .patch(`/api/employees/${betaEmployeeId}`)
      .set(auth)
      .send({ fullName: 'Hack' });
    expect([403, 404]).toContain(empPatch.status);

    const empDelete = await request(server).delete(`/api/employees/${betaEmployeeId}`).set(auth);
    expect([403, 404]).toContain(empDelete.status);

    const itemGet = await request(server).get(`/api/menu-items/${betaItemId}`).set(auth);
    expect([403, 404]).toContain(itemGet.status);

    const itemPatch = await request(server)
      .patch(`/api/menu-items/${betaItemId}`)
      .set(auth)
      .send({ name: 'Hack' });
    expect([403, 404]).toContain(itemPatch.status);

    const itemDelete = await request(server).delete(`/api/menu-items/${betaItemId}`).set(auth);
    expect([403, 404]).toContain(itemDelete.status);

    const prisma = prismaOf(app);
    const still = await prisma.branch.findFirst({ where: { id: betaBranchId } });
    expect(still?.name).not.toBe('Hack');
    const emp = await prisma.employee.findFirst({ where: { id: betaEmployeeId } });
    expect(emp?.fullName).not.toBe('Hack');
    const item = await prisma.menuItem.findFirst({ where: { id: betaItemId } });
    expect(item?.name).not.toBe('Hack');
    expect(item?.isActive).toBe(true);
  });
});
