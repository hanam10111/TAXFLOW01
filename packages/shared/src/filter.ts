import { PRIORITY_LABEL, TASK_GROUP_LABEL, TASK_STATUS_LABEL } from './constants';

/**
 * Bộ lọc nâng cao dạng cây AND/OR cho công việc.
 * Chỉ cho phép các TRƯỜNG và PHÉP SO SÁNH trong danh sách trắng dưới đây; máy chủ kiểm tra lại và LUÔN gộp (AND)
 * kết quả với phạm vi dữ liệu của người dùng — bộ lọc chỉ có thể thu hẹp, không bao giờ mở rộng quyền xem.
 */
export type FilterCmp = 'in' | 'notIn' | 'eq' | 'lt' | 'lte' | 'gt' | 'gte' | 'between' | 'contains' | 'isNull' | 'notNull' | 'isTrue' | 'isFalse';
export type FilterKind = 'enum' | 'id' | 'date' | 'number' | 'text' | 'bool';
/** `labels`: tên hiển thị của các ID đã chọn (chỉ để giao diện hiện lại sau khi tải; máy chủ bỏ qua). */
export interface FilterCond { field: string; cmp: FilterCmp; value?: unknown; labels?: string[] }
export interface FilterGroup { op: 'AND' | 'OR'; children: (FilterGroup | FilterCond)[] }

export interface FilterFieldDef { key: string; label: string; kind: FilterKind; cmps: FilterCmp[]; options?: { value: string; label: string }[] }
const opts = (o: Record<string, string>) => Object.entries(o).map(([value, label]) => ({ value, label }));
const SET: FilterCmp[] = ['in', 'notIn']; const SETN: FilterCmp[] = ['in', 'notIn', 'isNull', 'notNull'];

export const TASK_FILTER_FIELDS: FilterFieldDef[] = [
  { key: 'status', label: 'Trạng thái', kind: 'enum', cmps: SET, options: opts(TASK_STATUS_LABEL as any) },
  { key: 'priority', label: 'Ưu tiên', kind: 'enum', cmps: SET, options: opts(PRIORITY_LABEL as any) },
  { key: 'taskGroup', label: 'Nhóm thuế', kind: 'enum', cmps: SET, options: opts(TASK_GROUP_LABEL as any) },
  { key: 'assigneeId', label: 'Người thực hiện', kind: 'id', cmps: SETN },
  { key: 'reviewerId', label: 'Người kiểm tra', kind: 'id', cmps: SETN },
  { key: 'approverId', label: 'Người phê duyệt', kind: 'id', cmps: SETN },
  { key: 'companyId', label: 'Doanh nghiệp', kind: 'id', cmps: SET },
  { key: 'taskTypeId', label: 'Loại công việc', kind: 'id', cmps: SET },
  { key: 'periodId', label: 'Kỳ kê khai', kind: 'id', cmps: SET },
  { key: 'tagId', label: 'Tag', kind: 'id', cmps: SET },
  { key: 'deadline', label: 'Deadline', kind: 'date', cmps: ['eq', 'lt', 'lte', 'gt', 'gte', 'between'] },
  { key: 'progress', label: 'Tiến độ (%)', kind: 'number', cmps: ['eq', 'lt', 'lte', 'gt', 'gte', 'between'] },
  { key: 'title', label: 'Tiêu đề / mã việc', kind: 'text', cmps: ['contains'] },
  { key: 'overdue', label: 'Quá hạn (chưa xong)', kind: 'bool', cmps: ['isTrue', 'isFalse'] },
];
export const FILTER_FIELD_BY_KEY: Record<string, FilterFieldDef> = Object.fromEntries(TASK_FILTER_FIELDS.map((f) => [f.key, f]));
export const FILTER_CMP_LABEL: Record<FilterCmp, string> = {
  in: 'là một trong', notIn: 'không phải', eq: 'bằng', lt: 'trước / nhỏ hơn', lte: 'đến hết / ≤', gt: 'sau / lớn hơn', gte: 'từ / ≥', between: 'trong khoảng',
  contains: 'chứa', isNull: 'để trống', notNull: 'đã có', isTrue: 'đúng', isFalse: 'không',
};
/** Giá trị đặc biệt cho trường người: "@me" = người đang đăng nhập. */
export const FILTER_ME = '@me';

