import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface DocStatus { required: number; present: number; missing: { categoryId: string; label: string }[]; complete: boolean }

/** Tính tình trạng hồ sơ bắt buộc của công việc (runtime, không đồng bộ thủ công). */
@Injectable()
export class RequiredDocsService {
  constructor(private prisma: PrismaService) {}

  async statusFor(orgId: string, taskIds: string[]): Promise<Map<string, DocStatus>> {
    const out = new Map<string, DocStatus>();
    taskIds.forEach((id) => out.set(id, { required: 0, present: 0, missing: [], complete: true }));
    if (!taskIds.length) return out;
    const rows = await this.prisma.$queryRaw<{ taskId: string; categoryId: string; label: string; isMandatory: boolean; present: boolean }[]>`
      SELECT t.id AS "taskId", trd."categoryId", trd.label, trd."isMandatory",
        EXISTS (
          SELECT 1 FROM documents d JOIN document_categories c ON c.id = d."categoryId"
          WHERE d."organizationId" = t."organizationId" AND d."companyId" = t."companyId" AND d."categoryId" = trd."categoryId"
            AND d.status = 'CONFIRMED' AND d."deletedAt" IS NULL
            AND (d."taskId" = t.id OR c."requiresPeriod" = false OR d."periodId" = t."periodId")
        ) AS present
      FROM tasks t JOIN task_required_documents trd ON trd."taskId" = t.id
      WHERE t."organizationId" = ${orgId}::uuid AND t.id = ANY(${taskIds}::uuid[])`;
    for (const r of rows) {
      if (!r.isMandatory) continue;
      const s = out.get(r.taskId)!;
      s.required++;
      if (r.present) s.present++; else s.missing.push({ categoryId: r.categoryId, label: r.label });
    }
    out.forEach((s) => { s.complete = s.missing.length === 0; });
    return out;
  }

  /** Id các công việc đang mở còn thiếu hồ sơ bắt buộc (dùng cho bộ lọc "Hồ sơ thiếu" và cảnh báo). */
  async missingTaskIds(orgId: string, opts: { companyIds?: string[]; limit?: number } = {}): Promise<string[]> {
    const limit = opts.limit ?? 5000;
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT DISTINCT t.id FROM tasks t JOIN task_required_documents trd ON trd."taskId" = t.id
      WHERE t."organizationId" = ${orgId}::uuid AND t."deletedAt" IS NULL AND t.status NOT IN ('COMPLETED','LOCKED','CANCELLED')
        AND trd."isMandatory" ${opts.companyIds ? Prisma.sql`AND t."companyId" = ANY(${opts.companyIds}::uuid[])` : Prisma.empty}
        AND NOT EXISTS (
          SELECT 1 FROM documents d JOIN document_categories c ON c.id = d."categoryId"
          WHERE d."organizationId" = t."organizationId" AND d."companyId" = t."companyId" AND d."categoryId" = trd."categoryId"
            AND d.status = 'CONFIRMED' AND d."deletedAt" IS NULL
            AND (d."taskId" = t.id OR c."requiresPeriod" = false OR d."periodId" = t."periodId"))
      LIMIT ${limit}`;
    return rows.map((r) => r.id);
  }
}
