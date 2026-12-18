import { ConflictException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from './auth.types';

/** Thứ bậc phạm vi dữ liệu: TEAM và DEPARTMENT ngang nhau, ALL cao nhất. */
export const SCOPE_RANK: Record<string, number> = { ASSIGNED: 0, TEAM: 1, DEPARTMENT: 1, ALL: 2 };

/**
 * Chống leo thang đặc quyền: người không phải Super Admin chỉ được cấp / sửa / xóa / quản lý tài khoản của
 * vai trò mà MỌI quyền đều nằm trong tập quyền của chính mình và phạm vi dữ liệu không rộng hơn.
 * (Nếu không, người có quyền "sửa nhân viên" có thể đặt lại mật khẩu của Admin rồi đăng nhập thay họ.)
 */
export async function assertOutranks(prisma: PrismaService, u: AuthUser, role: { id: string; key: string; dataScope: string; name?: string }, what: string) {
  if (u.roleKey === 'SUPER_ADMIN') return;
  const label = role.name ?? role.key;
  if (role.key === 'SUPER_ADMIN') throw new ForbiddenException(`${what}: vai trò Super Admin chỉ do Super Admin quản lý.`);
  if ((SCOPE_RANK[role.dataScope] ?? 0) > (SCOPE_RANK[u.dataScope] ?? 0)) throw new ForbiddenException(`${what}: vai trò "${label}" có phạm vi dữ liệu rộng hơn phạm vi của bạn.`);
  const rows = await prisma.rolePermission.findMany({ where: { roleId: role.id }, select: { permission: { select: { key: true } } } });
  const over = rows.map((r) => r.permission.key).filter((k) => !u.permissions.has(k));
  if (over.length) throw new ForbiddenException(`${what}: vai trò "${label}" có ${over.length} quyền mà bạn chưa có (ví dụ ${over.slice(0, 3).join(', ')}).`);
}

/** Phải còn ít nhất một Super Admin đang hoạt động sau thao tác (khóa / xóa / hạ vai trò). */
export async function assertAnotherSuperAdmin(prisma: PrismaService, orgId: string, excludeUserId: string) {
  const n = await prisma.user.count({ where: { organizationId: orgId, deletedAt: null, status: 'ACTIVE', id: { not: excludeUserId }, role: { key: 'SUPER_ADMIN' } } });
  if (!n) throw new ConflictException('Đây là Super Admin đang hoạt động cuối cùng — không thể khóa, xóa hoặc hạ vai trò.');
}
