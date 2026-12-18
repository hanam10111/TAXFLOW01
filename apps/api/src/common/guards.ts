import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { IS_PUBLIC, PERMS_KEY } from './decorators';
import { UserContextService } from './user-context.service';
import { AuditService } from './audit.service';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private reflector: Reflector, private jwt: JwtService, private ctx: UserContextService) {}
  async canActivate(context: ExecutionContext) {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [context.getHandler(), context.getClass()])) return true;
    const req = context.switchToHttp().getRequest();
    const h: string | undefined = req.headers.authorization;
    // Cho phép ?access_token cho tải file qua thẻ <a>/<img> (chỉ GET).
    const token = h?.startsWith('Bearer ') ? h.slice(7) : req.method === 'GET' && typeof req.query?.access_token === 'string' ? req.query.access_token : undefined;
    if (!token) throw new UnauthorizedException('Vui lòng đăng nhập.');
    let payload: { sub: string; sid: string };
    try { payload = await this.jwt.verifyAsync(token); } catch { throw new UnauthorizedException('Phiên đăng nhập đã hết hạn.'); }
    if (!payload?.sub || !payload?.sid) throw new UnauthorizedException('Phiên đăng nhập không còn hiệu lực.');
    const user = await this.ctx.resolve(payload.sub, payload.sid);
    if (!user) throw new UnauthorizedException('Phiên đăng nhập không còn hiệu lực.');
    user.ip = req.ip; user.userAgent = req.headers['user-agent'];
    req.user = user;
    // Mật khẩu tạm/hết hạn hoặc tổ chức bắt buộc 2FA: chỉ cho dùng các API tài khoản (không chỉ chặn ở giao diện web).
    if (user.mustChangePassword || user.mustSetup2fa) {
      const path = String(req.path ?? req.url ?? '').replace(/^\/api/, '');
      const ok = user.mustChangePassword ? /^\/auth\/(me|change-password|logout|sessions)(\/|$)/.test(path) : /^\/auth\/(me|2fa|logout|change-password)(\/|$)/.test(path);
      if (!ok) throw new ForbiddenException({ message: user.mustChangePassword ? 'Bạn cần đổi mật khẩu trước khi tiếp tục.' : 'Tổ chức yêu cầu bật xác thực 2 bước trước khi tiếp tục.', code: user.mustChangePassword ? 'PASSWORD_CHANGE_REQUIRED' : 'TWO_FACTOR_SETUP_REQUIRED' });
    }
    return true;
  }
}

@Injectable()
export class PermissionsGuard implements CanActivate {
  private lastDenied = new Map<string, number>();
  constructor(private reflector: Reflector, private audit: AuditService) {}
  canActivate(context: ExecutionContext) {
    const need = this.reflector.getAllAndOverride<{ all?: string[]; any?: string[] }>(PERMS_KEY, [context.getHandler(), context.getClass()]);
    if (!need) return true;
    const user = context.switchToHttp().getRequest().user;
    if (!user) throw new UnauthorizedException('Vui lòng đăng nhập.');
    const ok = need.all ? need.all.every((p) => user.permissions.has(p)) : (need.any ?? []).some((p: string) => user.permissions.has(p));
    if (!ok) {
      // Ghi nhật ký bảo mật (tối đa 1 bản ghi / người / đường dẫn / phút để không làm đầy nhật ký).
      const req = context.switchToHttp().getRequest();
      const route = `${req.method} ${(req.route?.path ?? req.url ?? '').toString().slice(0, 120)}`;
      const key = `${user.id}|${route}`; const now = Date.now();
      if ((this.lastDenied.get(key) ?? 0) < now - 60_000) {
        this.lastDenied.set(key, now);
        if (this.lastDenied.size > 5000) for (const [k, t] of this.lastDenied) if (t < now - 60_000) this.lastDenied.delete(k);
        void this.audit.record(user, { action: 'security.permission_denied', entityType: 'user', entityId: user.id, summary: `Bị từ chối (thiếu quyền): ${route}`, after: { need: need.all ?? need.any } });
      }
      throw new ForbiddenException('Bạn không có quyền thực hiện thao tác này.');
    }
    return true;
  }
}
