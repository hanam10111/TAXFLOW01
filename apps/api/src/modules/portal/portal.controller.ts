import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Res, UploadedFiles, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { FilesInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';
import { memoryStorage } from 'multer';
import type { Response } from 'express';
import { Public } from '../../common/decorators';
import { BatchSizeInterceptor } from '../documents/documents.controller';
import { CurrentClient, PortalGuard, PortalUser } from './portal.common';
import { PortalService } from './portal.service';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
class PageDto { @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10_000) page?: number; @IsOptional() @IsIn(['open', 'closed', 'done']) view?: string; }
class PortalRequestDto {
  @Transform(trim) @IsString() @MinLength(2, { message: 'Tiêu đề quá ngắn.' }) @MaxLength(300) title: string;
  @IsOptional() @IsString() @MaxLength(5000) content?: string;
}
class PortalMessageDto { @Transform(trim) @IsString() @MinLength(1, { message: 'Vui lòng nhập nội dung.' }) @MaxLength(5000) body: string; }
class PortalUploadDto { @IsOptional() @IsUUID() requestId?: string; @IsOptional() @IsString() @MaxLength(500) note?: string; }

/** API cho tài khoản khách. Không dùng quyền nội bộ: mọi dữ liệu bị khóa theo doanh nghiệp của phiên đăng nhập (PortalGuard). */
@ApiTags('portal')
@ApiBearerAuth()
@Public()
@UseGuards(PortalGuard)
@Controller('portal')
export class PortalController {
  constructor(private svc: PortalService) {}

  @Get('overview') overview(@CurrentClient() c: PortalUser) { return this.svc.overview(c); }
  @Get('progress') progress(@CurrentClient() c: PortalUser, @Query() q: PageDto) { return this.svc.progress(c, q.page ?? 1, q.view === 'done' ? 'done' : 'open'); }

  @Get('requests') requests(@CurrentClient() c: PortalUser, @Query() q: PageDto) { return this.svc.requests(c, q.page ?? 1, q.view === 'closed' ? 'closed' : 'open'); }
  @Get('requests/:id') request(@CurrentClient() c: PortalUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.request(c, id); }
  @Throttle({ default: { limit: 10, ttl: 60_000 } }) @Post('requests') create(@CurrentClient() c: PortalUser, @Body() dto: PortalRequestDto) { return this.svc.createRequest(c, dto); }
  @Throttle({ default: { limit: 30, ttl: 60_000 } }) @Post('requests/:id/messages') reply(@CurrentClient() c: PortalUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PortalMessageDto) { return this.svc.reply(c, id, dto.body); }

  @Get('documents') documents(@CurrentClient() c: PortalUser, @Query() q: PageDto) { return this.svc.documents(c, q.page ?? 1); }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @HttpCode(201) @Post('documents') @ApiConsumes('multipart/form-data')
  @UseInterceptors(BatchSizeInterceptor, FilesInterceptor('files', 20, { storage: memoryStorage(), limits: { fileSize: Number(process.env.MAX_UPLOAD_MB ?? 100) * 1024 * 1024, files: 20 }, defParamCharset: 'utf8' } as any))
  upload(@CurrentClient() c: PortalUser, @UploadedFiles() files: Express.Multer.File[], @Body() dto: PortalUploadDto) { return this.svc.upload(c, files, dto); }

  @Get('documents/:id/download')
  async download(@CurrentClient() c: PortalUser, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const { stream, fileName } = await this.svc.file(c, id);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'private, no-store');
    stream.pipe(res);
  }
}
