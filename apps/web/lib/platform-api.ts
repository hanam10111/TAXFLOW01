/**
 * Client riêng cho QUẢN TRỊ NỀN TẢNG – phiên tách hẳn phiên người dùng tổ chức. Token chỉ nằm trong bộ nhớ:
 * tải lại trang là phải đăng nhập lại (chủ ý, vì tài khoản này có quyền tạm ngưng/xóa tổ chức).
 */
import { ApiError } from './api';

let token: string | null = null;
let onExpired: (() => void) | null = null;
export const setPlatformToken = (t: string | null) => { token = t; };
export const onPlatformExpired = (fn: () => void) => { onExpired = fn; };

export async function papi<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const r = await fetch(`/api/platform-admin${path}`, {
    method: opts.method ?? (opts.body ? 'POST' : 'GET'), credentials: 'omit',
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const body = (r.headers.get('content-type') ?? '').includes('json') ? await r.json().catch(() => null) : null;
  if (r.ok) return body as T;
  const msg = Array.isArray(body?.message) ? body.message.join('; ') : body?.errors?.length ? `${body.message} ${body.errors.join('; ')}` : body?.message ?? (r.status >= 500 ? 'Hệ thống đang gặp sự cố.' : 'Không thể thực hiện thao tác.');
  // Sai mật khẩu khi xác nhận lại (REAUTH_FAILED) không làm mất phiên; hết hạn phiên thì quay về đăng nhập.
  if (r.status === 401 && token && body?.code !== 'REAUTH_FAILED') { token = null; onExpired?.(); }
  throw new ApiError(r.status, msg, body?.errors, body?.requestId, body?.code);
}

export const vnd = (n: number | null | undefined) => (n === null || n === undefined ? '—' : `${n.toLocaleString('vi-VN')} đ`);
