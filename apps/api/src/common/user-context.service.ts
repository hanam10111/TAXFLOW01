import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from './auth.types';
import { SettingsService } from './settings.service';

/** Quyền hiệu lực = quyền của vai trò + quyền được cấp thêm riêng − quyền bị chặn riêng (chặn luôn thắng). */
export function effectivePermissions(roleKeys: string[], overrides: { permissionKey: string; effect: string }[]): Set<string> {
  const s = new Set(roleKeys);
  for (const o of overrides) if (o.effect === 'GRANT') s.add(o.permissionKey);
  for (const o of overrides) if (o.effect === 'DENY') s.delete(o.permissionKey);
  return s;
}

/** Nạp thông tin user + quyền theo session (cache ngắn để quyền/khóa tài khoản có hiệu lực nhanh). */
@Injectable()
export class UserContextService {
  private cache = new Map<string, { u: AuthUser | null; exp: number }>();
  constructor(private prisma: PrismaService, private settings: SettingsService) {}

  async resolve(userId: string, sessionId: string): Promise<AuthUser | null> {
    const ck = `${userId}:${sessionId}`;
    const hit = this.cache.get(ck);
    if (hit && hit.exp > Date.now()) return hit.u;
    const [user, session] = await Promise.all([
      this.prisma.user.findFirst({
        where: { id: userId, deletedAt: null },
        include: { organization: { select: { status: true, deletedAt: true } }, role: { include: { permissions: { include: { permission: { select: { key: true } } } } } }, permissionOverrides: { select: { permissionKey: true, effect: true } } },
      }),
      this.prisma.session.findUnique({ where: { id: sessionId }, select: { revokedAt: true, expiresAt: true, userId: true } }),
    ]);
    let u: AuthUser | null = null;
    const sessionOk = session && session.userId === userId && !session.revokedAt && session.expiresAt > new Date();
    if (user && sessionOk && user.status === 'ACTIVE' && user.userType === 'STAFF' && user.organization.status === 'ACTIVE' && !user.organization.deletedAt && (!user.lockedUntil || user.lockedUntil < new Date())) {
      u = {
        id: user.id, orgId: user.organizationId, email: user.email, fullName: user.fullName, roleId: user.roleId, roleKey: user.role.key,
        dataScope: user.role.dataScope, permissions: effectivePermissions(user.role.permissions.map((p) => p.permission.key), user.permissionOverrides), sessionId,
        mustChangePassword: user.mustChangePassword, mustSetup2fa: !user.totpEnabledAt && (await this.settings.get(user.organizationId, 'security')).require2fa,
      };
    }
    this.cache.set(ck, { u, exp: Date.now() + 10_000 });
    if (this.cache.size > 5000) for (const [k, v] of this.cache) if (v.exp < Date.now()) this.cache.delete(k);
    return u;
  }
  invalidateUser(userId: string) { for (const k of this.cache.keys()) if (k.startsWith(userId)) this.cache.delete(k); }
  invalidateAll() { this.cache.clear(); }
}
