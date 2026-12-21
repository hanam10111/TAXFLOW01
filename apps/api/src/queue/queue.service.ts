import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Job, Queue, Worker } from 'bullmq';
import IORedis from 'ioredis';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/** Công việc chạy rất dày: chỉ ghi nhật ký khi LỖI (tránh phình bảng job_runs). */
const QUIET_OK = new Set(['email-flush']);

type Handler = (data: any) => Promise<unknown>;

/**
 * Hàng đợi BullMQ. QUEUE_DISABLED=1 → chạy handler trực tiếp (inline) – dùng cho test/triển khai nhỏ không có Redis.
 * DISABLE_WORKERS=1 → process này chỉ đẩy job, không xử lý (tách API / worker).
 */
@Injectable()
export class QueueService implements OnApplicationBootstrap, OnModuleDestroy {
  private log = new Logger('Queue');
  private handlers = new Map<string, Handler>();
  private schedules: { name: string; pattern: string; tz?: string }[] = [];
  private queue?: Queue;
  private worker?: Worker;
  private conn?: IORedis;
  readonly inline = process.env.QUEUE_DISABLED === '1';
  constructor(private prisma: PrismaService) {}

  /** Redis (hàng đợi) có phản hồi không — dùng cho /health/ready và /metrics. */
  async ping(): Promise<boolean> { try { return (await Promise.race([this.conn?.ping(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 2000))])) === 'PONG'; } catch { return false; } }

  /** Chạy handler và ghi nhật ký (job_runs: thời lượng, lỗi, kết quả tổng hợp). Lỗi ghi nhật ký không làm hỏng công việc. */
  private async tracked(name: string, fn: () => Promise<unknown>) {
    const startedAt = new Date();
    try {
      const res = await fn();
      if (!QUIET_OK.has(name)) await this.record(name, 'DONE', startedAt, undefined, res);
      return res;
    } catch (e) {
      await this.record(name, 'FAILED', startedAt, e instanceof Error ? e.message : String(e));
      throw e;
    }
  }
  private async record(name: string, status: 'DONE' | 'FAILED', startedAt: Date, error?: string, result?: unknown) {
    try {
      const finishedAt = new Date();
      let r: Prisma.InputJsonValue | undefined;
      if (result && typeof result === 'object') { const j = JSON.stringify(result); if (j.length <= 1000) r = JSON.parse(j); }
      await this.prisma.jobRun.create({ data: { name, status, startedAt, finishedAt, durationMs: finishedAt.getTime() - startedAt.getTime(), error: error?.slice(0, 500), result: r } });
    } catch (e) { this.log.warn(`Không ghi được nhật ký công việc ${name}: ${e instanceof Error ? e.message : e}`); }
  }
  /** Danh sách lịch chạy đã đăng ký (tên + biểu thức cron) cho trang quản trị. */
  listSchedules() { return this.schedules.map((s) => ({ name: s.name, pattern: s.pattern, tz: s.tz })); }
  hasHandler(name: string) { return this.handlers.has(name); }

  register(name: string, fn: Handler) { this.handlers.set(name, fn); }
  schedule(name: string, pattern: string, tz = 'Asia/Ho_Chi_Minh') { this.schedules.push({ name, pattern, tz }); }

  async onApplicationBootstrap() {
    if (this.inline) return;
    this.conn = new IORedis(process.env.REDIS_URL ?? 'redis://localhost:6379', { maxRetriesPerRequest: null });
    this.queue = new Queue('taxflow', { connection: this.conn, defaultJobOptions: { attempts: 3, backoff: { type: 'exponential', delay: 5000 }, removeOnComplete: 500, removeOnFail: 1000 } });
    if (process.env.DISABLE_WORKERS !== '1') {
      this.worker = new Worker('taxflow', async (job: Job) => {
        const h = this.handlers.get(job.name);
        if (!h) throw new Error(`Không có handler cho job ${job.name}`);
        return this.tracked(job.name, () => h(job.data));
      }, { connection: this.conn, concurrency: 4 });
      this.worker.on('failed', (job, err) => this.log.error(`Job ${job?.name} lỗi: ${err.message}`));
      for (const s of this.schedules) {
        await this.queue.upsertJobScheduler(`sched:${s.name}`, { pattern: s.pattern, tz: s.tz }, { name: s.name, data: {} });
      }
    }
  }
  async onModuleDestroy() { await this.worker?.close(); await this.queue?.close(); this.conn?.disconnect(); }

  async add(name: string, data: any = {}, opts: { delay?: number; jobId?: string } = {}) {
    if (this.inline || !this.queue) {
      const h = this.handlers.get(name);
      if (h) await this.tracked(name, () => h(data));
      return;
    }
    await this.queue.add(name, data, opts);
  }
}