export const FILTER_LIMITS = { maxDepth: 3, maxConditions: 25, maxValues: 50, maxJson: 6000 };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (s: unknown) => typeof s === 'string' && DATE.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
export const isFilterGroup = (n: any): n is FilterGroup => !!n && typeof n === 'object' && Array.isArray(n.children);

/** Trả về thông báo lỗi tiếng Việt hoặc null nếu hợp lệ. */
export function validateFilter(node: any): string | null {
  let conds = 0;
  const walk = (n: any, depth: number): string | null => {
    if (!n || typeof n !== 'object' || Array.isArray(n)) return 'Bộ lọc không hợp lệ.';
    if (isFilterGroup(n)) {
      if (depth > FILTER_LIMITS.maxDepth) return `Bộ lọc lồng nhau tối đa ${FILTER_LIMITS.maxDepth} cấp.`;
      if (n.op !== 'AND' && n.op !== 'OR') return 'Nhóm điều kiện phải là AND hoặc OR.';
      if (n.children.length > 30) return 'Một nhóm có tối đa 30 mục.';
      for (const c of n.children) { const e = walk(c, depth + 1); if (e) return e; }
      return null;
    }
    if (++conds > FILTER_LIMITS.maxConditions) return `Tối đa ${FILTER_LIMITS.maxConditions} điều kiện.`;
    const def = FILTER_FIELD_BY_KEY[n.field]; if (!def) return `Trường lọc không được hỗ trợ: ${String(n.field).slice(0, 40)}.`;
    if (!def.cmps.includes(n.cmp)) return `Phép so sánh "${String(n.cmp).slice(0, 20)}" không áp dụng cho "${def.label}".`;
    const v = n.value;
    switch (n.cmp as FilterCmp) {
      case 'isNull': case 'notNull': case 'isTrue': case 'isFalse': return null;
      case 'in': case 'notIn': {
        if (!Array.isArray(v) || !v.length || v.length > FILTER_LIMITS.maxValues) return `"${def.label}": chọn 1–${FILTER_LIMITS.maxValues} giá trị.`;
        for (const x of v) {
          if (typeof x !== 'string') return `"${def.label}": giá trị không hợp lệ.`;
          if (def.kind === 'enum' && !def.options!.some((o) => o.value === x)) return `"${def.label}": giá trị "${x.slice(0, 30)}" không hợp lệ.`;
          if (def.kind === 'id' && !UUID.test(x) && !(x === FILTER_ME && ['assigneeId', 'reviewerId', 'approverId'].includes(def.key))) return `"${def.label}": mã không hợp lệ.`;
        }
        return null;
      }
      case 'between': {
        if (!Array.isArray(v) || v.length !== 2) return `"${def.label}": cần đủ 2 giá trị.`;
        if (def.kind === 'date' && !(isDate(v[0]) && isDate(v[1]))) return `"${def.label}": ngày phải dạng YYYY-MM-DD.`;
        if (def.kind === 'number' && !(Number.isFinite(v[0]) && Number.isFinite(v[1]))) return `"${def.label}": phải là số.`;
        return null;
      }
      case 'contains': return typeof v === 'string' && v.trim().length >= 1 && v.length <= 100 ? null : `"${def.label}": nhập 1–100 ký tự.`;
      default:
        if (def.kind === 'date') return isDate(v) ? null : `"${def.label}": ngày phải dạng YYYY-MM-DD.`;
        if (def.kind === 'number') return Number.isFinite(v) && (v as number) >= 0 && (v as number) <= 100 ? null : `"${def.label}": phải là số 0–100.`;
        return `Giá trị không hợp lệ cho "${def.label}".`;
    }
  };
  if (!isFilterGroup(node)) return 'Bộ lọc gốc phải là một nhóm AND/OR.';
  return walk(node, 1);
}

/** Số điều kiện (lá) trong cây — dùng để hiện "n điều kiện" trên giao diện. */
export function countConditions(node: any): number {
  if (!node || typeof node !== 'object') return 0;
  return isFilterGroup(node) ? node.children.reduce((s: number, c: any) => s + countConditions(c), 0) : 1;
}
export const emptyFilter = (): FilterGroup => ({ op: 'AND', children: [] });
