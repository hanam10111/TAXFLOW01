import { BadRequestException, Body, CallHandler, Controller, Delete, ExecutionContext, Get, Injectable, NestInterceptor, Param, ParseIntPipe, PayloadTooLargeException, ParseUUIDPipe, Post, Put, Query, Res, UploadedFile, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { memoryStorage } from 'multer';
import type { Response } from 'express';
import { CurrentUser, RequirePerms } from '../../common/decorators';
import { AuthUser } from '../../common/auth.types';
import { PrismaService } from '../../prisma/prisma.service';
import { AccessService } from '../../common/access.service';
import { sendTable } from '../../common/excel.util';
import { fmt } from '../../common/date.util';
import { BulkDocDto, ConfirmDto, DocQuery, UpdateDocDto, UploadDto, VersionDto, ZipDto } from './documents.dto';
import { DocumentsService } from './documents.service';

const limits = { fileSize: Number(process.env.MAX_UPLOAD_MB ?? 100) * 1024 * 1024, files: 300 };
// Trình duyệt gửi tên file bằng UTF-8; mặc định multer đọc latin1 làm hỏng tên tiếng Việt.
const charset = { defParamCharset: 'utf8' };
/** Giới hạn tổng dung lượng một lượt upload (multer giữ file trong RAM nên phải chặn trước khi đọc thân yêu cầu). */
@Injectable()
export class BatchSizeInterceptor implements NestInterceptor {
  intercept(ctx: ExecutionContext, next: CallHandler) {
    const req = ctx.switchToHttp().getRequest(); const max = Number(process.env.MAX_UPLOAD_BATCH_MB ?? 300) * 1024 * 1024;
    const len = Number(req.headers['content-length']);
    if (!Number.isFinite(len)) throw new PayloadTooLargeException('Yêu cầu tải lên thiếu thông tin dung lượng (Content-Length).');
    if (len > max) throw new PayloadTooLargeException(`Tổng dung lượng một lượt tải lên tối đa ${Math.round(max / 1048576)} MB. Hãy chia thành nhiều lượt.`);
    return next.handle();
  }
}
const INLINE = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/webp']);

@ApiTags('documents') @ApiBearerAuth() @Controller('documents')
export class DocumentsController {
  constructor(private svc: DocumentsService, private prisma: PrismaService, private access: AccessService) {}

  @Post('upload') @RequirePerms('document:upload') @ApiConsumes('multipart/form-data')
  @UseInterceptors(BatchSizeInterceptor, FilesInterceptor('files', 300, { storage: memoryStorage(), limits, ...charset }))
  upload(@CurrentUser() u: AuthUser, @UploadedFiles() files: Express.Multer.File[], @Body() dto: UploadDto) { return this.svc.upload(u, files, dto); }

  @Get() @RequirePerms('document:view') list(@CurrentUser() u: AuthUser, @Query() q: DocQuery) { return this.svc.list(u, q); }
  @Get('export') @RequirePerms('document:view', 'report:export') async export(@CurrentUser() u: AuthUser, @Query() q: DocQuery & { format?: string }, @Res() res: Response) {
    const { where } = await this.svc.buildWhere(u, q);
    const rows = await this.prisma.document.findMany({ where, take: 50000, orderBy: { createdAt: 'desc' }, include: { company: true, period: true, category: true, uploader: true } });
    const cols = [{ header: 'Tên file', key: 'name', width: 40 }, { header: 'Doanh nghiệp', key: 'company', width: 32 }, { header: 'MST', key: 'taxCode', width: 14 }, { header: 'Kỳ', key: 'period', width: 16 }, { header: 'Loại', key: 'category', width: 22 }, { header: 'Trạng thái', key: 'status' }, { header: 'Phiên bản', key: 'v' }, { header: 'Người upload', key: 'up', width: 22 }, { header: 'Ngày upload', key: 'at' }];
    return sendTable(res, (q as any).format, 'tai-lieu', cols, rows.map((d) => ({ name: d.name, company: d.company?.name, taxCode: d.company?.taxCode, period: d.period?.label, category: d.category?.name, status: d.status === 'CONFIRMED' ? 'Đã xác nhận' : 'Cần xác nhận', v: d.currentVersion, up: d.uploader.fullName, at: fmt(d.createdAt) })));
  }
  @Get('stats') @RequirePerms('document:view') stats(@CurrentUser() u: AuthUser, @Query() q: DocQuery) { return this.svc.stats(u, q); }
  @Post('bulk') @RequirePerms('document:view') bulk(@CurrentUser() u: AuthUser, @Body() dto: BulkDocDto) { return this.svc.bulk(u, dto); }
  @Post('download-zip') @RequirePerms('document:download') async zip(@CurrentUser() u: AuthUser, @Body() dto: ZipDto, @Res() res: Response) {
    const r = await this.svc.zip(u, dto.ids);
    res.setHeader('Content-Type', 'application/zip'); res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent('tai-lieu.zip')}`);
    res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Cache-Control', 'private, no-store'); res.setHeader('X-Zip-Count', String(r.count)); res.setHeader('X-Zip-Skipped', String(r.skipped.length));
    res.end(r.buffer);
  }
  @Get('vault/:companyId') @RequirePerms('document:view') vault(@CurrentUser() u: AuthUser, @Param('companyId', ParseUUIDPipe) id: string) { return this.svc.vault(u, id); }
  @Get('required/:taskId') @RequirePerms('document:view') required(@CurrentUser() u: AuthUser, @Param('taskId', ParseUUIDPipe) id: string) { return this.svc.requiredFor(u, id); }
  @Get(':id') @RequirePerms('document:view') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.get(u, id); }
  @Put(':id') @RequirePerms('document:upload') update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateDocDto) { return this.svc.update(u, id, dto); }
  @Post(':id/confirm') @RequirePerms('document:confirm') confirm(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ConfirmDto) { return this.svc.confirm(u, id, dto); }
  @Post(':id/reject') @RequirePerms('document:confirm') reject(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.reject(u, id); }
  @Delete(':id') @RequirePerms('document:delete') remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.remove(u, id); }

  @Post(':id/versions') @RequirePerms('document:upload') @ApiConsumes('multipart/form-data')
  @UseInterceptors(BatchSizeInterceptor, FileInterceptor('file', { storage: memoryStorage(), limits, ...charset }))
  version(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: Express.Multer.File, @Body() dto: VersionDto) {
    if (!file) throw new BadRequestException('Chưa chọn file.');
    return this.svc.addVersion(u, id, file, dto.changeNote);
  }

  @Post(':id/versions/:n/restore') @RequirePerms('document:upload') restore(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('n', ParseIntPipe) n: number) { return this.svc.restoreVersion(u, id, n); }
  @Get(':id/activity') @RequirePerms('document:view') activity(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.activity(u, id); }

  @Get(':id/download') @RequirePerms('document:download')
  async download(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('version') version: string | undefined, @Query('inline') inline: string | undefined, @Res() res: Response) {
    const n = version ? parseInt(version, 10) : undefined;
    if (version && (!Number.isInteger(n) || n! < 1)) throw new BadRequestException('Phiên bản không hợp lệ.');
    const { stream, version: v } = await this.svc.fileFor(u, id, n);
    const asInline = inline === '1' && INLINE.has(v.mimeType);
    res.setHeader('Content-Type', asInline ? v.mimeType : 'application/octet-stream');
    res.setHeader('Content-Disposition', `${asInline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(v.fileName)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'private, no-store');
    stream.pipe(res);
  }
}
