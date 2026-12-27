import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createApp, login, prismaOf } from './helpers';

describe('Step 1 remaining RBAC and tenant attach rules', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('cashier cannot create/edit employees, change roles, or change prices', async () => {
    const prisma = prismaOf(app);
    const cashier = await login(app, 'thungan@cafe-alpha.local');
    const auth = { Authorization: `Bearer ${cashier.accessToken}` };
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    const employee = await prisma.employee.findFirstOrThrow({
      where: { tenantId: tenant.id, email: 'barista@cafe-alpha.local' },
    });
    const item = await prisma.menuItem.findFirstOrThrow({
      where: { tenantId: tenant.id, sku: 'CF-DEN' },
    });
    const branch = await prisma.branch.findFirstOrThrow({
      where: { tenantId: tenant.id, code: 'Q1' },
    });

    const createEmp = await request(app.getHttpServer()).post('/api/employees').set(auth).send({
      fullName: 'Hack',
      email: 'hack@cafe-alpha.local',
      password: 'Owner@123',
      pin: '333333',
      roleCode: 'CASHIER',
      branchIds: [branch.id],
    });
    expect(createEmp.status).toBe(403);

    const patchEmp = await request(app.getHttpServer())
      .patch(`/api/employees/${employee.id}`)
      .set(auth)
      .send({ fullName: 'Hack' });
    expect(patchEmp.status).toBe(403);

    const role = await request(app.getHttpServer())
      .patch(`/api/employees/${employee.id}/role`)
      .set(auth)
      .send({ roleCode: 'BRANCH_MANAGER' });
    expect(role.status).toBe(403);

    const price = await request(app.getHttpServer()).put('/api/branch-item-prices').set(auth).send({
      branchId: branch.id,
      menuItemId: item.id,
      price: 1,
      isAvailable: true,
    });
    expect(price.status).toBe(403);

    const still = await prisma.employee.findFirstOrThrow({ where: { id: employee.id } });
    expect(still.fullName).not.toBe('Hack');
    expect(still.roleCode).toBe('BARISTA');
  });

  it('employee cannot access a branch they are not assigned to', async () => {
    const prisma = prismaOf(app);
    const cashier = await login(app, 'thungan@cafe-alpha.local');
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    const q3 = await prisma.branch.findFirstOrThrow({
      where: { tenantId: tenant.id, code: 'Q3' },
    });
    const res = await request(app.getHttpServer())
      .get(`/api/pos/branches/${q3.id}/menu`)
      .set({ Authorization: `Bearer ${cashier.accessToken}` });
    expect([403, 404]).toContain(res.status);
  });

  it('cannot attach another tenant item, size, option, or printer into own data', async () => {
    const prisma = prismaOf(app);
    const alpha = await login(app, 'owner@cafe-alpha.local');
    const auth = { Authorization: `Bearer ${alpha.accessToken}` };
    const beta = await prisma.tenant.findUniqueOrThrow({ where: { code: 'TEA_BETA' } });
    const betaItem = await prisma.menuItem.findFirstOrThrow({
      where: { tenantId: beta.id },
      include: { variants: true },
    });
    const betaGroup = await prisma.optionGroup.findFirstOrThrow({ where: { tenantId: beta.id } });
    const betaBranch = await prisma.branch.findFirstOrThrow({ where: { tenantId: beta.id } });
    const betaCategory = await prisma.category.findFirstOrThrow({ where: { tenantId: beta.id } });
    const alphaBranch = await prisma.branch.findFirstOrThrow({
      where: { tenantId: alpha.user.tenantId, code: 'Q1' },
    });
    const alphaItem = await prisma.menuItem.findFirstOrThrow({
      where: { tenantId: alpha.user.tenantId, sku: 'CF-DEN' },
    });
    const alphaCategory = await prisma.category.findFirstOrThrow({
      where: { tenantId: alpha.user.tenantId },
    });

    const createWithBetaCat = await request(app.getHttpServer()).post('/api/menu-items').set(auth).send({
      categoryId: betaCategory.id,
      sku: 'HACK-1',
      name: 'Hack',
      basePrice: 1000,
      variants: [{ name: 'M', price: 1000 }],
    });
    expect([400, 404]).toContain(createWithBetaCat.status);

    const createWithBetaGroup = await request(app.getHttpServer()).post('/api/menu-items').set(auth).send({
      categoryId: alphaCategory.id,
      sku: 'HACK-2',
      name: 'Hack 2',
      basePrice: 1000,
      variants: [{ name: 'M', price: 1000 }],
      optionGroupIds: [betaGroup.id],
    });
    expect([400, 404]).toContain(createWithBetaGroup.status);

    const attachGroup = await request(app.getHttpServer())
      .patch(`/api/menu-items/${alphaItem.id}`)
      .set(auth)
      .send({ optionGroupIds: [betaGroup.id] });
    expect([400, 404]).toContain(attachGroup.status);

    const priceBetaItem = await request(app.getHttpServer()).put('/api/branch-item-prices').set(auth).send({
      branchId: alphaBranch.id,
      menuItemId: betaItem.id,
      variantId: betaItem.variants[0]?.id,
      price: 1000,
      isAvailable: true,
    });
    expect([400, 404]).toContain(priceBetaItem.status);

    const printer = await request(app.getHttpServer()).post('/api/printers').set(auth).send({
      branchId: betaBranch.id,
      name: 'Hack printer',
      type: 'RECEIPT',
      connectionType: 'LAN',
      hostOrPath: '127.0.0.1',
      port: 9100,
    });
    expect([403, 404]).toContain(printer.status);
  });

  it('tenant cannot self-grant SUPER_ADMIN', async () => {
    const prisma = prismaOf(app);
    const owner = await login(app, 'owner@cafe-alpha.local');
    const auth = { Authorization: `Bearer ${owner.accessToken}` };
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    const branch = await prisma.branch.findFirstOrThrow({
      where: { tenantId: tenant.id, code: 'Q1' },
    });
    const cashier = await prisma.employee.findFirstOrThrow({
      where: { tenantId: tenant.id, email: 'thungan@cafe-alpha.local' },
    });

    const create = await request(app.getHttpServer()).post('/api/employees').set(auth).send({
      fullName: 'Fake Super',
      email: 'fake-super@cafe-alpha.local',
      password: 'Owner@123',
      pin: '999999',
      roleCode: 'SUPER_ADMIN',
      branchIds: [branch.id],
    });
    expect(create.status).toBe(403);

    const change = await request(app.getHttpServer())
      .patch(`/api/employees/${cashier.id}/role`)
      .set(auth)
      .send({ roleCode: 'SUPER_ADMIN' });
    expect(change.status).toBe(403);

    const still = await prisma.employee.findFirstOrThrow({ where: { id: cashier.id } });
    expect(still.roleCode).toBe('CASHIER');
    const fake = await prisma.employee.findFirst({
      where: { tenantId: tenant.id, email: 'fake-super@cafe-alpha.local' },
    });
    expect(fake).toBeNull();
  });
});
