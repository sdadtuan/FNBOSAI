import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createApp, login, prismaOf } from './helpers';

describe('POS branch menu pricing and availability', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns branch override price and sold-out status', async () => {
    const prisma = prismaOf(app);
    const alpha = await login(app, 'owner@cafe-alpha.local');
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { code: 'CAFE_ALPHA' } });
    const branchQ1 = await prisma.branch.findFirstOrThrow({
      where: { tenantId: tenant.id, code: 'Q1' },
    });
    const branchQ3 = await prisma.branch.findFirstOrThrow({
      where: { tenantId: tenant.id, code: 'Q3' },
    });
    const firstItem = await prisma.menuItem.findFirstOrThrow({
      where: { tenantId: tenant.id, sku: 'CF-DEN' },
      include: { variants: true },
    });
    const secondItem = await prisma.menuItem.findFirstOrThrow({
      where: { tenantId: tenant.id, sku: 'CF-SUA' },
    });
    const mVariant = firstItem.variants.find((v) => v.name === 'M')!;

    const q1 = await request(app.getHttpServer())
      .get(`/api/pos/branches/${branchQ1.id}/menu`)
      .set({ Authorization: `Bearer ${alpha.accessToken}` })
      .expect(200);

    const q3 = await request(app.getHttpServer())
      .get(`/api/pos/branches/${branchQ3.id}/menu`)
      .set({ Authorization: `Bearer ${alpha.accessToken}` })
      .expect(200);

    const findItem = (body: typeof q1.body, sku: string) => {
      for (const cat of body.categories) {
        const item = cat.items.find((i: { sku: string }) => i.sku === sku);
        if (item) return item;
      }
      return null;
    };

    const q1Den = findItem(q1.body, 'CF-DEN');
    const q3Den = findItem(q3.body, 'CF-DEN');
    expect(q1Den).toBeTruthy();
    expect(q3Den).toBeTruthy();
    expect(q1Den.variants.map((v: { name: string }) => v.name).sort()).toEqual(['L', 'M', 'S']);
    expect(q1Den.optionGroups.map((g: { name: string }) => g.name)).toEqual(
      expect.arrayContaining(['Mức đường', 'Mức đá', 'Topping']),
    );

    const q1M = q1Den.variants.find((v: { name: string }) => v.name === 'M');
    const q3M = q3Den.variants.find((v: { name: string }) => v.name === 'M');
    expect(q1M.price).toBe(mVariant.price);
    expect(q3M.price).toBe(mVariant.price + 5000);

    const q1Sua = findItem(q1.body, 'CF-SUA');
    const q3Sua = findItem(q3.body, 'CF-SUA');
    expect(q1Sua.isAvailable).toBe(true);
    expect(q3Sua.isAvailable).toBe(false);
    expect(secondItem.sku).toBe('CF-SUA');
  });
});
