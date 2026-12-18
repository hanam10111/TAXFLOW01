import { Injectable, Logger } from '@nestjs/common';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { AuthUser } from './auth.types';

export interface AuditEntry {
  action: string;
  entityType?: string;
  entityId?: string;
  companyId?: string | null;
  summary: string;
  before?: unknown;
  after?: unknown;
}

const SENSITIVE = new Set(['passwordHash', 'tokenHash']);
const clean = (v: any): any => {
  if (v === undefined || v === null) return undefined;
  return JSON.parse(JSON.stringify(v, (k, val) => (SENSITIVE.has(k) ? undefined : typeof val === 'bigint' ? Number(val) : val)));
};

/** Nhật ký hoạt động. Bảng audit_logs bất biến ở tầng DB (trigger). */
@Injectable()
export class AuditService {
  private log = new Logger('Audit');
  constructor(private prisma: PrismaService) {}

  async record(actor: Pick<AuthUser, 'id' | 'orgId' | 'fullName' | 'ip' | 'userAgent'> | { orgId: string; id?: string; fullName?: string; ip?: string; userAgent?: string }, e: AuditEntry, tx?: Tx) {
    const db = (tx ?? this.prisma) as PrismaService;
    try {
      await db.auditLog.create({
        data: {
          organizationId: actor.orgId, actorId: actor.id ?? null, actorName: actor.fullName ?? 'Hệ thống',
          action: e.action, entityType: e.entityType, entityId: e.entityId, companyId: e.companyId ?? null, summary: e.summary,
          before: clean(e.before), after: clean(e.after), ip: actor.ip, userAgent: actor.userAgent?.slice(0, 300),
        },
      });
    } catch (err) {
      // Trong transaction thì để lỗi nổi lên để rollback (audit là bắt buộc); ngoài transaction chỉ log.
      if (tx) throw err;
      this.log.error(`Không ghi được audit: ${(err as Error).message}`);
    }
  }

  /** So sánh 2 object, trả về {before, after} chỉ gồm các field thay đổi. */
  diff(before: Record<string, any>, after: Record<string, any>, keys?: string[]) {
    const b: Record<string, any> = {}; const a: Record<string, any> = {};
    for (const k of keys ?? Object.keys(after)) {
      const x = before[k] instanceof Date ? before[k].toISOString().slice(0, 10) : before[k];
      const y = after[k] instanceof Date ? after[k].toISOString().slice(0, 10) : after[k];
      if (JSON.stringify(x) !== JSON.stringify(y)) { b[k] = x; a[k] = y; }
    }
    return { before: b, after: a, changed: Object.keys(a) };
  }
}
