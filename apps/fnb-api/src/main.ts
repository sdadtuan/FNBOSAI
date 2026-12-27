import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix('api');
  const allowed = (process.env.CORS_ORIGIN || 'http://localhost:3200')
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
  const port = Number(process.env.PORT || 4100);
  await app.listen(port);
}

bootstrap();
