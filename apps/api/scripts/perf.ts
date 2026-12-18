/**
 * Kiểm tra tải: 500 doanh nghiệp, ~100.000 công việc. CHỈ chạy trên DB test (taxflow_test).
 *   DATABASE_URL=postgresql://.../taxflow_test QUEUE_DISABLED=1 npx ts-node scripts/perf.ts
 */
import { bootApp, createOrg, login, auth, PASSWORD } from '../test/helpers';

const lap = async (name: string, fn: () => Promise<any>, budgetMs: number) => {
  const t = Date.now(); const r = await fn(); const ms = Date.now() - t;
  console.log(`${ms <= budgetMs ? 'OK  ' : 'SLOW'} ${String(ms).padStart(5)}ms (budget ${budgetMs})  ${name}`);
  return { ms, r };
};

(async () => {
  if (!/_test\b/.test(process.env.DATABASE_URL ?? '')) throw new Error('Từ chối chạy: DATABASE_URL không phải DB test.');
  const b = await bootApp(); const o = await createOrg(b); const org = o.org.id;
  const admin = await login(b, o.adminEmail);
  const roleId = (await b.prisma.role.findFirstOrThrow({ where: { organizationId: org, key: 'STAFF' } })).id;
  const pw = (await b.prisma.user.findFirstOrThrow({ where: { organizationId: org } })).passwordHash;

  console.log('Nạp dữ liệu…'); const t0 = Date.now();
  await b.prisma.$executeRawUnsafe(`INSERT INTO users (id,"organizationId","roleId",email,"fullName","passwordHash",status,"userType","updatedAt") SELECT gen_random_uuid(),$1::uuid,$2::uuid,'perf'||g||'@'||left($1,6)||'.perf.local','Nhân viên '||g,$3,'ACTIVE','STAFF',now() FROM generate_series(1,30) g`, org, roleId, pw);
  await b.prisma.$executeRawUnsafe(`INSERT INTO companies (id,"organizationId",code,name,"taxCode",status,"updatedAt") SELECT gen_random_uuid(),$1::uuid,'DN-'||lpad(g::text,5,'0'),'Công ty Perf '||g,lpad((1000000000+g)::text,10,'0'),'ACTIVE',now() FROM generate_series(1,500) g`, org);
  await b.prisma.$executeRawUnsafe(`INSERT INTO company_members (id,"organizationId","companyId","userId","memberRole") SELECT gen_random_uuid(),$1::uuid,c.id,u.id,'PRIMARY' FROM (SELECT id,row_number() over (order by code) rn FROM companies WHERE "organizationId"=$1::uuid) c JOIN (SELECT id,row_number() over (order by email) rn FROM users WHERE "organizationId"=$1::uuid AND email LIKE 'perf%') u ON u.rn = ((c.rn-1) % 30)+1`, org).catch((e) => console.log('company_members:', e.message.slice(0, 120)));
  for (const [y, m] of [[2025, 11], [2025, 12], ...Array.from({ length: 12 }, (_, i) => [2026, i + 1])]) await b.prisma.$executeRawUnsafe(`INSERT INTO tax_periods (id,"organizationId",type,year,index,label,"startDate","endDate") VALUES (gen_random_uuid(),$1::uuid,'MONTH',$3::int,$2::int,'Tháng '||$2::int||'/'||$3::int,make_date($3::int,$2::int,1),(make_date($3::int,$2::int,1)+interval '1 month - 1 day')::date) ON CONFLICT DO NOTHING`, org, m, y);
  await b.prisma.$executeRawUnsafe(`
    INSERT INTO tasks (id,"organizationId",code,title,"companyId","periodId","taskTypeId","assigneeId",deadline,"assignedDate",status,priority,"updatedAt")
    SELECT gen_random_uuid(),$1::uuid,'CV-'||lpad(row_number() over ()::text,7,'0'),tt.name||' - '||p.label,c.id,p.id,tt.id,
      (SELECT "userId" FROM company_members cm WHERE cm."companyId"=c.id LIMIT 1),
      (p."endDate" + 20), p."startDate",
      (ARRAY['NOT_STARTED','IN_PROGRESS','WAITING_DOCS','WAITING_REVIEW','COMPLETED','COMPLETED','COMPLETED'])[1+floor(random()*7)::int]::"TaskStatus",'NORMAL',now()
    FROM companies c CROSS JOIN tax_periods p CROSS JOIN task_types tt
    WHERE c."organizationId"=$1::uuid AND p."organizationId"=$1::uuid AND tt."organizationId"=$1::uuid`, org);
  await b.prisma.$executeRawUnsafe(`INSERT INTO task_required_documents (id,"taskId","categoryId",label,"isMandatory") SELECT gen_random_uuid(),t.id,d."categoryId",d.label,d."isMandatory" FROM tasks t JOIN task_type_required_docs d ON d."taskTypeId"=t."taskTypeId" WHERE t."organizationId"=$1::uuid`, org);
  await b.prisma.$executeRawUnsafe('ANALYZE');
  const [nc, nt] = [await b.prisma.company.count({ where: { organizationId: org } }), await b.prisma.task.count({ where: { organizationId: org } })];
  console.log(`Đã nạp ${nc} doanh nghiệp, ${nt} công việc trong ${((Date.now() - t0) / 1000).toFixed(1)}s\n`);

  const g = (path: string, token = admin) => b.http().get(path).set(auth(token)).expect(200);
  const per = (await b.prisma.taxPeriod.findFirstOrThrow({ where: { organizationId: org, index: 9 } })).id;
  const c1 = await b.prisma.company.findFirstOrThrow({ where: { organizationId: org, code: 'DN-00007' } });
  const gtgt = (await b.prisma.taskType.findFirstOrThrow({ where: { organizationId: org, code: 'GTGT_THANG' } })).id;
  const staff = await b.http().post('/api/auth/login').send({ email: `perf1@${org.slice(0, 6)}.perf.local`, password: PASSWORD });

  let slow = 0; const run = async (n: string, f: () => Promise<any>, bud: number) => { const x = await lap(n, f, bud); if (x.ms > bud) slow++; return x.r; };
  await run('GET /companies (trang 1, 50 dòng)', () => g('/api/companies?pageSize=50'), 800);
  await run('GET /companies?q=perf 123 (tìm kiếm)', () => g('/api/companies?q=perf%20123'), 800);
  const f = await run('LỌC: DN + Tháng 9 + GTGT + chưa hoàn thành', () => g(`/api/tasks?companyId=${c1.id}&periodIds=${per}&taskTypeId=${gtgt}&status=OPEN`), 800);
  console.log(`      → ${f.body.total} kết quả; tất cả chưa hoàn thành & đúng DN/kỳ/loại: ${f.body.items.every((t: any) => !['COMPLETED', 'LOCKED', 'CANCELLED'].includes(t.status) && t.company.id === c1.id)}`);
  const truth = Number((await b.prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) n FROM tasks WHERE "organizationId"=$1::uuid AND "companyId"=$2::uuid AND "periodId"=$3::uuid AND "taskTypeId"=$4::uuid AND status NOT IN ('COMPLETED','LOCKED','CANCELLED') AND "deletedAt" IS NULL`, org, c1.id, per, gtgt))[0].n);
  console.log(`      → đối chiếu SQL: kỳ vọng ${truth}, API trả ${f.body.total}: ${truth === f.body.total ? 'KHỚP' : 'SAI!'}`);
  const all = await run('LỌC rộng: Tháng 9 + GTGT + chưa hoàn thành (toàn bộ DN)', () => g(`/api/tasks?periodIds=${per}&taskTypeId=${gtgt}&status=OPEN&pageSize=100`), 1000);
  const truthAll = Number((await b.prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) n FROM tasks WHERE "organizationId"=$1::uuid AND "periodId"=$2::uuid AND "taskTypeId"=$3::uuid AND status NOT IN ('COMPLETED','LOCKED','CANCELLED') AND "deletedAt" IS NULL`, org, per, gtgt))[0].n);
  console.log(`      → đối chiếu SQL: kỳ vọng ${truthAll}, API trả ${all.body.total}: ${truthAll === all.body.total ? 'KHỚP' : 'SAI!'}`);
  await run('GET /tasks (trang 1, sắp theo deadline)', () => g('/api/tasks?pageSize=50&sort=deadline'), 1000);
  await run('GET /tasks?status=IN_PROGRESS&periodId', () => g(`/api/tasks?status=IN_PROGRESS&periodIds=${per}&pageSize=50`), 1000);
  await run('GET /dashboard/summary (admin)', () => g('/api/dashboard/summary'), 2500);
  await run('GET /dashboard/risk (500 DN)', () => g('/api/dashboard/risk'), 4000);
  await run('GET /dashboard/smart-home', () => g('/api/dashboard/smart-home'), 5000);
  await run('GET /reports/workload (30 NV)', () => g('/api/reports/workload'), 3000);
  await run('GET /calendar (1 tháng)', () => g('/api/calendar?from=2026-09-01&to=2026-09-30&state=open'), 2500);
  await run('GET /search?q=perf 42', () => g('/api/search?q=perf%2042'), 800);
  if (staff.status === 200) { const st = staff.body.accessToken; await run('Nhân viên: GET /tasks (phạm vi ASSIGNED/TEAM)', () => g('/api/tasks?pageSize=50', st), 1500); await run('Nhân viên: GET /dashboard/summary', () => g('/api/dashboard/summary', st), 2500); }
  console.log(slow ? `\n${slow} phép đo vượt ngân sách.` : '\nTất cả phép đo trong ngân sách.');
  await b.app.close(); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
