import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength, ValidateNested } from 'class-validator';
import { PageQuery } from '../../common/pagination';
import { IsIsoDate } from '../../common/validators';

export const TAXCODE_RE = /^\d{10}(-?\d{3})?$/;
const MEMBER_ROLES = ['PRIMARY', 'ASSISTANT', 'REVIEWER', 'APPROVER', 'VIEWER'] as const;

export class MemberAssignDto {
  @IsUUID() userId: string;
  @IsIn(MEMBER_ROLES) memberRole: (typeof MEMBER_ROLES)[number];
}

export class CompanyDto {
  @IsOptional() @IsString() @MaxLength(30) @Matches(/^[A-Za-z0-9._-]+$/, { message: 'Mã chỉ gồm chữ, số, . _ -' }) code?: string;
  @IsString() @MinLength(2, { message: 'Tên doanh nghiệp quá ngắn.' }) @MaxLength(300) name: string;
  @IsString() @Matches(TAXCODE_RE, { message: 'Mã số thuế phải gồm 10 hoặc 13 chữ số.' }) taxCode: string;
  @IsOptional() @IsString() @MaxLength(100) businessType?: string;
  @IsOptional() @IsString() @MaxLength(200) industry?: string;
  @IsOptional() @IsString() @MaxLength(500) address?: string;
  @IsOptional() @IsString() @MaxLength(200) legalRepresentative?: string;
  @IsOptional() @IsString() @MaxLength(100) groupName?: string;
  @IsOptional() @IsString() @MaxLength(100) servicePackage?: string;
  @IsOptional() @IsIsoDate() serviceStartDate?: string;
  @IsOptional() @IsIsoDate() serviceEndDate?: string;
  @IsOptional() @IsIn(['ACTIVE', 'SUSPENDED', 'TERMINATED']) status?: 'ACTIVE' | 'SUSPENDED' | 'TERMINATED';
  @IsOptional() @IsString() @MaxLength(5000) notes?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => MemberAssignDto) members?: MemberAssignDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsUUID(undefined, { each: true }) tagIds?: string[];
}

export class CompanyQuery extends PageQuery {
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsString() groupName?: string;
  @IsOptional() @IsString() industry?: string;
  @IsOptional() @IsString() businessType?: string;
  @IsOptional() @IsString() riskLevel?: string;
  @IsOptional() @IsString() tagIds?: string;
  @IsOptional() @IsString() assigneeId?: string;
  @IsOptional() @IsString() teamId?: string;
  @IsOptional() @IsString() unassigned?: string;
  @IsOptional() @IsString() hasOverdue?: string;
  @IsOptional() @IsString() isLocked?: string;
  @IsOptional() @IsString() format?: string;
  /** Xuất đúng các doanh nghiệp đã chọn (danh sách id, phân cách bằng dấu phẩy). */
  @IsOptional() @IsString() ids?: string;
  /** Các cột cần xuất (khóa cột, phân cách bằng dấu phẩy); bỏ trống = tất cả. */
  @IsOptional() @IsString() columns?: string;
}

export class ContactDto {
  @IsString() @MinLength(2, { message: 'Tên người liên hệ quá ngắn.' }) @MaxLength(200) fullName: string;
  @IsOptional() @IsString() @MaxLength(100) position?: string;
  @IsOptional() @IsString() @MaxLength(200) @Matches(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, { message: 'Email không hợp lệ.' }) email?: string;
  @IsOptional() @IsString() @MaxLength(40) @Matches(/^[0-9 +().-]{6,40}$/, { message: 'Số điện thoại không hợp lệ.' }) phone?: string;
  @IsOptional() @IsBoolean() isPrimary?: boolean;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}

export const BRANCH_KINDS = ['BRANCH', 'REP_OFFICE', 'BUSINESS_LOCATION', 'WAREHOUSE', 'FACTORY', 'OTHER'] as const;
export class BranchDto {
  @IsOptional() @IsString() @MaxLength(30) @Matches(/^[A-Za-z0-9._-]{1,30}$/, { message: 'Mã chi nhánh chỉ gồm chữ, số, . _ -' }) code?: string;
  @IsString() @MinLength(2, { message: 'Tên chi nhánh quá ngắn.' }) @MaxLength(250) name: string;
  @IsOptional() @IsIn(BRANCH_KINDS) kind?: (typeof BRANCH_KINDS)[number];
  /** MST đơn vị phụ thuộc: 10 số đầu trùng MST doanh nghiệp, kèm 3 số cuối (VD 0312345678-001). */
  @IsOptional() @IsString() @MaxLength(20) taxCode?: string | null;
  @IsOptional() @IsString() @MaxLength(500) address?: string;
  @IsOptional() @IsString() @MaxLength(100) province?: string;
  @IsOptional() @IsString() @MaxLength(200) managerName?: string;
  @IsOptional() @IsString() @MaxLength(40) @Matches(/^[0-9 +().-]{6,40}$/, { message: 'Số điện thoại không hợp lệ.' }) phone?: string;
  @IsOptional() @IsString() @MaxLength(200) @Matches(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, { message: 'Email không hợp lệ.' }) email?: string;
  @IsOptional() @IsIn(['ACTIVE', 'CLOSED']) status?: 'ACTIVE' | 'CLOSED';
  @IsOptional() @IsIsoDate() openedAt?: string | null;
  @IsOptional() @IsIsoDate() closedAt?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}

export class DuplicateDto {
  @IsString() @MinLength(2) name: string;
  @IsString() @Matches(TAXCODE_RE, { message: 'Mã số thuế phải gồm 10 hoặc 13 chữ số.' }) taxCode: string;
  @IsOptional() @IsString() code?: string;
  @IsOptional() @IsBoolean() copyMembers?: boolean;
}

export class BulkCompanyDto {
  @IsOptional() @IsArray() @ArrayMaxSize(5000) @IsUUID(undefined, { each: true }) ids?: string[];
  /** Chọn "tất cả kết quả của bộ lọc" (không chỉ trang hiện tại): máy chủ tự tính danh sách theo bộ lọc + quyền truy cập. */
  @IsOptional() @IsBoolean() allMatching?: boolean;
  @IsOptional() filter?: Record<string, string>;
  /** true = chỉ xem trước: đếm số doanh nghiệp sẽ bị tác động / bị bỏ qua, KHÔNG ghi gì. */
  @IsOptional() @IsBoolean() dryRun?: boolean;
  @IsIn(['assign', 'unassign', 'tag', 'untag', 'status', 'lock', 'unlock', 'archive', 'group', 'package']) action: string;
  @IsOptional() params?: Record<string, any>;
}

export class BulkAssignDto {
  @IsOptional() @IsArray() @ArrayMaxSize(5000) @IsUUID(undefined, { each: true }) companyIds?: string[];
  @IsOptional() @IsString() groupName?: string;
  @IsOptional() @IsString() industry?: string;
  @IsUUID() userId: string;
  @IsIn(MEMBER_ROLES) memberRole: (typeof MEMBER_ROLES)[number];
  @IsOptional() @IsIn(['add', 'replace']) mode?: 'add' | 'replace';
}

export class MergeDto {
  @IsUUID() keepId: string;
  @IsArray() @ArrayMaxSize(10) @IsUUID(undefined, { each: true }) mergeIds: string[];
  @IsOptional() @IsBoolean() dryRun?: boolean;
}
