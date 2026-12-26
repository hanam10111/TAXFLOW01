import { CanActivate, createParamDecorator, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHmac } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * CỔNG KHÁCH HÀNG. Tài khoản khách (userType=CLIENT) gắn với ĐÚNG một doanh nghiệp và chỉ dùng được các API /portal/*.
 * Token ký bằng khóa riêng (aud=portal) nên không bao giờ được API nội bộ chấp nhận, và ngược lại.
 */
export const portalSecret = () => createHmac('sha256', process.env.JWT_SECRET ?? '').update('taxflow-client-portal-v1').digest('hex');

/** Vai trò kỹ thuật của tài khoản khách: KHÔNG có quyền nào, ẩn khỏi mọi màn phân quyền. */
export const PORTAL_ROLE_KEY = 'CLIENT_PORTAL';

export interface PortalUser { id: string; orgId: string; companyId: string; email: string; fullName: string; sessionId: string; orgName: string; companyName: string; companyTaxCode: string; companyLocked: boolean; ip?: string; userAgent?: string }

export const CurrentClient = createParamDecorator((_: unknown, ctx: ExecutionContext): PortalUser => ctx.switchToHttp().getRequest().portal);

@Injectable()
export class PortalGuard implements CanActivate {
  constructor(private jwt: JwtService, private prisma: PrismaService) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest();
    const h: string | undefined = req.headers.authorization;
    if (!h?.startsWith('Bearer ')) throw new UnauthorizedException('Vui lòng đăng nhập Cổng khách hàng.');
    const expired = () => new UnauthorizedException('Phiên đăng nhập đã hết hạn.');
    let p: { sub: string; sid: string; aud: string };
    try { p = await this.jwt.verifyAsync(h.slice(7), { secret: portalSecret() }); } catch { throw expired(); }
    if (p.aud !== 'portal') throw expired();
    const [user, session] = await Promise.all([
      this.prisma.user.findFirst({ where: { id: p.sub, deletedAt: null, userType: 'CLIENT', status: 'ACTIVE' }, include: { organization: { select: { name: true, status: true, deletedAt: true } } } }),
      this.prisma.session.findUnique({ where: { id: p.sid }, select: { userId: true, revokedAt: true, expiresAt: true } }),
    ]);
    if (!user?.clientCompanyId || !session || session.userId !== user.id || session.revokedAt || session.expiresAt < new Date()) throw expired();
    if (user.organization.status !== 'ACTIVE' || user.organization.deletedAt || (user.lockedUntil && user.lockedUntil > new Date())) throw expired();
    const company = await this.prisma.company.findFirst({ where: { id: user.clientCompanyId, organizationId: user.organizationId, deletedAt: null }, select: { id: true, name: true, taxCode: true, isLocked: true } });
    if (!company) throw expired();
    req.portal = { id: user.id, orgId: user.organizationId, companyId: company.id, email: user.email, fullName: user.fullName, sessionId: p.sid, orgName: user.organization.name, companyName: company.name, companyTaxCode: company.taxCode, companyLocked: company.isLocked, ip: req.ip, userAgent: req.headers['user-agent'] } satisfies PortalUser;
    return true;
  }
}
