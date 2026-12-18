import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { FILTER_LIMITS, FILTER_ME, FilterCond, FilterGroup, OPEN_STATUSES, isFilterGroup, validateFilter } from '@taxflow/shared';
import { toDate } from '../../common/date.util';

const OPEN = OPEN_STATUSES as any;

/** Phân tích chuỗi JSON từ query; lỗi → 400 với thông báo tiếng Việt. */
export function parseFilter(raw?: string): FilterGroup | null {
  if (!raw) return null;
  if (raw.length > FILTER_LIMITS.maxJson) throw new BadRequestException('Bộ lọc quá dài.');
  let node: unknown;
  try { node = JSON.parse(raw); } catch { throw new BadRequestException('Bộ lọc không phải JSON hợp lệ.'); }
  const err = validateFilter(node);
  if (err) throw new BadRequestException(err);
  return node as FilterGroup;
}

const ID_COL: Record<string, string> = { assigneeId: 'assigneeId', reviewerId: 'reviewerId', approverId: 'approverId', companyId: 'companyId', taskTypeId: 'taskTypeId', periodId: 'periodId' };

function cond(c: FilterCond, me: string, today: string): Prisma.TaskWhereInput {
  const v: any = c.value;
  switch (c.field) {
    case 'status': return c.cmp === 'in' ? { status: { in: v } } : { status: { notIn: v } };
    case 'priority': return c.cmp === 'in' ? { priority: { in: v } } : { priority: { notIn: v } };
    case 'taskGroup': return c.cmp === 'in' ? { taskType: { group: { in: v } } } : { taskType: { group: { notIn: v } } };
    case 'assigneeId': case 'reviewerId': case 'approverId': case 'companyId': case 'taskTypeId': case 'periodId': {
      const col = ID_COL[c.field]; const nullable = c.field !== 'companyId' && c.field !== 'periodId' && c.field !== 'taskTypeId';
      if (c.cmp === 'isNull') return { [col]: null };
      if (c.cmp === 'notNull') return { NOT: { [col]: null } };
      const ids = (v as string[]).map((x) => (x === FILTER_ME ? me : x));
      if (c.cmp === 'in') return { [col]: { in: ids } };
      // NOT IN trong SQL loại cả dòng NULL — với cột cho phép trống, "không phải X" phải gồm cả dòng trống.
      return nullable ? { OR: [{ [col]: null }, { [col]: { notIn: ids } }] } : { [col]: { notIn: ids } };
    }
    case 'tagId': return c.cmp === 'in' ? { tags: { some: { tagId: { in: v } } } } : { tags: { none: { tagId: { in: v } } } };
    case 'deadline': {
      switch (c.cmp) {
        case 'eq': return { deadline: toDate(v) }; case 'lt': return { deadline: { lt: toDate(v) } }; case 'lte': return { deadline: { lte: toDate(v) } };
        case 'gt': return { deadline: { gt: toDate(v) } }; case 'gte': return { deadline: { gte: toDate(v) } };
        default: return { deadline: { gte: toDate(v[0]), lte: toDate(v[1]) } };
      }
    }
    case 'progress': {
      switch (c.cmp) {
        case 'eq': return { progress: v }; case 'lt': return { progress: { lt: v } }; case 'lte': return { progress: { lte: v } };
        case 'gt': return { progress: { gt: v } }; case 'gte': return { progress: { gte: v } };
        default: return { progress: { gte: Math.min(v[0], v[1]), lte: Math.max(v[0], v[1]) } };
      }
    }
    case 'title': { const s = String(v).trim(); return { OR: [{ title: { contains: s, mode: 'insensitive' } }, { code: { contains: s, mode: 'insensitive' } }] }; }
    case 'overdue': { const od: Prisma.TaskWhereInput = { status: { in: OPEN }, deadline: { lt: toDate(today) } }; return c.cmp === 'isTrue' ? od : { NOT: od }; }
    default: throw new BadRequestException('Trường lọc không được hỗ trợ.');
  }
}

/** Biên dịch cây lọc đã kiểm tra thành điều kiện Prisma (nhóm rỗng = không ràng buộc). */
export function compileFilter(node: FilterGroup, me: string, today: string): Prisma.TaskWhereInput {
  const parts = node.children.map((c) => (isFilterGroup(c) ? compileFilter(c, me, today) : cond(c as FilterCond, me, today))).filter((x) => Object.keys(x).length > 0);
  if (!parts.length) return {};
  return node.op === 'AND' ? { AND: parts } : { OR: parts };
}
