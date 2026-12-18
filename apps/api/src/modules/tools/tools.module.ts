import { BadRequestException, Body, Controller, Delete, Get, Injectable, Logger, Module, NotFoundException, Param, ParseUUIDPipe, Post, Req, Res, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { diskStorage } from 'multer';
import { createHash, createHmac, randomUUID } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser } from '../../common/auth.types';
import { CurrentUser, RequirePerms } from '../../common/decorators';
import { sniffFile } from './file-sniff';

/** Các công cụ và đuôi file nguồn chấp nhận (khớp apps/tools/tools_service/jobs.py). */
export const TOOL_MODES: Record<string, { title: string; exts: string[] }> = {
  tokhai: { title: 'Tờ khai hải quan', exts: ['.xlsx', '.xlsm', '.zip', '.rar', '.7z'] },
  fct: { title: 'Hóa đơn nước ngoài (thuế nhà thầu)', exts: ['.pdf', '.zip', '.rar', '.7z'] },
  tygia: { title: 'Tỷ giá ngân hàng', exts: ['.pdf', '.xlsx', '.xlsm', '.csv', '.txt', '.zip', '.rar', '.7z'] },
  vat: { title: 'Bảng kê hóa đơn GTGT mua vào / bán ra', exts: ['.pdf', '.zip', '.rar', '.7z'] },
  basic: { title: 'Hóa đơn Meta (cơ bản)', exts: ['.pdf', '.zip', '.rar', '.7z'] },
  tax: { title: 'Hóa đơn Meta (khai thuế)', exts: ['.pdf', '.zip', '.rar', '.7z'] },
};
const FINAL = new Set(['DONE', 'ERROR', 'CANCELLED', 'EXPIRED']);
const STATE_MAP: Record<string, string> = { running: 'RUNNING', done: 'DONE', error: 'ERROR', cancelled: 'CANCELLED' };

const num = (v: string | undefined, d: number) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d; };
export const toolsConfig = () => ({
  dir: process.env.TOOLS_DATA_DIR || path.join(os.tmpdir(), 'taxflow-tools'),
  maxUploadMb: num(process.env.TOOLS_MAX_UPLOAD_MB, 500),
  maxFiles: num(process.env.TOOLS_MAX_FILES, 3000),
  maxActivePerOrg: num(process.env.TOOLS_MAX_ACTIVE_PER_ORG, 3),
  retentionDays: num(process.env.TOOLS_RETENTION_DAYS, 14),
  taxai: process.env.TAXAI_ENABLED === '1',
});

