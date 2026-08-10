import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger, ValidationPipe } from '@nestjs/common';
import helmet from 'helmet';
import * as express from 'express';
import { AppModule } from './app.module';
import { stopEmbeddedMongo } from './common/mongo-uri';

async function bootstrap() {
  const logger = new Logger('Bootstrap');

  // 关掉默认 body parser，采集数据单批可能上千条，需要放宽体积上限
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  app.use(express.json({ limit: '64mb' }));
  app.use(express.urlencoded({ limit: '64mb', extended: true }));

  app.use(helmet({ crossOriginResourcePolicy: false, contentSecurityPolicy: false }));

  // 插件 background 与管理后台都是跨域调用
  app.enableCors({
    origin: true,
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Api-Key'],
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  });

  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: false }));

  const port = Number(process.env.PORT || 4000);
  await app.listen(port, '0.0.0.0');
  logger.log(`后端已启动：http://localhost:${port}`);

  const shutdown = async () => {
    await app.close();
    await stopEmbeddedMongo();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap();
