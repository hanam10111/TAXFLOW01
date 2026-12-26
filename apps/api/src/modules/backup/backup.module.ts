import { BadRequestException, Body, Controller, Delete, Get, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Post, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { gunzipSync, gzipSync } from 'zlib';
import { createHash } from 'crypto';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsOptional, IsUUID } from 'class-validator';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit.service';
import { AccessService } from '../../common/access.service';
import { AuthUser } from '../../common/auth.types';
import { CurrentUser, RequirePerms } from '../../common/decorators';
import { QueueService } from '../../queue/queue.service';
import { StorageService } from '../../storage/storage.service';
import { IsIsoDate } from '../../common/validators';

/** Thứ tự cha → con theo khóa ngoại. `cfg` = chỉ sao lưu khi phạm vi ALL. */
const TASKS = `SELECT id FROM tasks WHERE "organizationId"=$1::uuid AND ($2::uuid[] IS NULL OR "companyId"=ANY($2::uuid[])) AND ($3::date IS NULL OR deadline>=$3::date) AND ($4::date IS NULL OR deadline<=$4::date)`;
const CO = `($2::uuid[] IS NULL OR "companyId"=ANY($2::uuid[]))`;
const TABLES: { t: string; sql: string; cfg?: boolean }[] = [
  // Phòng ban (cấu hình tổ chức → chỉ khi sao lưu TOÀN BỘ). Sắp theo độ sâu cây để phòng cha vào trước phòng con ở mọi lô chèn.
  // Gắn nhân viên vào phòng ban (users.departmentId) không nằm trong sao lưu vì bảng users không được sao lưu.
  { t: 'departments', cfg: true, sql: `WITH RECURSIVE tree AS (SELECT id, 0 AS depth FROM departments WHERE "organizationId"=$1::uuid AND "parentId" IS NULL UNION ALL SELECT c.id, tree.depth+1 FROM departments c JOIN tree ON c."parentId"=tree.id WHERE c."organizationId"=$1::uuid AND tree.depth < 50) SELECT d.* FROM departments d LEFT JOIN tree ON tree.id=d.id WHERE d."organizationId"=$1::uuid ORDER BY COALESCE(tree.depth, 999), d."createdAt"` },
  { t: 'tags', sql: `SELECT * FROM tags WHERE "organizationId"=$1::uuid` },
  { t: 'tax_periods', sql: `SELECT * FROM tax_periods WHERE "organizationId"=$1::uuid` },
  { t: 'task_types', sql: `SELECT * FROM task_types WHERE "organizationId"=$1::uuid` },
  { t: 'task_type_required_docs', sql: `SELECT * FROM task_type_required_docs WHERE "taskTypeId" IN (SELECT id FROM task_types WHERE "organizationId"=$1::uuid)` },
  { t: 'checklist_templates', cfg: true, sql: `SELECT * FROM checklist_templates WHERE "organizationId"=$1::uuid` },
  { t: 'checklist_template_items', cfg: true, sql: `SELECT * FROM checklist_template_items WHERE "templateId" IN (SELECT id FROM checklist_templates WHERE "organizationId"=$1::uuid)` },
  { t: 'task_templates', cfg: true, sql: `SELECT * FROM task_templates WHERE "organizationId"=$1::uuid` },
  { t: 'companies', sql: `SELECT * FROM companies WHERE "organizationId"=$1::uuid AND ($2::uuid[] IS NULL OR id=ANY($2::uuid[]))` },
  { t: 'task_template_companies', cfg: true, sql: `SELECT * FROM task_template_companies WHERE "organizationId"=$1::uuid` },
  { t: 'company_members', sql: `SELECT * FROM company_members WHERE "organizationId"=$1::uuid AND ${CO}` },
  { t: 'company_contacts', sql: `SELECT * FROM company_contacts WHERE "organizationId"=$1::uuid AND ${CO}` },
  { t: 'company_branches', sql: `SELECT * FROM company_branches WHERE "organizationId"=$1::uuid AND ${CO}` },
  { t: 'company_tags', sql: `SELECT * FROM company_tags WHERE "companyId" IN (SELECT id FROM companies WHERE "organizationId"=$1::uuid) AND ${CO}` },
  // Nghĩa vụ thuế: sắp theo ngày hiệu lực để dòng cũ (được trỏ tới bởi supersedesId) vào trước dòng mới. Phải đứng TRƯỚC `tasks` vì tasks.obligationId trỏ tới đây.
  { t: 'tax_obligations', sql: `SELECT * FROM tax_obligations WHERE "organizationId"=$1::uuid AND ${CO} ORDER BY "effectiveFrom", "createdAt"` },
  { t: 'tasks', sql: `SELECT * FROM tasks WHERE id IN (${TASKS})` },
  { t: 'task_tags', sql: `SELECT * FROM task_tags WHERE "taskId" IN (${TASKS})` },
  { t: 'task_checklists', sql: `SELECT * FROM task_checklists WHERE "taskId" IN (${TASKS})` },
  { t: 'checklist_items', sql: `SELECT * FROM checklist_items WHERE "taskId" IN (${TASKS})` },
  { t: 'task_required_documents', sql: `SELECT * FROM task_required_documents WHERE "taskId" IN (${TASKS})` },
  { t: 'task_events', sql: `SELECT * FROM task_events WHERE "taskId" IN (${TASKS})` },
  { t: 'client_requests', sql: `SELECT * FROM client_requests WHERE "organizationId"=$1::uuid AND ${CO}` },
  { t: 'client_request_messages', sql: `SELECT * FROM client_request_messages WHERE "organizationId"=$1::uuid AND "requestId" IN (SELECT id FROM client_requests WHERE "organizationId"=$1::uuid AND ${CO})` },
  { t: 'comments', sql: `SELECT * FROM comments WHERE "organizationId"=$1::uuid AND ("taskId" IN (${TASKS}) OR ("taskId" IS NULL AND ${CO} AND "companyId" IS NOT NULL))` },
  { t: 'documents', sql: `SELECT * FROM documents WHERE "organizationId"=$1::uuid AND ${CO}` },
  { t: 'document_versions', sql: `SELECT * FROM document_versions WHERE "documentId" IN (SELECT id FROM documents WHERE "organizationId"=$1::uuid AND ${CO})` },
  { t: 'ai_jobs', sql: `SELECT * FROM ai_jobs WHERE "organizationId"=$1::uuid AND "deletedAt" IS NULL AND ($2::uuid[] IS NULL OR "companyId"=ANY($2::uuid[]))` },
  { t: 'ai_results', sql: `SELECT * FROM ai_results WHERE "jobId" IN (SELECT id FROM ai_jobs WHERE "organizationId"=$1::uuid AND "deletedAt" IS NULL AND ($2::uuid[] IS NULL OR "companyId"=ANY($2::uuid[])))` },
  { t: 'ocr_results', sql: `SELECT * FROM ocr_results WHERE "jobId" IN (SELECT id FROM ai_jobs WHERE "organizationId"=$1::uuid AND "deletedAt" IS NULL AND ($2::uuid[] IS NULL OR "companyId"=ANY($2::uuid[])))` },
  { t: 'deadlines', sql: `SELECT * FROM deadlines WHERE "organizationId"=$1::uuid AND ($2::uuid[] IS NULL OR "companyId" IS NULL OR "companyId"=ANY($2::uuid[]))` },
];
const VERSION = 1;

