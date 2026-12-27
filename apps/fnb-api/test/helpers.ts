import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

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
  await app.init();
  return app;
}

export async function login(app: INestApplication, email: string, password = 'Owner@123') {
  const request = (await import('supertest')).default;
  const res = await request(app.getHttpServer())
    .post('/api/auth/login')
    .send({ email, password })
    .expect(201);
  return res.body as {
    accessToken: string;
    user: { tenantId: string; tenantCode: string; branchIds: string[]; id: string };
  };
}

export function prismaOf(app: INestApplication) {
  return app.get(PrismaService);
}
