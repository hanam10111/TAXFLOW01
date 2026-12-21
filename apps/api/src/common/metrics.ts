import { timingSafeEqual } from 'crypto';
import type { NextFunction, Request, Response } from 'express';

/**
 * Bộ đếm yêu cầu HTTP trong bộ nhớ (không thêm thư viện) + báo lỗi 5xx qua webhook tùy chọn.
 * Mỗi tiến trình API có bộ đếm riêng; reset khi khởi động lại (Prometheus xử lý counter reset bình thường).
 */
class Metrics {
  readonly startedAt = Date.now();
  private byClass: Record<string, number> = {};
  private err5xx = new Map<string, number>();
  durationSum = 0; durationCount = 0;
  observe(route: string, status: number, ms: number) {
    const c = `${Math.floor(status / 100)}xx`; this.byClass[c] = (this.byClass[c] ?? 0) + 1;
    this.durationSum += ms / 1000; this.durationCount++;
    if (status >= 500) { if (this.err5xx.size < 200 || this.err5xx.has(route)) this.err5xx.set(route, (this.err5xx.get(route) ?? 0) + 1); }
  }
  classes() { return this.byClass; }
  errors() { return this.err5xx; }
  reset() { this.byClass = {}; this.err5xx.clear(); this.durationSum = 0; this.durationCount = 0; }
}
export const metrics = new Metrics();

/** Middleware đo thời gian + mã trạng thái. Nhãn route lấy từ mẫu route của Express (thấp cardinality, không chứa ID thật). */
export function metricsMiddleware(req: Request, res: Response, next: NextFunction) {
  const t0 = process.hrtime.bigint();
  res.on('finish', () => { metrics.observe(`${req.method} ${req.baseUrl ?? ''}${req.route?.path ?? 'khong-khop-route'}`, res.statusCode, Number(process.hrtime.bigint() - t0) / 1e6); });
  next();
}

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ');
export function renderMetrics(extra: { dbUp: boolean; redisUp: boolean | null; jobFailures24h: number; emailPending: number; emailFailed: number; orgsActive: number }) {
  const L: string[] = []; const g = (name: string, help: string, type: 'gauge' | 'counter', lines: string[]) => { L.push(`# HELP ${name} ${help}`, `# TYPE ${name} ${type}`, ...lines); };
  g('taxflow_http_requests_total', 'Số yêu cầu HTTP theo nhóm mã trạng thái', 'counter', Object.entries(metrics.classes()).map(([c, n]) => `taxflow_http_requests_total{status="${c}"} ${n}`));
  g('taxflow_http_request_duration_seconds_sum', 'Tổng thời gian xử lý yêu cầu (giây)', 'counter', [`taxflow_http_request_duration_seconds_sum ${metrics.durationSum.toFixed(3)}`]);
  g('taxflow_http_request_duration_seconds_count', 'Số yêu cầu đã đo thời gian', 'counter', [`taxflow_http_request_duration_seconds_count ${metrics.durationCount}`]);
  g('taxflow_http_5xx_total', 'Số lỗi 5xx theo route', 'counter', [...metrics.errors()].map(([r, n]) => `taxflow_http_5xx_total{route="${esc(r)}"} ${n}`));
  const m = process.memoryUsage();
  g('process_resident_memory_bytes', 'Bộ nhớ RSS của tiến trình', 'gauge', [`process_resident_memory_bytes ${m.rss}`]);
  g('nodejs_heap_used_bytes', 'Heap đang dùng', 'gauge', [`nodejs_heap_used_bytes ${m.heapUsed}`]);
  g('process_uptime_seconds', 'Thời gian chạy của tiến trình', 'gauge', [`process_uptime_seconds ${Math.round((Date.now() - metrics.startedAt) / 1000)}`]);
  g('taxflow_db_up', 'Kết nối Postgres (1 = tốt)', 'gauge', [`taxflow_db_up ${extra.dbUp ? 1 : 0}`]);
  if (extra.redisUp !== null) g('taxflow_redis_up', 'Kết nối Redis (1 = tốt)', 'gauge', [`taxflow_redis_up ${extra.redisUp ? 1 : 0}`]);
  g('taxflow_job_failures_24h', 'Số lần job nền lỗi trong 24 giờ qua', 'gauge', [`taxflow_job_failures_24h ${extra.jobFailures24h}`]);
  g('taxflow_email_outbox', 'Email trong hộp thư đi theo trạng thái', 'gauge', [`taxflow_email_outbox{status="pending"} ${extra.emailPending}`, `taxflow_email_outbox{status="failed"} ${extra.emailFailed}`]);
  g('taxflow_organizations_active', 'Số tổ chức đang hoạt động', 'gauge', [`taxflow_organizations_active ${extra.orgsActive}`]);
  return L.join('\n') + '\n';
}

export function tokenOk(header: string | undefined, expected: string | undefined) {
  if (!expected || expected.length < 16) return false; // chưa cấu hình (hoặc quá ngắn) → tắt hẳn endpoint
  const got = (header ?? '').replace(/^Bearer\s+/i, '');
  const a = Buffer.from(got), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

// ───────── Báo lỗi 5xx qua webhook (tùy chọn: ERROR_WEBHOOK_URL; mặc định TẮT, không gửi gì ra ngoài) ─────────
const lastSent = new Map<string, number>();
export function reportError(info: { requestId: string; method: string; url: string; message: string; stack?: string }) {
  const url = process.env.ERROR_WEBHOOK_URL; if (!url) return;
  const key = `${info.method} ${info.url.split('?')[0]} ${info.message}`.slice(0, 200); const now = Date.now();
  if (now - (lastSent.get(key) ?? 0) < 60_000) return; // cùng một lỗi tối đa 1 lần/phút
  lastSent.set(key, now); if (lastSent.size > 500) lastSent.clear();
  const text = `[TaxFlow] Lỗi 5xx ${info.method} ${info.url.split('?')[0]} – ${info.message} (requestId ${info.requestId})`;
  // Không gửi chuỗi truy vấn (có thể chứa dữ liệu khách) và không gửi nội dung yêu cầu.
  const body = JSON.stringify({ text, content: text, requestId: info.requestId, time: new Date().toISOString(), stack: (info.stack ?? '').split('\n').slice(0, 6).join('\n') });
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: AbortSignal.timeout(3000) }).catch(() => undefined);
}
