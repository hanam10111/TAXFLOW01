import { Tx } from '../../prisma/prisma.service';

/** Tạo checklist cho task từ checklist template (trong transaction). Trả về số mục đã tạo. */
export async function instantiateChecklist(tx: Tx, orgId: string, taskId: string, templateId: string | null | undefined) {
  if (!templateId) return 0;
  const tpl = await tx.checklistTemplate.findFirst({ where: { id: templateId, organizationId: orgId, deletedAt: null }, include: { items: { orderBy: { sortOrder: 'asc' } } } });
  if (!tpl || !tpl.items.length) return 0;
  const cl = await tx.taskChecklist.create({ data: { organizationId: orgId, taskId, name: tpl.name } });
  await tx.checklistItem.createMany({ data: tpl.items.map((i, idx) => ({ organizationId: orgId, checklistId: cl.id, taskId, title: i.title, sortOrder: idx })) });
  return tpl.items.length;
}
