export const TASK_STATUSES = ['NOT_STARTED','ASSIGNED','IN_PROGRESS','WAITING_DOCS','WAITING_REVIEW','WAITING_APPROVAL','NEEDS_REVISION','COMPLETED','LOCKED','CANCELLED'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
/** Trạng thái đã kết thúc (không còn bị coi là quá hạn). */
export const DONE_STATUSES: TaskStatus[] = ['COMPLETED', 'LOCKED', 'CANCELLED'];
export const OPEN_STATUSES: TaskStatus[] = TASK_STATUSES.filter((s) => !DONE_STATUSES.includes(s));

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  NOT_STARTED: 'Chưa bắt đầu', ASSIGNED: 'Đã giao', IN_PROGRESS: 'Đang thực hiện', WAITING_DOCS: 'Chờ bổ sung hồ sơ',
  WAITING_REVIEW: 'Chờ kiểm tra', WAITING_APPROVAL: 'Chờ phê duyệt', NEEDS_REVISION: 'Cần sửa', COMPLETED: 'Hoàn thành', LOCKED: 'Đã khóa', CANCELLED: 'Hủy',
};
export const PRIORITY_LABEL = { LOW: 'Thấp', NORMAL: 'Bình thường', HIGH: 'Cao', URGENT: 'Khẩn cấp' } as const;
export const TASK_GROUP_LABEL = {
  GTGT: 'Thuế GTGT', TNCN: 'Thuế TNCN', TNDN: 'Thuế TNDN', HDDT: 'Hóa đơn điện tử', BCTC: 'Báo cáo tài chính', QUYET_TOAN: 'Quyết toán thuế',
  LAO_DONG: 'Lao động', BHXH: 'BHXH', KE_TOAN: 'Kế toán', NGAN_HANG: 'Ngân hàng', CONG_NO: 'Công nợ', KHAC: 'Khác',
} as const;
export const COMPANY_STATUS_LABEL = { ACTIVE: 'Đang hoạt động', SUSPENDED: 'Tạm ngừng', TERMINATED: 'Đã kết thúc' } as const;
export const RISK_LABEL = { LOW: 'Thấp', MEDIUM: 'Trung bình', HIGH: 'Cao', CRITICAL: 'Nghiêm trọng' } as const;
export const MEMBER_ROLE_LABEL = { PRIMARY: 'Phụ trách chính', ASSISTANT: 'Hỗ trợ', REVIEWER: 'Kiểm tra', APPROVER: 'Phê duyệt', VIEWER: 'Chỉ xem' } as const;

/** Mức cảnh báo deadline. */
export type DeadlineLevel = 'normal' | 'soon' | 'urgent' | 'overdue' | 'done';
export const ALERT_DAYS_DEFAULT = [30, 15, 7, 3, 1, 0];

export const AUTOMATION_TRIGGERS = {
  TASK_CREATED: 'Khi tạo công việc',
  STATUS_CHANGED: 'Khi đổi trạng thái',
  DEADLINE_APPROACHING: 'Khi sắp đến hạn (còn N ngày)',
  TASK_OVERDUE: 'Khi quá hạn',
  DOCUMENT_UPLOADED: 'Khi upload tài liệu',
  DOCS_COMPLETE: 'Khi đủ hồ sơ bắt buộc',
} as const;
export const AUTOMATION_ACTIONS = {
  NOTIFY: 'Gửi thông báo',
  SET_STATUS: 'Chuyển trạng thái',
  SET_PRIORITY: 'Đổi mức ưu tiên',
  ADD_TAG: 'Gắn tag',
  ASSIGN_REVIEWER: 'Gán người kiểm tra',
} as const;
export const NOTIFY_RECIPIENTS = ['ASSIGNEE', 'REVIEWER', 'APPROVER', 'ASSIGNER', 'CHIEF', 'MANAGER'] as const;
export const NOTIFY_RECIPIENT_LABEL: Record<string, string> = { ASSIGNEE: 'Người thực hiện', REVIEWER: 'Người kiểm tra', APPROVER: 'Người phê duyệt', ASSIGNER: 'Người giao việc', CHIEF: 'Kế toán trưởng', MANAGER: 'Quản lý' };
/** Nhãn tiếng Việt cho các bảng xuất hiện trong bản xem trước khôi phục. */
export const BACKUP_TABLE_LABEL: Record<string, string> = {
  tags: 'Tag', tax_periods: 'Kỳ kê khai', task_types: 'Loại công việc', task_type_required_docs: 'Hồ sơ bắt buộc theo loại việc', checklist_templates: 'Mẫu checklist',
  checklist_template_items: 'Mục mẫu checklist', task_templates: 'Template công việc', companies: 'Doanh nghiệp', task_template_companies: 'Phạm vi template', company_members: 'Nhân sự phụ trách doanh nghiệp',
  company_tags: 'Tag doanh nghiệp', tasks: 'Công việc', task_tags: 'Tag công việc', task_checklists: 'Checklist công việc', checklist_items: 'Mục checklist', task_required_documents: 'Hồ sơ bắt buộc của công việc',
  task_events: 'Lịch sử công việc', client_requests: 'Yêu cầu khách hàng', deadlines: 'Lịch thuế / deadline', documents: 'Tài liệu', document_versions: 'Phiên bản tài liệu', comments: 'Bình luận', document_categories: 'Danh mục tài liệu',
};

