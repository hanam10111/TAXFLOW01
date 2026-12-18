import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';
import { CurrentUser, RequirePerms } from '../../common/decorators';
import { AuthUser } from '../../common/auth.types';
import { sendTable } from '../../common/excel.util';
import { BulkEmployeesDto, CreateEmployeeDto, EmployeeQuery, UpdateEmployeeDto, UsersService } from './users.service';

class TransferDto { @IsUUID() toUserId: string; }
class DeleteQuery { @IsOptional() @IsUUID() transferTo?: string; }

const EXPORT_COLS = [
  { header: 'Họ tên', key: 'fullName', width: 26 }, { header: 'Email', key: 'email', width: 30 }, { header: 'Điện thoại', key: 'phone', width: 16 }, { header: 'Vai trò', key: 'role', width: 20 },
  { header: 'Phạm vi dữ liệu', key: 'scope', width: 18 }, { header: 'Phòng ban', key: 'department', width: 22 }, { header: 'Chức vụ', key: 'position', width: 20 }, { header: 'Team', key: 'teams', width: 26 },
  { header: 'Số DN phụ trách', key: 'companies', width: 14 }, { header: 'Việc đang mở', key: 'openTasks', width: 13 }, { header: 'Trạng thái', key: 'status', width: 16 }, { header: 'Ngày vào', key: 'startDate', width: 12 }, { header: 'Đăng nhập gần nhất', key: 'lastLogin', width: 20 },
];

@ApiTags('employees') @ApiBearerAuth() @Controller('employees')
export class UsersController {
  constructor(private svc: UsersService) {}
  @Get() @RequirePerms('employee:view') list(@CurrentUser() u: AuthUser, @Query() q: EmployeeQuery) { return this.svc.list(u, q); }
  @Get('export') @RequirePerms('employee:export') async export(@CurrentUser() u: AuthUser, @Query() q: EmployeeQuery, @Res() res: Response) { return sendTable(res, q.format, 'nhan-vien', EXPORT_COLS, await this.svc.exportRows(u, q)); }
  @Post('bulk') @RequirePerms('employee:view') bulk(@CurrentUser() u: AuthUser, @Body() dto: BulkEmployeesDto) { return this.svc.bulk(u, dto); }
  @Get(':id/workspace') @RequirePerms('employee:view') workspace(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.workspace(u, id); }
  @Get(':id/sessions') @RequirePerms('employee:lock') sessions(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.sessions(u, id); }
  @Post(':id/logout-all') @RequirePerms('employee:lock') logoutAll(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.forceLogout(u, id); }
  @Delete(':id/sessions/:sid') @RequirePerms('employee:lock') revokeOne(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('sid', ParseUUIDPipe) sid: string) { return this.svc.forceLogout(u, id, sid); }
  @Get(':id') @RequirePerms('employee:view') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.get(u, id); }
  @Post() @RequirePerms('employee:create') create(@CurrentUser() u: AuthUser, @Body() dto: CreateEmployeeDto) { return this.svc.create(u, dto); }
  @Put(':id') @RequirePerms('employee:update') update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateEmployeeDto) { return this.svc.update(u, id, dto); }
  @Post(':id/lock') @RequirePerms('employee:lock') lock(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.setLocked(u, id, true); }
  @Post(':id/unlock') @RequirePerms('employee:lock') unlock(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.setLocked(u, id, false); }
  @Post(':id/reset-2fa') @RequirePerms('employee:update') reset2fa(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.reset2fa(u, id); }
  @Post(':id/reset-password') @RequirePerms('employee:update') reset(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.resetPassword(u, id); }
  @Post(':id/transfer') @RequirePerms('employee:update', 'company:assign') transfer(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TransferDto) { return this.svc.transfer(u, id, dto.toUserId); }
  @Delete(':id') @RequirePerms('employee:delete') remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query() q: DeleteQuery) { return this.svc.remove(u, id, q.transferTo); }
}
