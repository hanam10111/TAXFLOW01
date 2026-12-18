import { auth, bootApp, Boot, createCompany, createOrg, createStaff, ensurePeriod, login, taskType } from './helpers';
import { addDays, todayIn } from '@taxflow/shared';

describe('Trợ lý AI (rule-based, dữ liệu thật)', () => {
  let b: Boot; let orgId: string; let admin: string; let nv: { id: string; token: string };
  const today = todayIn('Asia/Ho_Chi_Minh'); let secret: any; let mine: any;
  beforeAll(async () => {
    b = await bootApp(); const o = await createOrg(b); orgId = o.org.id; admin = await login(b, o.adminEmail); nv = await createStaff(b, orgId, admin, 'STAFF');
    const tt = await taskType(b, orgId); const per = await ensurePeriod(b, admin, 'MONTH', 2026, 10);
    mine = await createCompany(b, admin, { name: 'Công ty Hoa Sen', members: [{ userId: nv.id, memberRole: 'PRIMARY' }] }); secret = await createCompany(b, admin, { name: 'Công ty Bí Mật' });
    const mk = (c: string, title: string, a?: string) => b.http().post('/api/tasks').set(auth(admin)).send({ title, companyId: c, periodId: per.id, taskTypeId: tt.id, deadline: addDays(today, 20), assigneeId: a }).expect(201).then((r) => r.body);
    const t1 = await mk(mine.id, 'Tờ khai Hoa Sen', nv.id); const t2 = await mk(secret.id, 'Tờ khai Bí Mật');
    await b.prisma.$executeRawUnsafe(`UPDATE tasks SET deadline=$1::date, "assignedDate"=$2::date WHERE id=ANY($3::uuid[])`, addDays(today, -3), addDays(today, -20), [t1.id, t2.id]);
  });
  afterAll(async () => { await b.app.close(); });
  const ask = (t: string, q: string) => b.http().post('/api/assistant/ask').set(auth(t)).send({ question: q }).expect(201).then((r) => r.body);

  it('trả lời bằng dữ liệu thật và tôn trọng phạm vi quyền', async () => {
    const a = await ask(admin, 'Việc nào đang quá hạn?'); expect(a.intent).toBe('overdue'); expect(a.items.length).toBe(2); expect(a.answer).toContain('2');
    const s = await ask(nv.token, 'việc nào quá hạn'); expect(s.items.length).toBe(1); expect(JSON.stringify(s)).not.toContain('Bí Mật');
    expect((await ask(nv.token, 'Hôm nay tôi cần làm gì?')).intent).toBe('today');
    expect((await ask(admin, 'Hồ sơ nào đang thiếu?')).intent).toBe('missing_docs');
    expect((await ask(admin, 'Doanh nghiệp nào đang rủi ro?')).intent).toBe('risk');
    const c = await ask(nv.token, 'Tình hình công ty Hoa Sen thế nào?'); expect(c.intent).toBe('company'); expect(c.items[0].id).toBe(mine.id);
    const hidden = await ask(nv.token, 'công ty bí mật'); expect(hidden.intent).toBe('unknown'); // không lộ DN ngoài phạm vi
  });
  it('không bịa: câu hỏi lạ bị từ chối rõ ràng; quyền & validate', async () => {
    const u = await ask(admin, 'thời tiết hôm qua ở Hà Nội'); expect(u.intent).toBe('unknown'); expect(u.items).toEqual([]);
    expect((await ask(nv.token, 'ai đang quá tải')).intent).toBe('forbidden');
    await b.http().post('/api/assistant/ask').set(auth(admin)).send({ question: 'a' }).expect(400);
    await b.http().post('/api/assistant/ask').send({ question: 'quá hạn' }).expect(401);
  });
});
