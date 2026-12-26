/**
 * Client riêng cho CỔNG KHÁCH HÀNG – phiên tách hẳn phiên nhân viên. Access token chỉ nằm trong bộ nhớ,
 * refresh token là cookie httpOnly (path /api/portal/auth) do máy chủ đặt.
 */
import { ApiError } from './api';

let token: string | null = null;
let refreshing: Promise<string | null> | null = null;
let onExpired: (() => void) | null = null;
export const setPortalToken = (t: string | null) => { token = t; };
export const onPortalExpired = (fn: () => void) => { onExpired = fn; };

export async function portalRefresh(): Promise<string | null> {
  refreshing ??= fetch('/api/portal/auth/refresh', { method: 'POST', credentials: 'same-origin' })
    .then(async (r) => (r.ok ? ((await r.json()).accessToken as string) : null)).catch(() => null)
    .then((t) => { token = t; return t; }).finally(() => { setTimeout(() => (refreshing = null), 0); });
  return refreshing;
}

async function send(path: string, init: RequestInit) {
  const go = () => fetch(`/api${path}`, { ...init, credentials: 'same-origin', headers: { ...(init.headers as Record<string, string>), ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  let r = await go();
  if (r.status === 401 && path.startsWith('/portal/') && !/\/portal\/auth\/(login|refresh|logout|forgot-password)/.test(path)) {
    if (await portalRefresh()) r = await go();
    if (r.status === 401) { token = null; onExpired?.(); }
  }
  return r;
}

async function fail(r: Response): Promise<never> {
  const body = (r.headers.get('content-type') ?? '').includes('json') ? await r.json().catch(() => null) : null;
  const msg = Array.isArray(body?.message) ? body.message.join('; ') : body?.errors?.length ? `${body.message} ${body.errors.join('; ')}` : body?.message ?? (r.status === 413 ? 'File quá lớn.' : r.status === 429 ? 'Bạn thao tác quá nhanh, vui lòng thử lại sau ít phút.' : r.status >= 500 ? 'Hệ thống đang gặp sự cố. Vui lòng thử lại sau.' : 'Không thể thực hiện thao tác.');
  throw new ApiError(r.status, msg, body?.errors, body?.requestId, body?.code);
}

export async function capi<T = any>(path: string, opts: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  const r = await send(path, { method: opts.method ?? (opts.body || opts.form ? 'POST' : 'GET'), headers: opts.body ? { 'Content-Type': 'application/json' } : {}, body: opts.form ?? (opts.body ? JSON.stringify(opts.body) : undefined) });
  if (!r.ok) return fail(r);
  return ((r.headers.get('content-type') ?? '').includes('json') ? r.json() : null) as Promise<T>;
}

export async function portalDownload(id: string, name: string) {
  const r = await send(`/portal/documents/${id}/download`, {});
  if (!r.ok) await fail(r);
  const url = URL.createObjectURL(await r.blob()); const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
}
