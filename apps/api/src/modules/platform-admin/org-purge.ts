import { BadRequestException, Body, ConflictException, Controller, Get, HttpCode, Injectable, Logger, Module, NotFoundException, Param, ParseUUIDPipe, Post, Req, UnauthorizedException, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { verify } from '@node-rs/argon2';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { Request } from 'express';
import { PrismaService } from '../../prisma/prisma.service';
import { StorageService } from '../../storage/storage.service';
import { UserContextService } from '../../common/user-context.service';
import { Public } from '../../common/decorators';
import { openSecret, verifyTotp } from '../../common/totp';
import { PlatformGuard } from './platform-admin.module';

/**
 * XÓA VĨNH VIỄN một tổ chức (theo yêu cầu của khách / hết thời hạn lưu giữ). Không hoàn tác được.
 * Rào chắn: tổ chức phải đang TẠM NGƯNG đủ số ngày chờ; không còn hóa đơn chờ thanh toán; gõ đúng tên; ghi lý do;
 * nhập lại mật khẩu quản trị (và mã 2 bước nếu đã bật). Hóa đơn (chứng từ kế toán của đơn vị vận hành) được chép vào
 * nhật ký nền tảng trước khi xóa. Bản sao lưu máy chủ cũ vẫn chứa dữ liệu cho tới khi hết vòng lưu.
 */
export const purgeWaitDays = () => { const n = Number(process.env.PURGE_MIN_SUSPENDED_DAYS ?? 7); return Number.isFinite(n) && n >= 0 ? n : 7; };

class PurgeDto {
  @IsString() @MaxLength(200) confirmName: string;
  @IsString() @MinLength(10, { message: 'Hãy ghi rõ lý do (tối thiểu 10 ký tự), ví dụ số phiếu yêu cầu của khách.' }) @MaxLength(500) reason: string;
  @IsString() @MaxLength(128) password: string;
  @IsOptional() @IsString() @MaxLength(20) otp?: string;
}

@Injectable()
export class OrgPurgeService {
  private log = new Logger('OrgPurge');
  constructor(private prisma: PrismaService, private storage: StorageService, private ctx: UserContextService) {}

  private async org(id: string) {
    const o = await this.prisma.organization.findUnique({ where: { id } });
    if (!o) throw new NotFoundException('Không tìm thấy tổ chức.');
    return o;
  }

  async preview(id: string) {
    const o = await this.org(id);
    const w = { where: { organizationId: id } };
    const [users, companies, tasks, documents, openInvoices, invoices] = await Promise.all([
      this.prisma.user.count(w), this.prisma.company.count(w), this.prisma.task.count(w), this.prisma.document.count(w),
      this.prisma.billingInvoice.count({ where: { organizationId: id, status: 'OPEN' } }), this.prisma.billingInvoice.count(w),
    ]);
    const blockers: string[] = [];
    const wait = purgeWaitDays();
    let eligibleAt: Date | null = null;
    if (o.status !== 'SUSPENDED' || !o.suspendedAt) blockers.push('Tổ chức phải được tạm ngưng trước.');
    else {
      eligibleAt = new Date(o.suspendedAt.getTime() + wait * 86_400_000);
      if (eligibleAt > new Date()) blockers.push(`Phải chờ đủ ${wait} ngày sau khi tạm ngưng (để khách kịp đổi ý hoặc yêu cầu bản xuất).`);
    }
    if (openInvoices) blockers.push(`Còn ${openInvoices} hóa đơn chờ thanh toán – hãy ghi nhận thanh toán hoặc hủy trước.`);
    return { id: o.id, name: o.name, status: o.status, suspendedAt: o.suspendedAt, eligibleAt, counts: { users, companies, tasks, documents, invoices }, blockers, canPurge: blockers.length === 0 };
  }

  private async confirmAdmin(adminId: string, password: string, otp?: string) {
    const a = await this.prisma.platformAdmin.findUniqueOrThrow({ where: { id: adminId } });
    const fail = async (msg: string) => {
      const fails = a.failedLogins + 1;
      await this.prisma.platformAdmin.update({ where: { id: a.id }, data: fails >= 5 ? { failedLogins: 0, lockedUntil: new Date(Date.now() + 15 * 60_000) } : { failedLogins: fails } });
      throw new UnauthorizedException({ message: msg, code: 'REAUTH_FAILED' });
    };
    if (!(await verify(a.passwordHash, password).catch(() => false))) await fail('Mật khẩu quản trị không đúng.');
    if (a.totpEnabledAt && a.totpSecret) {
      const step = otp ? verifyTotp(openSecret(a.totpSecret), otp) : null;
      const used = step === null ? { count: 0 } : await this.prisma.platformAdmin.updateMany({ where: { id: a.id, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] }, data: { totpLastStep: step } });
      if (!used.count) await fail('Mã xác thực 2 bước không đúng hoặc đã dùng (chờ mã mới).');
    }
  }

  /** Xóa mọi dòng thuộc tổ chức. Thứ tự khóa ngoại được giải bằng cách thử lại theo vòng (SAVEPOINT) – bảng mới thêm sau này tự được tính. */
  private async deleteRows(id: string) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('taxflow.purge_org', ${id}, true)`;
      // vòng khóa ngoại phòng ban ↔ người dùng
      await tx.$executeRaw`UPDATE departments SET "headUserId" = NULL WHERE "organizationId" = ${id}::uuid`;
      const cols = await tx.$queryRaw<{ t: string; type: string }[]>`SELECT c.table_name AS t, c.data_type AS type FROM information_schema.columns c JOIN information_schema.tables b ON b.table_schema = c.table_schema AND b.table_name = c.table_name WHERE c.table_schema = current_schema() AND c.column_name = 'organizationId' AND b.table_type = 'BASE TABLE' ORDER BY 1`;
      let pending = cols;
      while (pending.length) {
        const failed: typeof cols = []; let lastError: unknown;
        for (const c of pending) {
          if (!/^[a-z_]+$/i.test(c.t)) throw new Error(`Tên bảng lạ: ${c.t}`);
          await tx.$executeRawUnsafe('SAVEPOINT purge_step');
          try { await tx.$executeRawUnsafe(`DELETE FROM "${c.t}" WHERE "organizationId" = ${c.type === 'uuid' ? '$1::uuid' : '$1'}`, id); await tx.$executeRawUnsafe('RELEASE SAVEPOINT purge_step'); }
          catch (e) { lastError = e; failed.push(c); await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT purge_step'); }
        }
        if (failed.length === pending.length) { this.log.error(`Không xóa được: ${failed.map((x) => x.t).join(', ')} – ${lastError instanceof Error ? lastError.message : lastError}`); throw new ConflictException('Không xóa được do ràng buộc dữ liệu. Chưa có gì bị xóa; hãy báo đội kỹ thuật.'); }
        pending = failed;
      }
      await tx.$executeRaw`DELETE FROM organizations WHERE id = ${id}::uuid`;
    }, { timeout: 300_000, maxWait: 10_000 });
  }

  async purge(admin: { id: string; email: string }, id: string, dto: PurgeDto, ip?: string) {
    const p = await this.preview(id);
    if (!p.canPurge) throw new ConflictException(p.blockers.join(' '));
    if (dto.confirmName.trim() !== p.name) throw new BadRequestException('Tên tổ chức gõ vào không khớp.');
    await this.confirmAdmin(admin.id, dto.password, dto.otp);
    const w = { where: { organizationId: id } };
    const [versions, backups, imports, tools, invoices] = await Promise.all([
      this.prisma.documentVersion.findMany({ ...w, select: { storageKey: true } }),
      this.prisma.backup.findMany({ ...w, select: { storageKey: true } }),
      this.prisma.importJob.findMany({ ...w, select: { storageKey: true } }),
      this.prisma.toolJob.findMany({ ...w, select: { id: true } }),
      this.prisma.billingInvoice.findMany({ ...w, select: { number: true, planKey: true, amount: true, status: true, periodStart: true, periodEnd: true, paidAt: true, method: true, reference: true } }),
    ]);
    await this.deleteRows(id);
    this.ctx.invalidateAll();
    // Tệp chỉ xóa SAU khi CSDL đã xóa thành công (giao dịch lỗi thì tệp vẫn còn nguyên).
    const keys = [...versions, ...backups, ...imports].map((x) => x.storageKey).filter((k): k is string => !!k);
    let filesFailed = 0;
    for (const k of keys) await this.storage.remove(k).catch(() => { filesFailed++; });
    const toolsDir = process.env.TOOLS_DATA_DIR || path.join(os.tmpdir(), 'taxflow-tools');
    for (const t of tools) await fs.rm(path.join(toolsDir, 'jobs', t.id), { recursive: true, force: true }).catch(() => { filesFailed++; });
    // TaxAI giữ dữ liệu cá nhân (hội thoại, tính thử, học tập) trong CSDL riêng: gửi yêu cầu để worker của dịch vụ Công cụ xóa.
    const taxaiQueued = await fs.mkdir(path.join(toolsDir, 'purge'), { recursive: true })
      .then(() => fs.writeFile(path.join(toolsDir, 'purge', `${id}.json`), JSON.stringify({ orgId: id, at: new Date().toISOString() })))
      .then(() => true, (e) => { this.log.error(`Không ghi được yêu cầu xóa TaxAI cho ${id}: ${e.message}`); return false; });
    const meta = { reason: dto.reason, counts: p.counts, files: keys.length, filesFailed, taxaiQueued, invoices };
    await this.prisma.platformAuditLog.create({ data: { adminId: admin.id, adminEmail: admin.email, action: 'platform.org_purge', targetType: 'organization', targetId: id, summary: `XÓA VĨNH VIỄN tổ chức "${p.name}": ${dto.reason}`, meta: JSON.parse(JSON.stringify(meta)), ip } });
    return { ok: true, deleted: p.counts, files: keys.length, filesFailed, taxaiQueued, note: 'Bản sao lưu máy chủ đã tạo trước đây vẫn chứa dữ liệu cho tới khi hết vòng lưu.' };
  }
}

@ApiTags('platform-admin') @Public() @UseGuards(PlatformGuard) @Controller('platform-admin')
export class OrgPurgeController {
  constructor(private svc: OrgPurgeService) {}
  @Get('organizations/:id/purge-preview') preview(@Param('id', ParseUUIDPipe) id: string) { return this.svc.preview(id); }
  @Throttle({ default: { limit: 5, ttl: 60_000 } }) @HttpCode(200) @Post('organizations/:id/purge')
  purge(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PurgeDto) { return this.svc.purge((req as any).platformAdmin, id, dto, req.ip); }
}

@Module({ controllers: [OrgPurgeController], providers: [OrgPurgeService, PlatformGuard] })
export class OrgPurgeModule {}
