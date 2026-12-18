/** Client gọi API. Access token chỉ nằm trong bộ nhớ; refresh token là cookie httpOnly do server đặt. */
let token: string | null = null;
let refreshing: Promise<string | null> | null = null;
export const setToken = (t: string | null) => { token = t; };
export const getToken = () => token;

export class ApiError extends Error {
  constructor(public status: number, message: string, public errors?: string[], public requestId?: string, public code?: string) { super(message); }
}
const BASE = '/api';

export async function refreshToken(): Promise<string | null> {
  refreshing ??= fetch(`${BASE}/auth/refresh`, { method: 'POST', credentials: 'same-origin' })
    .then(async (r) => (r.ok ? ((await r.json()).accessToken as string) : null)).catch(() => null)
    .then((t) => { token = t; return t; }).finally(() => { setTimeout(() => (refreshing = null), 0); });
  return refreshing;
}

async function parse(r: Response) {
  const ct = r.headers.get('content-type') ?? '';
  const body = ct.includes('json') ? await r.json().catch(() => null) : null;
  if (r.ok) return body;
  const msg = body?.errors?.length ? `${body.message} ${body.errors.join('; ')}` : body?.message ?? (r.status === 413 ? 'File quá lớn.' : r.status >= 500 ? 'Hệ thống đang gặp sự cố. Vui lòng thử lại sau.' : 'Không thể thực hiện thao tác.');
  throw new ApiError(r.status, Array.isArray(body?.message) ? body.message.join('; ') : msg, body?.errors, body?.requestId, body?.code);
}

export async function api<T = any>(path: string, opts: { method?: string; body?: any; form?: FormData; signal?: AbortSignal } = {}): Promise<T> {
  const go = () => fetch(`${BASE}${path}`, {
    method: opts.method ?? (opts.body || opts.form ? 'POST' : 'GET'), credentials: 'same-origin', signal: opts.signal,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
    body: opts.form ?? (opts.body ? JSON.stringify(opts.body) : undefined),
  });
  let r = await go();
  if (r.status === 401 && !path.startsWith('/auth/')) { if (await refreshToken()) r = await go(); }
  return parse(r);
}

/** Tải file (xuất Excel, tải tài liệu) kèm Authorization rồi kích hoạt tải xuống. */
export async function download(path: string, fallbackName = 'tai-xuong') {
  const go = () => fetch(`${BASE}${path}`, { credentials: 'same-origin', headers: token ? { Authorization: `Bearer ${token}` } : {} });
  let r = await go(); if (r.status === 401 && (await refreshToken())) r = await go();
  if (!r.ok) { await parse(r); return; }
  const cd = r.headers.get('content-disposition') ?? ''; const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd);
  const name = m ? decodeURIComponent(m[1]) : fallbackName;
  const url = URL.createObjectURL(await r.blob()); const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
}
/** Tải file bằng POST (vd: ZIP nhiều tài liệu) kèm Authorization. */
export async function downloadPost(path: string, body: unknown, fallbackName = 'tai-xuong') {
  const go = () => fetch(`${BASE}${path}`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  let r = await go(); if (r.status === 401 && (await refreshToken())) r = await go();
  if (!r.ok) { await parse(r); return { skipped: 0 }; }
  const cd = r.headers.get('content-disposition') ?? ''; const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd);
  const url = URL.createObjectURL(await r.blob()); const a = document.createElement('a'); a.href = url; a.download = m ? decodeURIComponent(m[1]) : fallbackName; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
  return { skipped: Number(r.headers.get('x-zip-skipped') ?? 0) };
}
export async function blobUrl(path: string): Promise<string> {
  const r = await fetch(`${BASE}${path}`, { credentials: 'same-origin', headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!r.ok) await parse(r); return URL.createObjectURL(await r.blob());
}
