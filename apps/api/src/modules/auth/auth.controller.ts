import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Req, Res, ForbiddenException } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { CurrentUser, Public } from '../../common/decorators';
import { AuthUser } from '../../common/auth.types';
import { AuthService } from './auth.service';
import { AcceptInviteDto, ChangePasswordDto, EmailOnlyDto, LoginDto, PreferencesDto, RegisterDto, ResetPasswordDto, SetupDto, TokenDto, TwoFactorCodeDto, TwoFactorDisableDto } from './auth.dto';

const COOKIE = 'rt';
// Cờ Secure chỉ bật khi chạy production VÀ APP_URL là https (cài nội bộ qua http:// thì trình duyệt sẽ từ chối cookie Secure).
const cookieOpts = (maxAge: number) => ({ httpOnly: true, sameSite: 'strict' as const, secure: process.env.NODE_ENV === 'production' && !(process.env.APP_URL ?? '').startsWith('http://'),  path: '/api/auth', maxAge });
const meta = (req: Request) => ({ ip: req.ip, userAgent: req.headers['user-agent'] });

/** Chặn CSRF cho endpoint dùng cookie: nếu có Origin thì phải nằm trong allowlist. */
export function checkOrigin(req: Request) {
  const o = req.headers.origin;
  if (!o) return;
  const allow = (process.env.CORS_ORIGINS ?? 'http://localhost:3000').split(',').map((s) => s.trim());
  if (!allow.includes(o)) throw new ForbiddenException('Yêu cầu không hợp lệ.');
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private svc: AuthService) {}

  @Public() @Get('setup/status') setupStatus() { return this.svc.setupStatus(); }

  @Public() @Throttle({ default: { limit: 5, ttl: 60_000 } }) @Post('setup')
  async setup(@Body() dto: SetupDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const t = await this.svc.setup(dto, meta(req));
    res.cookie(COOKIE, t.refresh, cookieOpts(t.refreshMaxAgeMs));
    return { accessToken: t.accessToken };
  }

  @Public() @Throttle({ default: { limit: 10, ttl: 60_000 } }) @HttpCode(200) @Post('login')
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    checkOrigin(req);
    const t = await this.svc.login(dto.email, dto.password, meta(req), dto.otp, dto.organizationId);
    if ('needsOrganization' in t) return t;
    res.cookie(COOKIE, t.refresh, cookieOpts(t.refreshMaxAgeMs));
    return { accessToken: t.accessToken };
  }

  @Public() @Throttle({ default: { limit: 3, ttl: 60_000 } }) @HttpCode(202) @Post('register')
  register(@Body() dto: RegisterDto, @Req() req: Request) { checkOrigin(req); return this.svc.register(dto, meta(req)); }
  @Public() @Throttle({ default: { limit: 10, ttl: 60_000 } }) @HttpCode(200) @Post('verify-email') verifyEmail(@Body() dto: TokenDto) { return this.svc.verifyEmail(dto.token); }
  @Public() @Throttle({ default: { limit: 5, ttl: 60_000 } }) @HttpCode(200) @Post('resend-verification') resend(@Body() dto: EmailOnlyDto) { return this.svc.resendVerification(dto.email); }
  @Public() @Throttle({ default: { limit: 5, ttl: 60_000 } }) @HttpCode(200) @Post('forgot-password') forgot(@Body() dto: EmailOnlyDto) { return this.svc.forgotPassword(dto.email); }
  @Public() @Throttle({ default: { limit: 10, ttl: 60_000 } }) @HttpCode(200) @Post('reset-password') reset(@Body() dto: ResetPasswordDto, @Req() req: Request) { return this.svc.resetPassword(dto.token, dto.newPassword, meta(req)); }
  @Public() @Throttle({ default: { limit: 10, ttl: 60_000 } }) @HttpCode(200) @Post('accept-invite') accept(@Body() dto: AcceptInviteDto, @Req() req: Request) { return this.svc.acceptInvite(dto.token, dto.password, dto.fullName, meta(req)); }

  @Public() @HttpCode(200) @Post('refresh')
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    checkOrigin(req);
    try {
      const t = await this.svc.refresh(req.cookies?.[COOKIE], meta(req));
      res.cookie(COOKIE, t.refresh, cookieOpts(t.refreshMaxAgeMs));
      return { accessToken: t.accessToken };
    } catch (e) { res.clearCookie(COOKIE, { path: '/api/auth' }); throw e; }
  }

  @Public() @HttpCode(200) @Post('logout')
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    checkOrigin(req);
    await this.svc.logout(req.cookies?.[COOKIE]);
    res.clearCookie(COOKIE, { path: '/api/auth' });
    return { ok: true };
  }

  @ApiBearerAuth() @Get('me') me(@CurrentUser() u: AuthUser) { return this.svc.me(u); }
  @ApiBearerAuth() @Patch('me/preferences') prefs(@CurrentUser() u: AuthUser, @Body() dto: PreferencesDto) { return this.svc.updatePreferences(u, dto.preferences); }
  @ApiBearerAuth() @HttpCode(200) @Post('change-password') async change(@CurrentUser() u: AuthUser, @Body() dto: ChangePasswordDto) { await this.svc.changePassword(u, dto.currentPassword, dto.newPassword); return { ok: true }; }
  @ApiBearerAuth() @Get('2fa') twoFactor(@CurrentUser() u: AuthUser) { return this.svc.twoFactorStatus(u); }
  @ApiBearerAuth() @HttpCode(200) @Post('2fa/setup') twoFactorSetup(@CurrentUser() u: AuthUser) { return this.svc.twoFactorSetup(u); }
  @ApiBearerAuth() @Throttle({ default: { limit: 10, ttl: 60_000 } }) @HttpCode(200) @Post('2fa/enable') twoFactorEnable(@CurrentUser() u: AuthUser, @Body() dto: TwoFactorCodeDto) { return this.svc.twoFactorEnable(u, dto.code); }
  @ApiBearerAuth() @Throttle({ default: { limit: 10, ttl: 60_000 } }) @HttpCode(200) @Post('2fa/disable') async twoFactorDisable(@CurrentUser() u: AuthUser, @Body() dto: TwoFactorDisableDto) { await this.svc.twoFactorDisable(u, dto.password, dto.code); return { ok: true }; }
  @ApiBearerAuth() @HttpCode(200) @Post('logout-all') async logoutAll(@CurrentUser() u: AuthUser, @Res({ passthrough: true }) res: Response) { const r = await this.svc.logoutAll(u); res.clearCookie(COOKIE, { path: '/api/auth' }); return r; }
  @ApiBearerAuth() @Get('sessions') sessions(@CurrentUser() u: AuthUser) { return this.svc.sessions(u); }
  @ApiBearerAuth() @Delete('sessions/:id') async revoke(@CurrentUser() u: AuthUser, @Param('id') id: string) { await this.svc.revokeSession(u, id); return { ok: true }; }
}
