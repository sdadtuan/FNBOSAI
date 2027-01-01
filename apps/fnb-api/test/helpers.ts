import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { businessDate } from '../src/common/business-day';
import { PrismaService } from '../src/prisma/prisma.service';

/** Kỳ kế toán YYYY-MM theo timezone/cutoff chi nhánh (app dùng Asia/Ho_Chi_Minh, không UTC). */
export function accountingPeriodFromDate(
  date: Date,
  timeZone = 'Asia/Ho_Chi_Minh',
  cutoff = '00:00',
) {
  return businessDate(date, timeZone, cutoff).slice(0, 7);
}

export function previousAccountingPeriod(period: string) {
  const [year, month] = period.split('-').map(Number);
  if (month === 1) return `${year - 1}-12`;
  return `${year}-${String(month - 1).padStart(2, '0')}`;
}

export async function createApp(): Promise<INestApplication> {
  if (!process.env.DATABASE_URL) {
    process.env.DATABASE_URL =
      'postgresql://fnbosai:fnbosai_dev@localhost:5434/fnbosai_dev?schema=public';
  }
  if (!process.env.JWT_SECRET) {
    process.env.JWT_SECRET = 'change-me-fnbosai-jwt-dev-only';
  }
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app = moduleRef.createNestApplication();
  app.setGlobalPrefix('api');
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: false }),
  );
  const { DecimalInterceptor } = await import('../src/common/decimal.interceptor');
  app.useGlobalInterceptors(new DecimalInterceptor());
  if (!process.env.PRINT_SIMULATOR) process.env.PRINT_SIMULATOR = '1';
  if (!process.env.PRINT_BRIDGE_TOKEN) process.env.PRINT_BRIDGE_TOKEN = 'test-print-bridge-token';
  if (!process.env.NODE_ENV) process.env.NODE_ENV = 'test';
  await app.init();
  await app.get(PrismaService).authRateLimit.deleteMany();
  return app;
}

export async function login(app: INestApplication, email: string, password = 'Owner@123') {
  const request = (await import('supertest')).default;
  const tenantCode = email.includes('tea-beta') ? 'TEA_BETA' : 'CAFE_ALPHA';
  const res = await request(app.getHttpServer())
    .post('/api/auth/login')
    .send({ email, password, tenantCode })
    .expect(201);
  return res.body as {
    accessToken: string;
    user: { tenantId: string; tenantCode: string; branchIds: string[]; id: string };
  };
}

export function prismaOf(app: INestApplication) {
  return app.get(PrismaService);
}

/** Removes dine-in / KDS rows that reference orders before bulk order deletes in e2e cleanup. */
export async function purgeOrdersForTenant(prisma: PrismaService, tenantId: string) {
  await prisma.kitchenTicketLine.deleteMany({ where: { tenantId } });
  await prisma.kitchenTicket.deleteMany({ where: { tenantId } });
  await prisma.kitchenSendBatch.deleteMany({ where: { tenantId } });
  await prisma.tip.deleteMany({ where: { tenantId } });
  await prisma.tableSession.deleteMany({ where: { tenantId } });
  await prisma.printJob.deleteMany({ where: { tenantId } });
  await prisma.offlinePriceMismatch.deleteMany({ where: { tenantId } });
  await prisma.orderVoidRefund.deleteMany({ where: { tenantId } });
  await prisma.payment.deleteMany({ where: { tenantId } });
  await prisma.order.updateMany({
    where: { tenantId },
    data: { parentOrderId: null, mergedIntoOrderId: null, tableId: null },
  });
  await prisma.order.deleteMany({ where: { tenantId } });
}

export async function registerPosDevice(
  app: INestApplication,
  branchId: string,
  name = 'POS test',
  email = 'owner@cafe-alpha.local',
) {
  const request = (await import('supertest')).default;
  const token = (await login(app, email)).accessToken;
  const res = await request(app.getHttpServer())
    .post('/api/pos/devices')
    .set({ Authorization: `Bearer ${token}` })
    .send({ branchId, name })
    .expect(201);
  return {
    deviceId: (res.body.deviceId || res.body.id) as string,
    deviceToken: (res.body.deviceToken || res.body.token) as string,
  };
}
