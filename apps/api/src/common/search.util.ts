import { PrismaService } from '../prisma/prisma.service';

export const escLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
/** Chuẩn hóa chuỗi tìm kiếm: bỏ khoảng trắng thừa, giới hạn độ dài. */
export const normQ = (q?: string) => (q ?? '').trim().replace(/\s+/g, ' ').slice(0, 100);

/** Tìm id công ty theo tên/mã/MST – không phân biệt hoa thường & dấu tiếng Việt (dùng index trigram). */
export async function searchCompanyIds(prisma: PrismaService, orgId: string, q: string, limit = 3000): Promise<string[]> {
  const pat = `%${escLike(normQ(q))}%`;
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT id FROM companies WHERE "organizationId" = ${orgId}::uuid AND "deletedAt" IS NULL
      AND immutable_unaccent(lower(name || ' ' || code || ' ' || "taxCode")) LIKE immutable_unaccent(lower(${pat}))
    LIMIT ${limit}`;
  return rows.map((r) => r.id);
}
export async function searchTaskIds(prisma: PrismaService, orgId: string, q: string, limit = 5000): Promise<string[]> {
  const pat = `%${escLike(normQ(q))}%`;
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT id FROM tasks WHERE "organizationId" = ${orgId}::uuid AND "deletedAt" IS NULL
      AND immutable_unaccent(lower(title || ' ' || code)) LIKE immutable_unaccent(lower(${pat}))
    LIMIT ${limit}`;
  return rows.map((r) => r.id);
}
export async function searchUserIds(prisma: PrismaService, orgId: string, q: string, limit = 500): Promise<string[]> {
  const pat = `%${escLike(normQ(q))}%`;
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT id FROM users WHERE "organizationId" = ${orgId}::uuid AND "deletedAt" IS NULL
      AND immutable_unaccent(lower("fullName" || ' ' || email)) LIKE immutable_unaccent(lower(${pat}))
    LIMIT ${limit}`;
  return rows.map((r) => r.id);
}
export async function searchDocumentIds(prisma: PrismaService, orgId: string, q: string, limit = 5000): Promise<string[]> {
  const pat = `%${escLike(normQ(q))}%`;
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT id FROM documents WHERE "organizationId" = ${orgId}::uuid AND "deletedAt" IS NULL
      AND immutable_unaccent(lower(name)) LIKE immutable_unaccent(lower(${pat}))
    LIMIT ${limit}`;
  return rows.map((r) => r.id);
}
