import { DataScope } from '@prisma/client';

export interface AuthUser {
  id: string;
  orgId: string;
  email: string;
  fullName: string;
  roleId: string;
  roleKey: string;
  dataScope: DataScope;
  permissions: Set<string>;
  sessionId: string;
  /** Mật khẩu tạm/hết hạn: chỉ được gọi các API tài khoản cho tới khi đổi mật khẩu. */
  mustChangePassword?: boolean;
  /** Tổ chức bắt buộc 2FA mà tài khoản chưa bật. */
  mustSetup2fa?: boolean;
  ip?: string;
  userAgent?: string;
}
