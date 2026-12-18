import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { PageQuery } from '../../common/pagination';
import { IsIsoDate } from '../../common/validators';

const PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'URGENT'] as const;
const intT = () => Transform(({ value }) => (value === undefined || value === '' ? undefined : parseInt(value, 10)));

export class TaskQuery extends PageQuery {
  @IsOptional() @IsString() companyId?: string;
  @IsOptional() @IsString() groupName?: string;
  @IsOptional() @IsString() companyTagIds?: string;
  @IsOptional() @IsString() periodIds?: string;
  @IsOptional() @IsString() periodType?: string;
  @IsOptional() @intT() @IsInt() year?: number;
  @IsOptional() @intT() @IsInt() periodIndex?: number;
  @IsOptional() @IsString() from?: string;
  @IsOptional() @IsString() to?: string;
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsString() assigneeId?: string;
  @IsOptional() @IsString() reviewerId?: string;
  @IsOptional() @IsString() approverId?: string;
  @IsOptional() @IsString() taskGroup?: string;
  @IsOptional() @IsString() taskTypeId?: string;
  @IsOptional() @IsString() priority?: string;
  @IsOptional() @IsString() deadline?: string; // today|tomorrow|3d|7d|30d|overdue
  @IsOptional() @IsString() deadlineFrom?: string;
  @IsOptional() @IsString() deadlineTo?: string;
  @IsOptional() @IsString() tagIds?: string;
  @IsOptional() @IsString() mine?: string;
  @IsOptional() @IsString() unassigned?: string;
  @IsOptional() @IsString() noReviewer?: string;
  @IsOptional() @IsString() missingDocs?: string;
  @IsOptional() @IsString() format?: string;
  /** Bộ lọc nâng cao AND/OR (JSON, xem packages/shared/src/filter.ts). Luôn được gộp với phạm vi dữ liệu của người dùng. */
  @IsOptional() @IsString() @MaxLength(6000) filter?: string;
}

export class CreateTaskDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(300) title?: string;
  @IsUUID(undefined, { message: 'Vui lòng chọn doanh nghiệp.' }) companyId: string;
  @IsUUID(undefined, { message: 'Vui lòng chọn kỳ kê khai.' }) periodId: string;
  @IsUUID(undefined, { message: 'Vui lòng chọn loại công việc.' }) taskTypeId: string;
  @IsIsoDate({ message: 'Deadline không hợp lệ.' }) deadline: string;
  @IsOptional() @IsIsoDate() assignedDate?: string;
  @IsOptional() @IsUUID() assigneeId?: string;
  @IsOptional() @IsUUID() reviewerId?: string;
  @IsOptional() @IsUUID() approverId?: string;
  @IsOptional() @IsIn(PRIORITIES) priority?: (typeof PRIORITIES)[number];
  @IsOptional() @IsString() @MaxLength(10000) description?: string;
  @IsOptional() @IsUUID() checklistTemplateId?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @IsUUID(undefined, { each: true }) tagIds?: string[];
}

export class UpdateTaskDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(300) title?: string;
  @IsOptional() @IsString() @MaxLength(10000) description?: string;
  @IsOptional() @IsIn(PRIORITIES) priority?: (typeof PRIORITIES)[number];
  @IsOptional() @IsIsoDate() deadline?: string;
  @IsOptional() @IsUUID() assigneeId?: string | null;
  @IsOptional() @IsUUID() reviewerId?: string | null;
  @IsOptional() @IsUUID() approverId?: string | null;
  @IsOptional() @IsInt() @Min(0) @Max(100) progress?: number;
  @IsOptional() @IsInt() version?: number;
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class StatusDto {
  @IsString() to: string;
  @IsOptional() @IsString() @MaxLength(2000) note?: string;
  @IsOptional() @IsInt() version?: number;
}

export class GanttQuery extends TaskQuery {
  /** Khoảng hiển thị của Timeline (khác `from`/`to` của TaskQuery vốn lọc theo kỳ kê khai). */
  @IsIsoDate({ message: 'Ngày bắt đầu khoảng xem không hợp lệ.' }) rangeFrom: string;
  @IsIsoDate({ message: 'Ngày kết thúc khoảng xem không hợp lệ.' }) rangeTo: string;
}
export class BoardQuery extends TaskQuery {
  @IsOptional() @intT() @IsInt() @Min(1) @Max(100) perColumn?: number;
}
export class WorkloadQuery extends TaskQuery {
  @IsOptional() @intT() @IsInt() @Min(1) @Max(12) weeks?: number;
}

export const BULK_TASK_ACTIONS = ['assign', 'status', 'deadline', 'priority', 'tag', 'untag', 'archive'] as const;
export class BulkTaskDto {
  @IsOptional() @IsArray() @ArrayMaxSize(2000) @IsUUID(undefined, { each: true }) ids?: string[];
  @IsIn(BULK_TASK_ACTIONS as any) action: string;
  @IsOptional() params?: Record<string, any>;
  /** Chọn theo bộ lọc hiện tại (mọi trang) thay vì danh sách id; luôn bị giới hạn bởi phạm vi dữ liệu của người dùng. */
  @IsOptional() @IsBoolean() allMatching?: boolean;
  @IsOptional() @ValidateNested() @Type(() => TaskQuery) filter?: TaskQuery;
  /** true = chỉ kiểm tra và báo cáo, không ghi gì. */
  @IsOptional() @IsBoolean() dryRun?: boolean;
  /** true = chạy nền (tối đa 10.000 việc), theo dõi tiến độ qua GET /tasks/bulk/jobs/:id. */
  @IsOptional() @IsBoolean() background?: boolean;
}

export class ChecklistDto {
  @IsString() @MinLength(1) @MaxLength(200) name: string;
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) items?: string[];
}
export class ChecklistItemDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(500) title?: string;
  @IsOptional() @IsIn(['TODO', 'IN_PROGRESS', 'DONE', 'NOT_APPLICABLE']) status?: 'TODO' | 'IN_PROGRESS' | 'DONE' | 'NOT_APPLICABLE';
  @IsOptional() @IsString() @MaxLength(2000) note?: string;
  @IsOptional() @IsUUID() assigneeId?: string | null;
}
export class NewItemDto { @IsString() @MinLength(1) @MaxLength(500) title: string; }
export class CommentDto {
  @IsString() @MinLength(1, { message: 'Nội dung không được để trống.' }) @MaxLength(5000) body: string;
  @IsOptional() @IsUUID() parentId?: string;
}
export class TagIdsDto { @IsArray() @ArrayMaxSize(30) @IsUUID(undefined, { each: true }) tagIds: string[]; }
