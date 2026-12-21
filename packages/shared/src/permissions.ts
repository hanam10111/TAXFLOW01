export type DataScope = 'ALL' | 'TEAM' | 'DEPARTMENT' | 'ASSIGNED';

/** Danh mục quyền: key = module:action. */
export const PERMISSIONS: { key: string; module: string; description: string }[] = [
  ['dashboard:view', 'Xem dashboard'],
  ['company:view', 'Xem doanh nghiệp'], ['company:create', 'Thêm doanh nghiệp'], ['company:update', 'Sửa doanh nghiệp'],
  ['company:delete', 'Xóa (đưa vào thùng rác) doanh nghiệp'], ['company:lock', 'Khóa / mở khóa doanh nghiệp'],
  ['company:import', 'Import doanh nghiệp'], ['company:export', 'Export doanh nghiệp'], ['company:assign', 'Phân công nhân viên cho doanh nghiệp'],
  ['employee:view', 'Xem nhân viên'], ['employee:create', 'Thêm nhân viên'], ['employee:update', 'Sửa nhân viên'],
  ['employee:delete', 'Xóa nhân viên'], ['employee:lock', 'Khóa / mở khóa nhân viên, xem & thu hồi phiên đăng nhập'], ['employee:export', 'Xuất danh sách nhân viên'],
  ['role:manage', 'Quản lý vai trò & phân quyền'],
  ['team:view', 'Xem team'], ['team:manage', 'Quản lý team'],
  ['period:view', 'Xem kỳ kê khai'], ['period:manage', 'Tạo / sửa kỳ kê khai'],
  ['task:view', 'Xem công việc'], ['task:create', 'Tạo công việc'], ['task:update', 'Cập nhật công việc'],
  ['task:delete', 'Xóa công việc'], ['task:assign', 'Giao việc / đổi deadline / đổi người'],
  ['task:review', 'Kiểm tra hồ sơ / yêu cầu sửa'], ['task:approve', 'Phê duyệt'],
  ['task:override_status', 'Can thiệp trạng thái (quản lý)'], ['task:bulk', 'Thao tác hàng loạt'],
  ['task:export', 'Export công việc'], ['task:import', 'Import công việc'],
  ['template:view', 'Xem template'], ['template:manage', 'Quản lý template / tự động tạo việc'],
  ['checklist:update', 'Cập nhật checklist'], ['checklist:manage', 'Quản lý checklist template'],
  ['document:view', 'Xem tài liệu'], ['document:upload', 'Upload tài liệu'], ['document:download', 'Tải tài liệu'],
  ['document:delete', 'Xóa tài liệu'], ['document:confirm', 'Xác nhận phân loại tài liệu'],
  ['document:category_manage', 'Quản lý danh mục tài liệu'],
  ['deadline:view', 'Xem lịch thuế'], ['deadline:manage', 'Quản lý deadline / lịch thuế'],
  ['comment:create', 'Bình luận'], ['comment:moderate', 'Ghim / xóa bình luận người khác'],
  ['workflow:view', 'Xem workflow'], ['workflow:manage', 'Quản lý workflow'],
  ['automation:view', 'Xem automation'], ['automation:manage', 'Quản lý automation'],
  ['report:view', 'Xem báo cáo'], ['report:view_all', 'Xem báo cáo toàn hệ thống / quản trị'], ['report:export', 'Export báo cáo'],
  ['audit:view', 'Xem nhật ký hoạt động'],
  ['settings:manage', 'Cấu hình hệ thống'], ['notification:manage', 'Cấu hình quy tắc thông báo'],
  ['backup:manage', 'Backup / Restore'],
  ['request:view', 'Xem yêu cầu khách hàng'], ['request:manage', 'Xử lý yêu cầu khách hàng'],
  ['department:view', 'Xem phòng ban'], ['department:manage', 'Quản lý phòng ban'],
  ['obligation:view', 'Xem nghĩa vụ thuế của doanh nghiệp'], ['obligation:manage', 'Quản lý / xác nhận nghĩa vụ thuế của doanh nghiệp'],
  ['tag:manage', 'Quản lý tag'],
  ['trash:view', 'Xem thùng rác'], ['trash:restore', 'Khôi phục từ thùng rác'], ['trash:purge', 'Xóa vĩnh viễn'],
  ['ai:use', 'Dùng trợ lý AI'],
  ['billing:view', 'Xem gói dịch vụ, mức sử dụng và hóa đơn'], ['billing:manage', 'Yêu cầu đổi gói / hủy gia hạn'],
  ['support:manage', 'Xử lý phiếu hỗ trợ của cả tổ chức'], ['kb:manage', 'Quản lý kho kiến thức (hướng dẫn nội bộ)'],
  ['tool:use', 'Dùng công cụ nghiệp vụ (tờ khai hải quan, hóa đơn nước ngoài, tỷ giá, TaxAI)'],
].map(([key, description]) => ({ key, module: key.split(':')[0], description }));

const ALL = PERMISSIONS.map((p) => p.key);
const pick = (...prefixes: string[]) => ALL.filter((k) => prefixes.some((p) => (p.endsWith('*') ? k.startsWith(p.slice(0, -1)) : k === p)));
const except = (list: string[], ...remove: string[]) => list.filter((k) => !remove.includes(k));

export interface SystemRole { key: string; name: string; description: string; dataScope: DataScope; permissions: string[] }