export const NOTIFICATION_EVENTS: Record<string, string> = {
  'task.assigned': 'Được giao việc mới',
  'task.created': 'Công việc mới',
  'task.review_requested': 'Công việc chờ kiểm tra',
  'task.approval_requested': 'Công việc chờ phê duyệt',
  'task.needs_revision': 'Công việc cần sửa',
  'task.completed': 'Công việc hoàn thành',
  'task.overdue': 'Công việc quá hạn',
  'deadline.alert': 'Deadline sắp đến',
  'deadline.milestone': 'Mốc hạn nộp (luật định/tùy chỉnh) sắp đến',
  'document.needs_confirmation': 'Tài liệu cần xác nhận',
  'mention': 'Được nhắc tên trong bình luận',
  'client.submitted': 'Khách hàng gửi yêu cầu / tài liệu',
};

const AUDIT_OBJ: Record<string, string> = {
  auth: 'Tài khoản', automation: 'Automation', backup: 'Sao lưu', checklist: 'Checklist', checklist_template: 'Mẫu checklist', comment: 'Bình luận', company: 'Doanh nghiệp',
  deadline: 'Deadline', department: 'Phòng ban', tax_obligation: 'Nghĩa vụ thuế', doc_category: 'Danh mục tài liệu', document: 'Tài liệu', employee: 'Nhân viên', import: 'Import', notification_rule: 'Quy tắc thông báo', org: 'Tổ chức',
  period: 'Kỳ kê khai', request: 'Yêu cầu khách hàng', role: 'Vai trò', settings: 'Cấu hình', tag: 'Tag', task: 'Công việc', task_type: 'Loại công việc', team: 'Team',
  template: 'Template', tool: 'Công cụ', portal: 'Cổng khách hàng', trash: 'Thùng rác', workflow: 'Workflow',
};
const AUDIT_VERB: Record<string, string> = {
  login: 'đăng nhập', login_failed: 'đăng nhập thất bại', logout: 'đăng xuất', change_password: 'đổi mật khẩu', create: 'tạo', update: 'cập nhật', delete: 'xóa', confirm: 'xác nhận',
  reject: 'từ chối', upload: 'tải lên', download: 'tải xuống', version: 'thêm phiên bản', status: 'đổi trạng thái', tags: 'gán tag', members: 'cập nhật thành viên', companies: 'cập nhật doanh nghiệp',
  bulk_assign: 'phân công hàng loạt', duplicate: 'nhân bản', restore: 'khôi phục', purge: 'xóa vĩnh viễn', generate: 'sinh việc', generate_year: 'sinh kỳ cả năm', toggle: 'bật/tắt',
  reset_password: 'đặt lại mật khẩu', transfer: 'chuyển giao', setup: 'thiết lập ban đầu', default: 'đặt mặc định', from_template: 'tạo từ mẫu', item: 'cập nhật mục', assign_reviewer: 'gán người kiểm tra',
  set_priority: 'đổi ưu tiên', invite: 'mời', invite_resend: 'gửi lại lời mời', lock: 'khóa', unlock: 'mở khóa', remove: 'gỡ', request_create: 'gửi yêu cầu', message: 'trả lời', share: 'chia sẻ cho khách', unshare: 'ngừng chia sẻ', set_status: 'đổi trạng thái', run: 'chạy', cancel: 'dừng', taxai_open: 'mở TaxAI',
};
/** "task.status" → "Công việc · đổi trạng thái". Mã không biết giữ nguyên. */
export function auditActionLabel(code: string): string {
  const [o, ...rest] = code.split('.'); const v = rest.join('.');
  if (!AUDIT_OBJ[o] || !AUDIT_VERB[v]) return code;
  return `${AUDIT_OBJ[o]} · ${AUDIT_VERB[v]}`;
}
