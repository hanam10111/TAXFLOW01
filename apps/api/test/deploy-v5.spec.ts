/** V5 Phase 11 – vận hành production: health/readiness, chỉ số Prometheus có xác thực, báo lỗi 5xx qua webhook (tùy chọn). */
import http from 'http';
import { AddressInfo } from 'net';
import { AllExceptionsFilter } from '../src/common/exception.filter';
import { metrics, renderMetrics, tokenOk } from '../src/common/metrics';
import { Boot, auth, bootApp, createOrg, login } from './helpers';

describe('V5 Phase 11: vận hành production', () => {
  let b: Boot; let admin: string;
  beforeAll(async () => { b = await bootApp(); const o = await createOrg(b); admin = await login(b, o.adminEmail); }, 60_000);
  afterAll(async () => { delete process.env.METRICS_TOKEN; delete process.env.ERROR_WEBHOOK_URL; await b.app.close(); });

  it('/api/health và /api/health/ready không cần đăng nhập, báo DB (Redis không kiểm khi chạy inline)', async () => {
    const h = await b.http().get('/api/health').expect(200); expect(h.body.status).toBe('ok');
    const r = await b.http().get('/api/health/ready').expect(200); expect(r.body).toMatchObject({ status: 'ready', db: 'up' });
  });
  it('/api/health/ready trả 503 khi CSDL không phản hồi', async () => {
    const orig = b.prisma.$queryRaw; (b.prisma as any).$queryRaw = () => Promise.reject(new Error('down'));
    try { const r = await b.http().get('/api/health/ready'); expect(r.status).toBe(503); expect(JSON.stringify(r.body)).toContain('CSDL: down'); expect(JSON.stringify(r.body)).not.toMatch(/postgres|password|\/home\//i); } finally { (b.prisma as any).$queryRaw = orig; }
  });
  it('/api/metrics: tắt (404) khi chưa đặt METRICS_TOKEN; sai token 404; đúng token trả văn bản Prometheus; token đăng nhập thường không dùng được', async () => {
    delete process.env.METRICS_TOKEN; await b.http().get('/api/metrics').expect(404);
    process.env.METRICS_TOKEN = 'token-do-nguoi-van-hanh-dat-123456';
    await b.http().get('/api/metrics').expect(404); await b.http().get('/api/metrics').set('Authorization', 'Bearer sai-token-sai-token-sai-token').expect(404); await b.http().get('/api/metrics').set(auth(admin)).expect(404);
    const ok = await b.http().get('/api/metrics').set('Authorization', `Bearer ${process.env.METRICS_TOKEN}`).expect(200);
    expect(ok.headers['content-type']).toMatch(/text\/plain/);
    expect(ok.text).toMatch(/taxflow_http_requests_total\{status="2xx"\} \d+/); expect(ok.text).toMatch(/taxflow_db_up 1/); expect(ok.text).toMatch(/taxflow_job_failures_24h \d+/); expect(ok.text).toMatch(/process_resident_memory_bytes \d+/);
    expect(ok.text).not.toMatch(/@test\.local|password|secret/i); // chỉ số tổng hợp, không có dữ liệu khách
    expect(tokenOk('Bearer ngan', 'ngan')).toBe(false); // token cấu hình quá ngắn bị coi như chưa cấu hình
  });
  it('bộ đếm: 4xx/5xx được ghi theo nhóm; nhãn route là mẫu route (không chứa ID thật)', async () => {
    metrics.reset(); await b.http().get('/api/companies').set(auth(admin)); await b.http().get('/api/companies/11111111-1111-4111-8111-111111111111').set(auth(admin)); await b.http().get('/api/khong-co-route').set(auth(admin));
    const text = renderMetrics({ dbUp: true, redisUp: null, jobFailures24h: 0, emailPending: 0, emailFailed: 0, orgsActive: 1 });
    expect(text).toMatch(/status="2xx"\} 1/); expect(text).toMatch(/status="4xx"\} 2/);
    expect(text).not.toMatch(/11111111-1111/);
  });
  it('báo lỗi 5xx qua webhook: gửi đúng 1 lần/phút cho cùng lỗi, KHÔNG kèm chuỗi truy vấn; không cấu hình thì không gửi gì', async () => {
    const got: any[] = []; const srv = http.createServer((req, res) => { let d = ''; req.on('data', (c) => (d += c)); req.on('end', () => { got.push(JSON.parse(d)); res.end('ok'); }); });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r)); const port = (srv.address() as AddressInfo).port;
    const call = (msg: string, url = '/api/x?email=bi.mat@khach.vn') => {
      const res: any = { status: () => res, json: () => res }; const host: any = { switchToHttp: () => ({ getResponse: () => res, getRequest: () => ({ method: 'GET', url, originalUrl: url }) }) };
      new AllExceptionsFilter().catch(new Error(msg), host);
    };
    delete process.env.ERROR_WEBHOOK_URL; call('lỗi A'); await new Promise((r) => setTimeout(r, 150)); expect(got).toHaveLength(0);
    process.env.ERROR_WEBHOOK_URL = `http://127.0.0.1:${port}/hook`; const uniqueMsg = 'lỗi B ' + Date.now();
    call(uniqueMsg); call(uniqueMsg); call(uniqueMsg); await new Promise((r) => setTimeout(r, 400));
    expect(got).toHaveLength(1); expect(got[0].text).toContain('GET /api/x'); expect(JSON.stringify(got[0])).not.toMatch(/bi\.mat|khach\.vn/);
    call('lỗi C ' + Date.now()); await new Promise((r) => setTimeout(r, 300)); expect(got).toHaveLength(2); // lỗi khác thì gửi
    srv.close();
  });
});