export const SYSTEM_ROLES: SystemRole[] = [
  { key: 'SUPER_ADMIN', name: 'Super Admin', description: 'Toàn quyền hệ thống', dataScope: 'ALL', permissions: ALL },
  { key: 'ADMIN', name: 'Admin', description: 'Quản trị hệ thống', dataScope: 'ALL', permissions: except(ALL, 'trash:purge', 'backup:manage') },
  {
    key: 'CHIEF_ACCOUNTANT', name: 'Kế toán trưởng', description: 'Xem tất cả công ty, giao việc, kiểm tra, phê duyệt, xem báo cáo', dataScope: 'ALL',
    permissions: pick('dashboard:view', 'company:*', 'employee:view', 'team:*', 'period:*', 'task:*', 'template:*', 'checklist:*', 'document:*', 'deadline:*', 'comment:*',
      'workflow:view', 'automation:view', 'report:*', 'audit:view', 'request:*', 'tag:manage', 'trash:view', 'trash:restore', 'ai:use', 'tool:use', 'department:view', 'obligation:*')
,
  },
  {
    key: 'MANAGER', name: 'Quản lý', description: 'Trưởng nhóm: quản lý nhóm nhân viên, xem tiến độ, giao việc', dataScope: 'TEAM',
    permissions: pick('dashboard:view', 'company:view', 'company:update', 'company:assign', 'company:export', 'employee:view', 'team:view', 'period:view',
      'task:view', 'task:create', 'task:update', 'task:assign', 'task:review', 'task:bulk', 'task:export', 'task:override_status', 'template:view',
      'checklist:update', 'document:view', 'document:upload', 'document:download', 'document:confirm', 'deadline:view', 'comment:create', 'comment:moderate',
      'report:view', 'report:export', 'request:*', 'trash:view', 'ai:use', 'tool:use', 'department:view', 'obligation:*'),
  },
  {
    key: 'REVIEWER', name: 'Kiểm tra', description: 'Kiểm tra hồ sơ, yêu cầu sửa, duyệt', dataScope: 'ASSIGNED',
    permissions: pick('dashboard:view', 'company:view', 'period:view', 'task:view', 'task:update', 'task:review', 'task:approve', 'checklist:update',
      'document:view', 'document:upload', 'document:download', 'document:confirm', 'deadline:view', 'comment:create', 'report:view', 'request:view', 'ai:use', 'tool:use', 'department:view', 'obligation:view'),
  },
  // ── Vai trò mẫu theo MASTER PROMPT V5 §IV.2 (Trưởng nhóm = MANAGER; Nhân viên kiểm tra = REVIEWER; Tenant Owner/Admin = SUPER_ADMIN/ADMIN) ──
  {
    key: 'ACCOUNTANT', name: 'Kế toán viên', description: 'Thực hiện việc được giao, tạo việc, tải & xác nhận tài liệu, xử lý yêu cầu khách hàng', dataScope: 'ASSIGNED',
    permissions: pick('dashboard:view', 'company:view', 'period:view', 'task:view', 'task:create', 'task:update', 'task:export', 'checklist:update', 'document:view', 'document:upload',
      'document:download', 'document:confirm', 'deadline:view', 'comment:create', 'report:view', 'request:view', 'request:manage', 'ai:use', 'tool:use', 'department:view', 'obligation:view'),
  },
  {
    key: 'DATA_ENTRY', name: 'Nhân viên nhập liệu', description: 'Nhập liệu, tải tài liệu lên và cập nhật checklist của việc được giao; không tải xuống, không dùng công cụ/AI', dataScope: 'ASSIGNED',
    permissions: pick('dashboard:view', 'company:view', 'period:view', 'task:view', 'task:update', 'checklist:update', 'document:view', 'document:upload', 'deadline:view', 'comment:create', 'request:view'),
  },
  {
    key: 'INTERNAL_AUDITOR', name: 'Kiểm soát nội bộ', description: 'Chỉ xem toàn bộ công việc, báo cáo, nhật ký hoạt động; không sửa dữ liệu nghiệp vụ', dataScope: 'ALL',
    permissions: pick('dashboard:view', 'company:view', 'employee:view', 'team:view', 'period:view', 'task:view', 'task:export', 'template:view', 'document:view', 'document:download', 'deadline:view',
      'comment:create', 'workflow:view', 'automation:view', 'report:view', 'report:view_all', 'report:export', 'audit:view', 'request:view', 'trash:view', 'department:view', 'obligation:view'),
  },
  {
    key: 'REPORT_VIEWER', name: 'Người chỉ xem báo cáo', description: 'Xem dashboard và báo cáo toàn tổ chức (ví dụ chủ doanh nghiệp, đối tác); không xuất, không sửa', dataScope: 'ALL',
    permissions: pick('dashboard:view', 'company:view', 'period:view', 'deadline:view', 'report:view', 'report:view_all'),
  },
  {
    key: 'STAFF', name: 'Nhân viên', description: 'Xem việc được giao, upload tài liệu, cập nhật tiến độ, comment', dataScope: 'ASSIGNED',
    permissions: pick('dashboard:view', 'company:view', 'period:view', 'task:view', 'task:update', 'checklist:update', 'document:view', 'document:upload',
      'document:download', 'deadline:view', 'comment:create', 'report:view', 'request:view', 'request:manage', 'ai:use', 'tool:use', 'department:view', 'obligation:view'),
  },
];
