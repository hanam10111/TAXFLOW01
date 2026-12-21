import { Controller, Get, Headers, HttpCode, NotFoundException, Header, ServiceUnavailableException } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from './common/decorators';
import { PrismaService } from './prisma/prisma.service';
import { QueueService } from './queue/queue.service';
import { renderMetrics, tokenOk } from './common/metrics';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private prisma: PrismaService, private queue: QueueService) {}
  /** Liveness: tiến trình còn sống và nói chuyện được với CSDL (Docker HEALTHCHECK, Caddy, script cập nhật dùng). */
  @Public() @Get() async health() {
    await this.prisma.$queryRaw`SELECT 1`;
    return { status: 'ok', time: new Date().toISOString() };
  }
  /** Readiness: CSDL + Redis (hàng đợi) đều sẵn sàng; thiếu một thành phần trả 503 và nói rõ thành phần nào. */
  @Public() @Get('ready') async ready() {
    const db = await this.prisma.$queryRaw`SELECT 1`.then(() => true, () => false);
    const redis = this.queue.inline ? null : await this.queue.ping();
    const body = { status: db && redis !== false ? 'ready' : 'degraded', db: db ? 'up' : 'down', ...(redis === null ? {} : { redis: redis ? 'up' : 'down' }), time: new Date().toISOString() };
    if (body.status !== 'ready') throw new ServiceUnavailableException({ message: `Chưa sẵn sàng – CSDL: ${body.db}${redis === null ? '' : `, Redis: ${body.redis}`}`, ...body });
    return body;
  }
}

/** Chỉ số cho Prometheus/Grafana. Bắt buộc `Authorization: Bearer <METRICS_TOKEN>`; chưa đặt METRICS_TOKEN (≥16 ký tự) thì endpoint không tồn tại (404). */
@ApiTags('health')
@Controller('metrics')
export class MetricsController {
  constructor(private prisma: PrismaService, private queue: QueueService) {}
  @Public() @Get() @HttpCode(200) @Header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8') async metrics(@Headers('authorization') authz?: string) {
    if (!tokenOk(authz, process.env.METRICS_TOKEN)) throw new NotFoundException();
    const since = new Date(Date.now() - 86_400_000);
    const [dbUp, redis, failures, pending, failed, orgs] = await Promise.all([
      this.prisma.$queryRaw`SELECT 1`.then(() => true, () => false), this.queue.inline ? Promise.resolve(null) : this.queue.ping(),
      this.prisma.jobRun.count({ where: { status: 'FAILED', createdAt: { gte: since } } }).catch(() => 0),
      this.prisma.emailOutbox.count({ where: { status: 'PENDING' } }).catch(() => 0), this.prisma.emailOutbox.count({ where: { status: 'FAILED' } }).catch(() => 0),
      this.prisma.organization.count({ where: { deletedAt: null, status: 'ACTIVE' } }).catch(() => 0),
    ]);
    return renderMetrics({ dbUp, redisUp: redis, jobFailures24h: failures, emailPending: pending, emailFailed: failed, orgsActive: orgs });
  }
}
