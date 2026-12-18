import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsObject, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { PageQuery } from '../../common/pagination';

export class UploadDto {
  @IsOptional() @IsUUID() companyId?: string;
  @IsOptional() @IsUUID() periodId?: string;
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsUUID() taskId?: string;
  @IsOptional() @IsUUID() checklistItemId?: string;
  @IsOptional() @IsUUID() commentId?: string;
  @IsOptional() @IsUUID() clientRequestId?: string;
  @IsOptional() @IsString() @MaxLength(500) changeNote?: string;
  @IsOptional() @IsIn(['true', 'false']) allowDuplicate?: string;
}
export class VersionDto { @IsOptional() @IsString() @MaxLength(500) changeNote?: string; }
export class ConfirmDto {
  @IsUUID() companyId: string;
  @IsOptional() @IsUUID() periodId?: string;
  @IsUUID() categoryId: string;
  @IsOptional() @IsUUID() taskId?: string;
}
export class UpdateDocDto {
  @IsOptional() @IsString() @MaxLength(300) name?: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsUUID() periodId?: string;
  @IsOptional() @IsUUID() taskId?: string;
}
export class DocQuery extends PageQuery {
  @IsOptional() @IsString() companyId?: string;
  @IsOptional() @IsString() periodIds?: string;
  @IsOptional() @IsString() periodType?: string;
  @IsOptional() @IsString() year?: string;
  @IsOptional() @IsString() periodIndex?: string;
  @IsOptional() @IsString() from?: string;
  @IsOptional() @IsString() to?: string;
  @IsOptional() @IsString() categoryId?: string;
  @IsOptional() @IsString() taskId?: string;
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsString() uploaderId?: string;
  @IsOptional() @IsString() uploadedFrom?: string;
  @IsOptional() @IsString() uploadedTo?: string;
  @IsOptional() @IsString() smart?: string;
  @IsOptional() @IsString() unassigned?: string;
}

export class BulkDocDto {
  @IsIn(['delete', 'confirm', 'move']) action: 'delete' | 'confirm' | 'move';
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) ids?: string[];
  /** Áp cho mọi tài liệu khớp bộ lọc (tối đa 2.000) thay vì danh sách ids. */
  @IsOptional() @IsBoolean() allMatching?: boolean;
  @IsOptional() @IsObject() filter?: Record<string, any>;
  @IsOptional() @IsObject() params?: { companyId?: string; categoryId?: string; periodId?: string; taskId?: string };
}
export class ZipDto { @IsArray() @ArrayMaxSize(100) @IsUUID('all', { each: true }) ids: string[]; }
