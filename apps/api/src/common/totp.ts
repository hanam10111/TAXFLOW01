import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';

/** TOTP theo RFC 6238 (SHA-1, 6 chữ số, bước 30 giây) – tương thích Google/Microsoft Authenticator, Authy… */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const base32Encode = (buf: Buffer) => { let bits = 0; let v = 0; let out = ''; for (const b of buf) { v = (v << 8) | b; bits += 8; while (bits >= 5) { out += B32[(v >>> (bits - 5)) & 31]; bits -= 5; } } if (bits > 0) out += B32[(v << (5 - bits)) & 31]; return out; };
export const base32Decode = (s: string) => { let bits = 0; let v = 0; const out: number[] = []; for (const c of s.replace(/=+$/, '').toUpperCase()) { const i = B32.indexOf(c); if (i < 0) continue; v = (v << 5) | i; bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(out); };
export const newSecret = () => base32Encode(randomBytes(20));
export const stepOf = (ms = Date.now()) => Math.floor(ms / 30_000);
export function hotp(secret: string, counter: number) {
  const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(counter));
  const h = createHmac('sha1', base32Decode(secret)).update(b).digest();
  const o = h[h.length - 1] & 15;
  const code = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(code % 1_000_000).padStart(6, '0');
}
/** Trả về bước thời gian khớp (cho phép lệch ±1 bước) hoặc null. */
export function verifyTotp(secret: string, code: string, now = Date.now()): number | null {
  const c = code.replace(/\s/g, ''); if (!/^\d{6}$/.test(c)) return null;
  const s = stepOf(now);
  for (const d of [0, -1, 1]) { const exp = hotp(secret, s + d); if (timingSafeEqual(Buffer.from(exp), Buffer.from(c))) return s + d; }
  return null;
}
export const otpauthUri = (secret: string, account: string, issuer = 'TaxFlow') => `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;

const key = () => createHash('sha256').update(`${process.env.JWT_SECRET ?? ''}:totp-secret-v1`).digest();
export function sealSecret(plain: string) { const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', key(), iv); const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]); return [iv, c.getAuthTag(), ct].map((x) => x.toString('base64')).join('.'); }
export function openSecret(sealed: string) { const [iv, tag, ct] = sealed.split('.').map((x) => Buffer.from(x, 'base64')); const d = createDecipheriv('aes-256-gcm', key(), iv); d.setAuthTag(tag); return Buffer.concat([d.update(ct), d.final()]).toString('utf8'); }
export const hashRecovery = (code: string) => createHash('sha256').update(code.replace(/[\s-]/g, '').toUpperCase()).digest('hex');
export const newRecoveryCodes = (n = 10) => Array.from({ length: n }, () => { const r = randomBytes(5).toString('hex').toUpperCase(); return `${r.slice(0, 5)}-${r.slice(5)}`; });
