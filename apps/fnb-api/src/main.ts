import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { DecimalInterceptor } from './common/decimal.interceptor';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix('api');
  const allowed = (process.env.CORS_ORIGIN || 'http://localhost:3201,http://127.0.0.1:3201')
    .split(',')
    .map((s) => s.trim());
  app.enableCors({
    origin: allowed,
    credentials: true,
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: false,
    }),
  );
  app.useGlobalInterceptors(new DecimalInterceptor());
  const port = Number(process.env.PORT || 4100);
  await app.listen(port);
}

bootstrap();
