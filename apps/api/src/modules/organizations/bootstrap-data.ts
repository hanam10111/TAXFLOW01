import { TaskGroup, TaskStatus } from '@prisma/client';

/** Danh mục tài liệu mặc định (13 thư mục Document Vault). Đây là cấu hình hệ thống, không phải dữ liệu demo. */
export const DEFAULT_CATEGORIES: { key: string; name: string; requiresPeriod: boolean; keywords: string[] }[] = [
  { key: 'LEGAL', name: 'Hồ sơ pháp lý', requiresPeriod: false, keywords: ['giay phep', 'dang ky kinh doanh', 'dkkd', 'dieu le', 'phap ly', 'giay chung nhan'] },
  { key: 'CONTRACT', name: 'Hợp đồng', requiresPeriod: false, keywords: ['hop dong', 'contract', 'phu luc hd', 'thanh ly'] },
  { key: 'INVOICE', name: 'Hóa đơn', requiresPeriod: true, keywords: ['hoa don', 'invoice', 'hddt', 'einvoice'] },
  { key: 'PURCHASE_LIST', name: 'Bảng kê mua vào', requiresPeriod: true, keywords: ['bang ke mua vao', 'ke mua vao', 'mua vao', 'purchase'] },
  { key: 'SALES_LIST', name: 'Bảng kê bán ra', requiresPeriod: true, keywords: ['bang ke ban ra', 'ke ban ra', 'ban ra', 'sales'] },
  { key: 'BANK_STATEMENT', name: 'Sao kê ngân hàng', requiresPeriod: true, keywords: ['sao ke', 'ngan hang', 'bank statement', 'statement', 'vcb', 'bidv', 'techcombank', 'mb bank', 'acb'] },
  { key: 'PAYROLL', name: 'Bảng lương', requiresPeriod: true, keywords: ['bang luong', 'luong', 'payroll', 'cham cong'] },
  { key: 'TAX_RETURN', name: 'Tờ khai thuế', requiresPeriod: true, keywords: ['to khai', 'tkhai', 'gtgt', 'tncn', 'tndn', 'htkk', 'tax return'] },
  { key: 'TAX_PAYMENT', name: 'Giấy nộp tiền', requiresPeriod: true, keywords: ['giay nop tien', 'nop tien', 'nop thue', 'c1-02', 'uy nhiem chi'] },
  { key: 'FINANCIAL_REPORT', name: 'Báo cáo tài chính', requiresPeriod: true, keywords: ['bao cao tai chinh', 'bctc', 'can doi ke toan', 'financial statement', 'ket qua kinh doanh'] },
  { key: 'CUSTOMS', name: 'Tờ khai hải quan', requiresPeriod: true, keywords: ['hai quan', 'customs', 'xuat khau', 'nhap khau', 'tk hq'] },
  { key: 'SETTLEMENT', name: 'Hồ sơ quyết toán', requiresPeriod: true, keywords: ['quyet toan', 'settlement', 'qt tndn', 'qt tncn'] },
  { key: 'OTHER', name: 'Tài liệu khác', requiresPeriod: false, keywords: [] },
];

export interface TypeDef { code: string; name: string; group: TaskGroup; color: string; docs: string[] }
/** Loại công việc mặc định (Danh mục thuế). */
export const DEFAULT_TASK_TYPES: TypeDef[] = [
  { code: 'GTGT_THANG', name: 'Kê khai thuế GTGT tháng', group: 'GTGT', color: '#2563eb', docs: ['PURCHASE_LIST', 'SALES_LIST', 'BANK_STATEMENT'] },
  { code: 'GTGT_QUY', name: 'Kê khai thuế GTGT quý', group: 'GTGT', color: '#2563eb', docs: ['PURCHASE_LIST', 'SALES_LIST', 'BANK_STATEMENT'] },
  { code: 'TNCN_THANG', name: 'Kê khai thuế TNCN tháng', group: 'TNCN', color: '#7c3aed', docs: ['PAYROLL'] },
  { code: 'TNCN_QUY', name: 'Kê khai thuế TNCN quý', group: 'TNCN', color: '#7c3aed', docs: ['PAYROLL'] },
  { code: 'TNDN_QUY', name: 'Tạm nộp thuế TNDN quý', group: 'TNDN', color: '#0891b2', docs: [] },
  { code: 'QT_TNDN', name: 'Quyết toán thuế TNDN năm', group: 'QUYET_TOAN', color: '#0891b2', docs: ['FINANCIAL_REPORT', 'SETTLEMENT'] },
  { code: 'QT_TNCN', name: 'Quyết toán thuế TNCN năm', group: 'QUYET_TOAN', color: '#7c3aed', docs: ['PAYROLL'] },
  { code: 'HDDT', name: 'Rà soát hóa đơn điện tử', group: 'HDDT', color: '#ea580c', docs: ['INVOICE'] },
  { code: 'BCTC', name: 'Lập báo cáo tài chính', group: 'BCTC', color: '#16a34a', docs: ['BANK_STATEMENT'] },
  { code: 'BHXH_THANG', name: 'Kê khai BHXH tháng', group: 'BHXH', color: '#db2777', docs: ['PAYROLL'] },
  { code: 'LAO_DONG', name: 'Báo cáo sử dụng lao động', group: 'LAO_DONG', color: '#db2777', docs: [] },
  { code: 'KE_TOAN_THANG', name: 'Hạch toán kế toán tháng', group: 'KE_TOAN', color: '#475569', docs: ['INVOICE', 'BANK_STATEMENT'] },
  { code: 'NGAN_HANG', name: 'Đối chiếu ngân hàng', group: 'NGAN_HANG', color: '#0d9488', docs: ['BANK_STATEMENT'] },
  { code: 'CONG_NO', name: 'Đối chiếu công nợ', group: 'CONG_NO', color: '#ca8a04', docs: [] },
  { code: 'KHAC', name: 'Công việc khác', group: 'KHAC', color: '#64748b', docs: [] },
];