class BackupBody {
  @IsIn(['ALL', 'COMPANY', 'COMPANIES', 'RANGE']) scope: 'ALL' | 'COMPANY' | 'COMPANIES' | 'RANGE';
  @IsOptional() @IsArray() @ArrayMaxSize(2000) @IsUUID(undefined, { each: true }) companyIds?: string[];
  @IsOptional() @IsIsoDate() from?: string;
  @IsOptional() @IsIsoDate() to?: string;
}
class RestoreBody { @IsBoolean() confirm: boolean; @IsOptional() @IsIn(['missing', 'overwrite']) mode?: 'missing' | 'overwrite'; }

@Injectable()
export class BackupService {
  constructor(private prisma: PrismaService, private storage: StorageService, private audit: AuditService, private access: AccessService, private queue: QueueService) {}
  onModuleInit() { this.queue.register('backup-create', (d: { id: string }) => this.run(d.id)); }

  async create(u: AuthUser, b: BackupBody) {
    let ids: string[] | null = null;
    if (b.scope === 'COMPANY' || b.scope === 'COMPANIES') {
      if (!b.companyIds?.length) throw new BadRequestException('Hãy chọn doanh nghiệp cần sao lưu.');
      if (b.scope === 'COMPANY' && b.companyIds.length !== 1) throw new BadRequestException('Phạm vi "Một doanh nghiệp" chỉ nhận 1 doanh nghiệp.');
      const n = await this.prisma.company.count({ where: { id: { in: b.companyIds }, organizationId: u.orgId } });
      if (n !== new Set(b.companyIds).size) throw new BadRequestException('Có doanh nghiệp không hợp lệ.');
      ids = [...new Set(b.companyIds)];
    }
    if (b.scope === 'RANGE') { if (!b.from || !b.to || b.from > b.to) throw new BadRequestException('Khoảng thời gian không hợp lệ.'); }
    const job = await this.prisma.backup.create({ data: { organizationId: u.orgId, scope: b.scope, params: { companyIds: ids, from: b.from ?? null, to: b.to ?? null } as any, createdById: u.id } });
    await this.audit.record(u, { action: 'backup.create', entityType: 'backup', entityId: job.id, summary: `Tạo bản sao lưu (${b.scope})` });
    await this.queue.add('backup-create', { id: job.id });
    return this.get(u, job.id);
  }