/** Chuẩn hóa đường dẫn tương đối của file tải lên: bỏ '..', '.', ký tự điều khiển, đường dẫn tuyệt đối. */
export function safeRelPath(raw: string): string | null {
  const parts = String(raw ?? '').replace(/\\/g, '/').split('/')
    .map((s) => s.replace(/[\u0000-\u001f<>:"|?*]/g, '').trim().slice(0, 150))
    .filter((s) => s && s !== '.' && s !== '..');
  return parts.length ? parts.join('/') : null;
}

class JobOptions { mst?: string; kind?: string; fxBank?: string; fxJobId?: string }

@Injectable()
export class ToolsService {
  private log = new Logger('Tools');
  constructor(private prisma: PrismaService, private audit: AuditService) {}
  private cfg = toolsConfig();
  private jobDir(id: string) { return path.join(this.cfg.dir, 'jobs', id); }
  private readStatus(id: string): any | null {
    try { return JSON.parse(fs.readFileSync(path.join(this.jobDir(id), 'status.json'), 'utf8')); } catch { return null; }
  }
  private isAdmin(u: AuthUser) { return u.permissions.has('settings:manage'); }

  config() { const c = this.cfg; return { modes: TOOL_MODES, maxUploadMb: c.maxUploadMb, maxFiles: c.maxFiles, retentionDays: c.retentionDays, taxai: c.taxai }; }

  async create(u: AuthUser, mode: string, files: Express.Multer.File[], pathsRaw: string | undefined, opt: JobOptions) {
    const cleanup = () => files.forEach((f) => fs.rm(f.path, { force: true }, () => undefined));
    try {
      const spec = TOOL_MODES[mode];
      if (!spec) throw new BadRequestException('Công cụ không hợp lệ.');
      if (!files.length) throw new BadRequestException('Hãy chọn ít nhất một file hoặc thư mục.');
      if (files.length > this.cfg.maxFiles) throw new BadRequestException(`Tối đa ${this.cfg.maxFiles} file mỗi lần.`);
      let rel: string[] = [];
      try { const p = pathsRaw ? JSON.parse(pathsRaw) : []; if (Array.isArray(p)) rel = p.map(String); } catch { /* bỏ qua, dùng tên file */ }
      const named = files.map((f, i) => ({ f, rel: safeRelPath(rel[i] || f.originalname) }));
      for (const n of named) {
        if (!n.rel) throw new BadRequestException('Có file tên không hợp lệ.');
        if (!spec.exts.includes(path.extname(n.rel).toLowerCase()) && !path.basename(n.rel).startsWith('~$')) {
          throw new BadRequestException(`File "${path.basename(n.rel)}" không phù hợp với công cụ này (chấp nhận: ${spec.exts.join(', ')}).`);
        }
        if (!path.basename(n.rel).startsWith('~$')) {
          const bad = sniffFile(n.f.path, path.extname(n.rel));
          if (bad) throw new BadRequestException(`File "${path.basename(n.rel)}" bị từ chối: ${bad}.`);
        }
      }
      const kind = opt.kind ?? 'auto';
      if (!['auto', 'mua', 'ban'].includes(kind)) throw new BadRequestException('Loại bảng kê không hợp lệ.');
      const mst = (opt.mst ?? '').replace(/\s/g, '');
      if (mst && !/^\d{10}(-?\d{3})?$/.test(mst)) throw new BadRequestException('Mã số thuế phải gồm 10 hoặc 13 chữ số.');
      const fxBank = (opt.fxBank ?? '').trim().slice(0, 60);
      let fxFile: string | undefined;
      if (opt.fxJobId) {
        if (mode !== 'fct') throw new BadRequestException('Chỉ công cụ hóa đơn nước ngoài dùng bảng tỷ giá.');
        const fx = await this.prisma.toolJob.findFirst({ where: { id: opt.fxJobId, organizationId: u.orgId, mode: 'tygia', status: 'DONE' } });
        const p = fx && path.join(this.jobDir(fx.id), 'out', 'result.xlsx');
        if (!fx || !p || !fs.existsSync(p)) throw new BadRequestException('Bảng tỷ giá đã chọn không còn (đã hết hạn lưu hoặc chưa chạy xong).');
        fxFile = p;
      }
      const active = await this.prisma.toolJob.count({ where: { organizationId: u.orgId, status: { in: ['QUEUED', 'RUNNING'] } } });
      if (active >= this.cfg.maxActivePerOrg) throw new BadRequestException(`Đang có ${active} tác vụ chạy. Đợi chúng xong rồi chạy tiếp.`);

      const total = files.reduce((a, f) => a + f.size, 0);
      const id = randomUUID();
      const jd = this.jobDir(id);
      const inDir = path.join(jd, 'in');
      fs.mkdirSync(inDir, { recursive: true });
      try {
        const used = new Set<string>();
        for (const { f, rel: r } of named) {
          let target = r!;
          for (let i = 1; used.has(target.toLowerCase()); i++) { const e = path.extname(r!); target = `${r!.slice(0, r!.length - e.length)}(${i})${e}`; }
          used.add(target.toLowerCase());
          const dest = path.join(inDir, ...target.split('/'));
          if (!dest.startsWith(inDir + path.sep)) throw new BadRequestException('Đường dẫn file không hợp lệ.');
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          try { fs.renameSync(f.path, dest); } catch { fs.copyFileSync(f.path, dest); fs.rmSync(f.path, { force: true }); }   // khác ổ đĩa: sao chép
        }
        await this.prisma.toolJob.create({ data: { id, organizationId: u.orgId, userId: u.id, mode, fileCount: files.length, inputBytes: BigInt(total), options: { mst, kind, fxBank, fxJobId: opt.fxJobId ?? null } as any } });
        const req = { mode, options: { mst, kind, fx_bank: fxBank }, fxFile, createdAt: Date.now() };
        fs.writeFileSync(path.join(jd, 'request.tmp'), JSON.stringify(req));
        fs.renameSync(path.join(jd, 'request.tmp'), path.join(jd, 'request.json'));      // worker chỉ nhận job khi request.json xuất hiện
      } catch (e) { fs.rmSync(jd, { recursive: true, force: true }); await this.prisma.toolJob.deleteMany({ where: { id } }); throw e; }
      await this.audit.record(u, { action: 'tool.run', entityType: 'tool_job', entityId: id, summary: `Chạy công cụ "${spec.title}" (${files.length} file)` });
      return this.view(await this.prisma.toolJob.findUniqueOrThrow({ where: { id } }), false);
    } finally { cleanup(); }
  }

  /** Đồng bộ trạng thái từ status.json (do worker ghi) vào DB. */
  private async sync(row: any) {
    if (FINAL.has(row.status)) {
      if (row.status === 'DONE' && !fs.existsSync(path.join(this.jobDir(row.id), 'out', 'result.xlsx'))) {
        return this.prisma.toolJob.update({ where: { id: row.id }, data: { status: 'EXPIRED' } });
      }
      return row;
    }
    const st = this.readStatus(row.id);
    if (!st) {
      if (!fs.existsSync(path.join(this.jobDir(row.id), 'request.json'))) {
        return this.prisma.toolJob.update({ where: { id: row.id }, data: { status: 'ERROR', error: 'Mất dữ liệu công việc (đã bị dọn dẹp).', finishedAt: new Date() } });
      }
      return row;
    }
    const status = STATE_MAP[st.state] ?? row.status;
    if (status === row.status && !FINAL.has(status)) return row;
    const done = FINAL.has(status);
    return this.prisma.toolJob.update({
      where: { id: row.id },
      data: { status, message: st.message ?? null, error: st.error ?? null, resultName: st.result?.name ?? null, resultSize: st.result?.size ?? null,
        finishedAt: done ? new Date((st.finishedAt ?? Date.now() / 1000) * 1000) : null, expiresAt: done ? new Date(Date.now() + this.cfg.retentionDays * 86400000) : null },
    });
  }

  private view(row: any, withLog: boolean) {
    const st = !FINAL.has(row.status) || withLog ? this.readStatus(row.id) : null;
    return {
      id: row.id, mode: row.mode, title: TOOL_MODES[row.mode]?.title ?? row.mode, status: row.status, fileCount: row.fileCount, inputBytes: Number(row.inputBytes),
      message: row.message, error: row.error, resultName: row.resultName, resultSize: row.resultSize, createdAt: row.createdAt, finishedAt: row.finishedAt, expiresAt: row.expiresAt,
      userId: row.userId, userName: row.user?.fullName, options: row.options,
      progress: st?.progress ?? null, log: withLog ? (st?.log ?? []) : undefined,
    };
  }

  private async own(u: AuthUser, id: string) {
    const row = await this.prisma.toolJob.findFirst({ where: { id, organizationId: u.orgId }, include: { user: { select: { fullName: true } } } });
    if (!row || (row.userId !== u.id && !this.isAdmin(u))) throw new NotFoundException('Không tìm thấy tác vụ.');
    return row;
  }

  async list(u: AuthUser, mode?: string) {
    const rows = await this.prisma.toolJob.findMany({
      where: { organizationId: u.orgId, ...(this.isAdmin(u) ? {} : { userId: u.id }), ...(mode && TOOL_MODES[mode] ? { mode } : {}) },
      orderBy: { createdAt: 'desc' }, take: 50, include: { user: { select: { fullName: true } } },
    });
    const synced = await Promise.all(rows.map((r) => this.sync(r).then((x) => ({ ...x, user: r.user }))));
    return synced.map((r) => this.view(r, false));
  }

  async get(u: AuthUser, id: string) {
    const row = await this.sync(await this.own(u, id));
    return this.view({ ...row, user: (await this.own(u, id)).user }, true);
  }

  async cancel(u: AuthUser, id: string) {
    const row = await this.own(u, id);
    if (FINAL.has(row.status)) throw new BadRequestException('Tác vụ đã kết thúc.');
    fs.writeFileSync(path.join(this.jobDir(id), 'cancel'), '1');
    await this.audit.record(u, { action: 'tool.cancel', entityType: 'tool_job', entityId: id, summary: 'Dừng tác vụ công cụ' });
    return { ok: true };
  }

  async download(u: AuthUser, id: string, res: Response) {
    const row = await this.sync(await this.own(u, id));
    const file = path.join(this.jobDir(id), 'out', 'result.xlsx');
    if (row.status !== 'DONE' || !fs.existsSync(file)) throw new NotFoundException('Chưa có kết quả hoặc kết quả đã hết hạn lưu.');
    await this.audit.record(u, { action: 'tool.download', entityType: 'tool_job', entityId: id, summary: `Tải kết quả "${TOOL_MODES[row.mode]?.title}"` });
    const name = row.resultName || 'KetQua.xlsx';
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`);
    res.setHeader('Content-Length', fs.statSync(file).size);
    fs.createReadStream(file).pipe(res);
  }

  async remove(u: AuthUser, id: string) {
    const row = await this.own(u, id);
    if (!FINAL.has(row.status) && this.readStatus(id)?.state === 'running') throw new BadRequestException('Hãy dừng tác vụ trước khi xóa.');
    fs.rmSync(this.jobDir(id), { recursive: true, force: true });
    await this.prisma.toolJob.delete({ where: { id } });
    await this.audit.record(u, { action: 'tool.delete', entityType: 'tool_job', entityId: id, summary: 'Xóa tác vụ công cụ và kết quả' });
    return { ok: true };
  }

  /** Cookie đăng nhập một lần cho TaxAI (xem apps/tools/tools_service/sso.py). */
  taxaiCookie(u: AuthUser, secure: boolean) {
    if (!this.cfg.taxai) throw new BadRequestException('TaxAI chưa được bật trên hệ thống này.');
    const key = createHmac('sha256', process.env.JWT_SECRET ?? '').update('taxflow-taxai-sso').digest();
    const payload = { k: `${u.orgId}:${u.id}`, em: u.email, r: this.isAdmin(u) ? 'admin' : 'user', e: Math.floor(Date.now() / 1000) + 8 * 3600 };
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const token = `${body}.${createHmac('sha256', key).update(body).digest('hex')}`;
    return `taxai_sso=${token}; Path=/taxai; Max-Age=${8 * 3600}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
  }

  async taxaiOpen(u: AuthUser, res: Response) {
    res.setHeader('Set-Cookie', this.taxaiCookie(u, (process.env.APP_URL ?? '').startsWith('https://')));
    await this.audit.record(u, { action: 'tool.taxai_open', summary: 'Mở TaxAI' });
    return { url: '/taxai' };
  }
}

const upload = FilesInterceptor('files', num(process.env.TOOLS_MAX_FILES, 3000), {
  storage: diskStorage({ destination: (_r, _f, cb) => { const d = path.join(os.tmpdir(), 'taxflow-upload'); fs.mkdirSync(d, { recursive: true }); cb(null, d); }, filename: (_r, _f, cb) => cb(null, createHash('sha1').update(randomUUID()).digest('hex')) }),
  defParamCharset: 'utf8',   // tên file tiếng Việt
  limits: { fileSize: num(process.env.TOOLS_MAX_UPLOAD_MB, 500) * 1024 * 1024, files: num(process.env.TOOLS_MAX_FILES, 3000) },
});

@ApiTags('tools') @ApiBearerAuth() @Controller('tools') @RequirePerms('tool:use')
export class ToolsController {
  constructor(private s: ToolsService) {}
  @Get('config') config() { return this.s.config(); }
  @Get('jobs') list(@CurrentUser() u: AuthUser, @Req() r: Request) { return this.s.list(u, typeof r.query.mode === 'string' ? r.query.mode : undefined); }
  @Post('jobs') @ApiConsumes('multipart/form-data') @UseInterceptors(upload)
  create(@CurrentUser() u: AuthUser, @UploadedFiles() files: Express.Multer.File[], @Body() b: Record<string, string>) {
    return this.s.create(u, b.mode, files ?? [], b.paths, { mst: b.mst, kind: b.kind, fxBank: b.fxBank, fxJobId: b.fxJobId || undefined });
  }
  @Get('jobs/:id') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.s.get(u, id); }
  @Post('jobs/:id/cancel') cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.s.cancel(u, id); }
  @Get('jobs/:id/download') download(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) { return this.s.download(u, id, res); }
  @Delete('jobs/:id') remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.s.remove(u, id); }
  @Post('taxai/open') taxai(@CurrentUser() u: AuthUser, @Res({ passthrough: true }) res: Response) { return this.s.taxaiOpen(u, res); }
}

@Module({ controllers: [ToolsController], providers: [ToolsService] })
export class ToolsModule {}