export const GTGT_CHECKLIST = [
  'Nhận bảng kê mua vào', 'Nhận bảng kê bán ra', 'Kiểm tra hóa đơn', 'Kiểm tra thuế suất', 'Đối chiếu doanh thu', 'Đối chiếu đầu vào',
  'Kiểm tra hóa đơn bất thường', 'Lập tờ khai', 'Kiểm tra tờ khai', 'Phê duyệt', 'Nộp tờ khai', 'Lưu giấy nộp tiền', 'Lưu hồ sơ',
];

type A = 'ASSIGNEE' | 'REVIEWER' | 'APPROVER' | 'ASSIGNER' | 'MANAGER' | 'ADMIN';
type C = 'REQUIRES_REVIEW' | 'NO_REVIEW' | 'REQUIRES_APPROVAL' | 'NO_APPROVAL';
export interface StepDef { from: TaskStatus; to: TaskStatus; actors: A[]; conditions?: C[]; requireNote?: boolean }

/**
 * Đồ thị trạng thái mặc định. "MANAGER" = người có quyền task:override_status.
 * Nhân viên (ASSIGNEE) KHÔNG có cạnh nào dẫn thẳng tới COMPLETED khi workflow yêu cầu kiểm tra/duyệt.
 */
export const DEFAULT_STEPS: StepDef[] = [
  { from: 'NOT_STARTED', to: 'ASSIGNED', actors: ['ASSIGNER', 'MANAGER'] },
  { from: 'NOT_STARTED', to: 'IN_PROGRESS', actors: ['ASSIGNEE', 'MANAGER'] },
  { from: 'ASSIGNED', to: 'IN_PROGRESS', actors: ['ASSIGNEE', 'MANAGER'] },
  { from: 'IN_PROGRESS', to: 'WAITING_DOCS', actors: ['ASSIGNEE', 'MANAGER'] },
  { from: 'WAITING_DOCS', to: 'IN_PROGRESS', actors: ['ASSIGNEE', 'MANAGER'] },
  { from: 'IN_PROGRESS', to: 'WAITING_REVIEW', actors: ['ASSIGNEE', 'MANAGER'], conditions: ['REQUIRES_REVIEW'] },
  { from: 'IN_PROGRESS', to: 'WAITING_APPROVAL', actors: ['ASSIGNEE', 'MANAGER'], conditions: ['NO_REVIEW', 'REQUIRES_APPROVAL'] },
  { from: 'IN_PROGRESS', to: 'COMPLETED', actors: ['ASSIGNEE', 'MANAGER'], conditions: ['NO_REVIEW', 'NO_APPROVAL'] },
  { from: 'WAITING_REVIEW', to: 'WAITING_APPROVAL', actors: ['REVIEWER', 'MANAGER'], conditions: ['REQUIRES_APPROVAL'] },
  { from: 'WAITING_REVIEW', to: 'COMPLETED', actors: ['REVIEWER', 'MANAGER'], conditions: ['NO_APPROVAL'] },
  { from: 'WAITING_REVIEW', to: 'NEEDS_REVISION', actors: ['REVIEWER', 'MANAGER'], requireNote: true },
  { from: 'WAITING_APPROVAL', to: 'COMPLETED', actors: ['APPROVER', 'MANAGER'] },
  { from: 'WAITING_APPROVAL', to: 'NEEDS_REVISION', actors: ['APPROVER', 'MANAGER'], requireNote: true },
  { from: 'NEEDS_REVISION', to: 'IN_PROGRESS', actors: ['ASSIGNEE', 'MANAGER'] },
  { from: 'COMPLETED', to: 'LOCKED', actors: ['APPROVER', 'MANAGER'] },
  { from: 'COMPLETED', to: 'IN_PROGRESS', actors: ['MANAGER'], requireNote: true },
  { from: 'LOCKED', to: 'COMPLETED', actors: ['ADMIN'], requireNote: true },
  ...(['NOT_STARTED', 'ASSIGNED', 'IN_PROGRESS', 'WAITING_DOCS', 'WAITING_REVIEW', 'WAITING_APPROVAL', 'NEEDS_REVISION'] as TaskStatus[]).map((s) => ({ from: s, to: 'CANCELLED' as TaskStatus, actors: ['MANAGER' as A], requireNote: true })),
  { from: 'CANCELLED', to: 'NOT_STARTED', actors: ['MANAGER'] },
];

export const DEFAULT_NOTIFICATION_RULES = [
  'task.assigned', 'task.created', 'task.review_requested', 'task.approval_requested', 'task.needs_revision', 'task.completed', 'task.overdue', 'deadline.alert', 'document.needs_confirmation', 'mention',
];