  async run(id: string) {
    const job = await this.prisma.backup.findUnique({ where: { id } });
    if (!job || job.status !== 'PENDING') return;
    await this.prisma.backup.update({ where: { id }, data: { status: 'RUNNING' } });
    try {
      const p = job.params as any; const org = job.organizationId; let ids: string[] | null = p.companyIds ?? null;
      if (job.scope === 'RANGE') ids = (await this.prisma.$queryRawUnsafe<{ c: string }[]>(`SELECT DISTINCT "companyId" c FROM tasks WHERE "organizationId"=$1::uuid::uuid AND deadline>=$2::date AND deadline<=$3::date`, org, p.from, p.to)).map((r) => r.c);
      const from = job.scope === 'RANGE' ? p.from : null; const to = job.scope === 'RANGE' ? p.to : null;
      const data: Record<string, any[]> = {}; const stats: Record<string, number> = {};
      await this.prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ').catch(() => undefined);
        for (const t of TABLES) {
          if (t.cfg && job.scope !== 'ALL') continue;
          const rows = await tx.$queryRawUnsafe<{ r: any }[]>(`SELECT row_to_json(x) r FROM (${t.sql}) x WHERE ($2::uuid[] IS NULL OR true) AND ($3::date IS NULL OR true) AND ($4::date IS NULL OR true)`, org, ids, from, to);
          data[t.t] = rows.map((r) => r.r); stats[t.t] = rows.length;
        }
      }, { timeout: 120_000 });
      const payload = Buffer.from(JSON.stringify({ format: 'taxflow-backup', version: VERSION, organizationId: org, scope: job.scope, params: p, createdAt: new Date().toISOString(), tables: data }));
      const gz = gzipSync(payload); const checksum = createHash('sha256').update(gz).digest('hex');
      const key = `backups/${org}/${id}.json.gz`; await this.storage.put(key, gz, 'application/gzip');
      await this.prisma.backup.update({ where: { id }, data: { status: 'COMPLETED', storageKey: key, sizeBytes: gz.length, stats: { ...stats, sha256: checksum } as any, completedAt: new Date() } });
    } catch (e) {
      await this.prisma.backup.update({ where: { id }, data: { status: 'FAILED', error: (e as Error).message.slice(0, 500) } });
    }
  }

  private async find(u: AuthUser, id: string) { const j = await this.prisma.backup.findFirst({ where: { id, organizationId: u.orgId } }); if (!j) throw new NotFoundException('Không tìm thấy bản sao lưu.'); return j; }
  async list(u: AuthUser) { return this.prisma.backup.findMany({ where: { organizationId: u.orgId }, orderBy: { createdAt: 'desc' }, take: 100 }); }
  async get(u: AuthUser, id: string) { return this.find(u, id); }

  async download(u: AuthUser, id: string, res: Response) {
    const j = await this.find(u, id); if (j.status !== 'COMPLETED' || !j.storageKey) throw new BadRequestException('Bản sao lưu chưa sẵn sàng.');
    const buf = await this.storage.get(j.storageKey);
    await this.audit.record(u, { action: 'backup.download', entityType: 'backup', entityId: id, summary: 'Tải bản sao lưu' });
    res.setHeader('Content-Type', 'application/gzip'); res.setHeader('Content-Disposition', `attachment; filename="taxflow-backup-${id}.json.gz"`); res.setHeader('X-Content-Type-Options', 'nosniff'); res.send(buf);
  }

  private async read(u: AuthUser, id: string) {
    const j = await this.find(u, id); if (j.status !== 'COMPLETED' || !j.storageKey) throw new BadRequestException('Bản sao lưu chưa sẵn sàng.');
    const gz = await this.storage.get(j.storageKey);
    if (createHash('sha256').update(gz).digest('hex') !== (j.stats as any)?.sha256) throw new BadRequestException('Bản sao lưu bị hỏng (sai checksum). Không thể khôi phục.');
    const doc = JSON.parse(gunzipSync(gz).toString('utf8'));
    if (doc.format !== 'taxflow-backup' || doc.organizationId !== u.orgId) throw new BadRequestException('Bản sao lưu không thuộc tổ chức này.');
    return { job: j, doc };
  }

  /** Xem trước: số dòng sẽ được khôi phục và bao nhiêu dòng khác dữ liệu hiện tại. */
  async preview(u: AuthUser, id: string) {
    const { doc } = await this.read(u, id); const out: { table: string; rows: number; missing: number; changed: number }[] = [];
    for (const t of TABLES) {
      const rows: any[] = doc.tables[t.t]; if (!rows) continue;
      const pk = await this.pk(t.t); let missing = 0; let changed = 0;
      if (pk.length === 1 && rows.length) {
        const cur = await this.prisma.$queryRawUnsafe<{ id: string; j: string }[]>(`SELECT "${pk[0]}"::text id, row_to_json(x)::text j FROM "${t.t}" x WHERE "${pk[0]}"::text = ANY($1::text[])`, rows.map((r) => String(r[pk[0]])));
        const m = new Map(cur.map((c) => [c.id, c.j])); missing = rows.filter((r) => !m.has(String(r[pk[0]]))).length;
        changed = rows.filter((r) => m.has(String(r[pk[0]])) && !sameRow(JSON.parse(m.get(String(r[pk[0]]))!), r)).length;
      } else missing = rows.length;
      out.push({ table: t.t, rows: rows.length, missing, changed });
    }
    return { scope: doc.scope, createdAt: doc.createdAt, tables: out };
  }

  private async pk(table: string): Promise<string[]> {
    const r = await this.prisma.$queryRawUnsafe<{ a: string }[]>(`SELECT a.attname a FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum = ANY(i.indkey) WHERE i.indrelid = $1::regclass AND i.indisprimary ORDER BY array_position(i.indkey::int[], a.attnum::int)`, `"${table}"`);
    return r.map((x) => x.a);
  }

  /** Khôi phục logic vào CHÍNH tổ chức này, trong 1 transaction (lỗi → rollback toàn bộ). Tự tạo bản sao lưu trước khi khôi phục. */
  async restore(u: AuthUser, id: string, b: RestoreBody) {
    if (!b.confirm) throw new BadRequestException('Cần xác nhận khôi phục.');
    const { job, doc } = await this.read(u, id); const mode = b.mode ?? 'missing';
    const pre = await this.prisma.backup.create({ data: { organizationId: u.orgId, scope: job.scope, params: job.params as any, createdById: u.id } });
    await this.run(pre.id);
    const preDone = await this.prisma.backup.findUnique({ where: { id: pre.id } });
    if (preDone?.status !== 'COMPLETED') throw new BadRequestException('Không tạo được bản sao lưu an toàn trước khi khôi phục. Đã hủy.');
    const result: Record<string, number> = {};
    try {
      await this.prisma.$transaction(async (tx) => {
        for (const t of TABLES) {
          const rows: any[] = (doc.tables[t.t] ?? []).filter((r: any) => !('organizationId' in r) || r.organizationId === u.orgId);
          if (!rows.length) continue;
          const cols = (await tx.$queryRawUnsafe<{ c: string }[]>(`SELECT column_name c FROM information_schema.columns WHERE table_schema='public' AND table_name=$1`, t.t)).map((x) => x.c);
          const pk = await this.pk(t.t); const upd = cols.filter((c) => !pk.includes(c) && c !== 'organizationId');
          const conflict = mode === 'overwrite' && upd.length ? `ON CONFLICT (${pk.map((c) => `"${c}"`).join(',')}) DO UPDATE SET ${upd.map((c) => `"${c}"=EXCLUDED."${c}"`).join(',')}` : 'ON CONFLICT DO NOTHING';
          let n = 0;
          for (let i = 0; i < rows.length; i += 500) {
            n += Number(await tx.$executeRawUnsafe(`INSERT INTO "${t.t}" SELECT * FROM json_populate_recordset(null::"${t.t}", $1::json) ${conflict}`, JSON.stringify(rows.slice(i, i + 500))));
          }
          result[t.t] = n;
        }
      }, { timeout: 300_000 });
    } catch (e: any) {
      throw new BadRequestException(`Khôi phục thất bại và đã hoàn tác toàn bộ (dữ liệu hiện tại không đổi). Nguyên nhân thường gặp: dữ liệu tham chiếu (nhân viên, vai trò) đã bị xóa. Chi tiết: ${String(e?.meta?.message ?? e?.message ?? '').slice(0, 200)}`);
    }
    this.access.invalidate();
    await this.prisma.backup.update({ where: { id }, data: { restoredAt: new Date() } });
    await this.audit.record(u, { action: 'backup.restore', entityType: 'backup', entityId: id, summary: `Khôi phục từ bản sao lưu (${mode}); đã tạo bản an toàn ${pre.id}`, after: result });
    return { ok: true, mode, safetyBackupId: pre.id, affected: result };
  }

  async remove(u: AuthUser, id: string) {
    const j = await this.find(u, id);
    if (j.storageKey) await this.storage.remove(j.storageKey).catch(() => undefined);
    await this.prisma.backup.delete({ where: { id } });
    await this.audit.record(u, { action: 'backup.delete', entityType: 'backup', entityId: id, summary: 'Xóa bản sao lưu' });
    return { ok: true };
  }
}
function sameRow(a: any, b: any) { for (const k of Object.keys(b)) { if (['updatedAt'].includes(k)) continue; if (JSON.stringify(a[k] ?? null) !== JSON.stringify(b[k] ?? null)) return false; } return true; }

@ApiTags('backup') @ApiBearerAuth() @Controller('backups')
export class BackupController {
  constructor(private svc: BackupService) {}
  @Get() @RequirePerms('backup:manage') list(@CurrentUser() u: AuthUser) { return this.svc.list(u); }
  @Post() @RequirePerms('backup:manage') create(@CurrentUser() u: AuthUser, @Body() b: BackupBody) { return this.svc.create(u, b); }
  @Get(':id') @RequirePerms('backup:manage') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.get(u, id); }
  @Get(':id/download') @RequirePerms('backup:manage') download(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) { return this.svc.download(u, id, res); }
  @Get(':id/preview') @RequirePerms('backup:manage') preview(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.preview(u, id); }
  @Post(':id/restore') @RequirePerms('backup:manage') restore(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: RestoreBody) { return this.svc.restore(u, id, b); }
  @Delete(':id') @RequirePerms('backup:manage') remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.remove(u, id); }
}

@Module({ controllers: [BackupController], providers: [BackupService] })
export class BackupModule {}
