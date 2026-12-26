import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import compression from 'compression';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/exception.filter';
import { metricsMiddleware } from './common/metrics';

export async function configureApp(app: import('@nestjs/common').INestApplication) {
  app.setGlobalPrefix('api');
  app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], imgSrc: ["'self'", 'data:'], scriptSrc: ["'self'", "'unsafe-inline'"], styleSrc: ["'self'", "'unsafe-inline'"] } }, crossOriginResourcePolicy: { policy: 'same-site' } }));
  app.use(metricsMiddleware);
  app.use(compression()); // gzip JSON/văn bản > 1 KB (Caddy/Next cũng nén; lớp này bảo đảm khi gọi API trực tiếp)
  app.use(cookieParser());
  app.enableCors({ origin: (process.env.CORS_ORIGINS ?? 'http://localhost:3000').split(',').map((s) => s.trim()), credentials: true, exposedHeaders: ['Content-Disposition'] });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: false } }));
  app.useGlobalFilters(new AllExceptionsFilter());
  // Số lớp proxy phía trước API (máy chủ thật: Caddy → web → api = 2). Chuỗi số phải đổi sang số, nếu không Express hiểu là địa chỉ IP.
  const tp = process.env.TRUST_PROXY ?? '1';
  (app.getHttpAdapter().getInstance() as any).set('trust proxy', /^\d+$/.test(tp) ? Number(tp) : tp);
}

async function bootstrap() {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) throw new Error('JWT_SECRET phải được đặt và dài tối thiểu 32 ký tự.');
  if (process.env.WORKER_ONLY === '1') {
    await NestFactory.createApplicationContext(AppModule);
    return;
  }
  const app = await NestFactory.create(AppModule, { bufferLogs: false });
  await configureApp(app);
  // Tài liệu kỹ thuật API liệt kê mọi đường dẫn nên mặc định tắt ở bản chạy thật (cả khi truy cập từ xa qua Cloudflare, không qua Caddy).
  const docs = process.env.NODE_ENV !== 'production' || process.env.SWAGGER === '1';
  if (docs) {
    const doc = SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('TaxFlow API').setDescription('Hệ thống quản lý công việc Kế toán – Thuế đa doanh nghiệp').setVersion('1.0').addBearerAuth().build());
    SwaggerModule.setup('api/docs', app, doc);
  }
  const port = Number(process.env.PORT ?? 4000);
  await app.listen(port, '0.0.0.0');
  console.log(`TaxFlow API: http://localhost:${port}/api${docs ? '  ·  Swagger: /api/docs' : ''}`);
}
if (require.main === module) bootstrap();
