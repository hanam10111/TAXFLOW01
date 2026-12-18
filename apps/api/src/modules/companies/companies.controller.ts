import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { IsArray, IsIn, IsUUID, ValidateNested, ArrayMaxSize } from 'class-validator';
import { Type } from 'class-transformer';
import { CurrentUser, RequirePerms } from '../../common/decorators';
import { AuthUser } from '../../common/auth.types';
import { sendTable } from '../../common/excel.util';
import { BranchDto, BulkAssignDto, BulkCompanyDto, CompanyDto, CompanyQuery, ContactDto, DuplicateDto, MemberAssignDto, MergeDto } from './companies.dto';
import { PageQuery } from '../../common/pagination';
import { CompanyWorkspaceService } from './company-workspace.service';
import { CompaniesService } from './companies.service';
import { CompaniesExport } from './companies.export';
import { CompanyArchiveService } from './company-archive.service';

class MembersDto { @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => MemberAssignDto) members: MemberAssignDto[]; }
class TagsDto { @IsArray() @ArrayMaxSize(50) @IsUUID(undefined, { each: true }) tagIds: string[]; }

@ApiTags('companies') @ApiBearerAuth() @Controller('companies')
export class CompaniesController {
  constructor(private svc: CompaniesService, private exp: CompaniesExport, private ws: CompanyWorkspaceService, private archive: CompanyArchiveService) {}

  @Get() @RequirePerms('company:view') list(@CurrentUser() u: AuthUser, @Query() q: CompanyQuery) { return this.svc.list(u, q); }
  @Get('lookup') @RequirePerms('company:view') lookup(@CurrentUser() u: AuthUser, @Query('q') q = '') { return this.svc.lookup(u, q); }
  @Get('facets') @RequirePerms('company:view') facets(@CurrentUser() u: AuthUser) { return this.svc.facets(u); }
  @Get('export') @RequirePerms('company:export') async export(@CurrentUser() u: AuthUser, @Query() q: CompanyQuery, @Res() res: Response) {
    const { cols, rows } = await this.exp.rows(u, q); return sendTable(res, q.format, 'doanh-nghiep', cols, rows);
  }
  @Get('contacts/export') @RequirePerms('company:export') async exportContacts(@CurrentUser() u: AuthUser, @Query() q: CompanyQuery, @Res() res: Response) {
    const { cols, rows } = await this.ws.exportContacts(u, q); return sendTable(res, q.format, 'nguoi-lien-he', cols as any, rows as any);
  }
  @Get('duplicates') @RequirePerms('company:view') duplicates(@CurrentUser() u: AuthUser) { return this.ws.duplicates(u); }
  @Post('merge') @RequirePerms('company:update', 'company:delete') merge(@CurrentUser() u: AuthUser, @Body() dto: MergeDto) { return this.ws.merge(u, dto); }
  @Post('bulk') @RequirePerms('company:update') bulk(@CurrentUser() u: AuthUser, @Body() dto: BulkCompanyDto) { return this.svc.bulk(u, dto); }
  @Post('bulk-assign') @RequirePerms('company:assign') bulkAssign(@CurrentUser() u: AuthUser, @Body() dto: BulkAssignDto) { return this.svc.bulkAssign(u, dto); }
  @Post() @RequirePerms('company:create') create(@CurrentUser() u: AuthUser, @Body() dto: CompanyDto) { return this.svc.create(u, dto); }
  @Get(':id') @RequirePerms('company:view') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.get(u, id); }
  @Get(':id/overview') @RequirePerms('company:view') overview(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.overview(u, id); }
  @Get(':id/contacts') @RequirePerms('company:view') contacts(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.ws.contacts(u, id); }
  @Post(':id/contacts') @RequirePerms('company:update') addContact(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ContactDto) { return this.ws.addContact(u, id, dto); }
  @Put(':id/contacts/:contactId') @RequirePerms('company:update') updateContact(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('contactId', ParseUUIDPipe) cid: string, @Body() dto: ContactDto) { return this.ws.updateContact(u, id, cid, dto); }
  @Delete(':id/contacts/:contactId') @RequirePerms('company:update') removeContact(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('contactId', ParseUUIDPipe) cid: string) { return this.ws.removeContact(u, id, cid); }
  @Get(':id/branches') @RequirePerms('company:view') branches(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.ws.branches(u, id); }
  @Post(':id/branches') @RequirePerms('company:update') addBranch(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: BranchDto) { return this.ws.addBranch(u, id, dto); }
  @Put(':id/branches/:branchId') @RequirePerms('company:update') updateBranch(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('branchId', ParseUUIDPipe) bid: string, @Body() dto: BranchDto) { return this.ws.updateBranch(u, id, bid, dto); }
  @Delete(':id/branches/:branchId') @RequirePerms('company:update') removeBranch(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('branchId', ParseUUIDPipe) bid: string) { return this.ws.removeBranch(u, id, bid); }
  @Get(':id/delete-preview') @RequirePerms('company:view') deletePreview(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.archive.deletePreview(u, id); }
  /** Bản sao hồ sơ (ZIP) để tải về trước khi xóa. `files=false` bỏ file tài liệu. */
  @Get(':id/archive') @RequirePerms('company:export') async archiveZip(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('files') files: string | undefined, @Res() res: Response) {
    const r = await this.archive.build(u, id, { files: files !== 'false' });
    res.setHeader('Content-Type', 'application/zip'); res.setHeader('Content-Disposition', `attachment; filename="${r.fileName}"`); res.setHeader('X-Archive-Files', r.withFiles ? 'included' : 'metadata-only'); res.setHeader('Cache-Control', 'no-store');
    res.end(r.buffer);
  }
  @Get(':id/activity') @RequirePerms('company:view') activity(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query() q: PageQuery) { return this.ws.activity(u, id, q); }
  @Get(':id/periods') @RequirePerms('company:view') periods(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.ws.periods(u, id); }
  @Get(':id/deadlines') @RequirePerms('company:view') deadlines(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.ws.deadlines(u, id); }
  @Put(':id') @RequirePerms('company:update') update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CompanyDto) { return this.svc.update(u, id, dto); }
  @Put(':id/members') @RequirePerms('company:assign') members(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MembersDto) { return this.svc.setMembers(u, id, dto.members); }
  @Put(':id/tags') @RequirePerms('company:update') tags(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TagsDto) { return this.svc.setTags(u, id, dto.tagIds); }
  @Post(':id/lock') @RequirePerms('company:lock') lock(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.setLocked(u, id, true); }
  @Post(':id/unlock') @RequirePerms('company:lock') unlock(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.setLocked(u, id, false); }
  @Post(':id/duplicate') @RequirePerms('company:create') duplicate(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DuplicateDto) { return this.svc.duplicate(u, id, dto); }
  @Delete(':id') @RequirePerms('company:delete') remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.remove(u, id); }
}
