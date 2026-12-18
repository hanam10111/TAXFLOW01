import { XMLParser } from 'fast-xml-parser';

export type Issue = { field: string; reason: string };
export type InvoiceData = {
  format: string; invoiceForm: string | null; series: string | null; number: string | null; issueDate: string | null; currency: string | null; exchangeRate: number | null;
  seller: { name: string | null; taxCode: string | null; address: string | null }; buyer: { name: string | null; taxCode: string | null; address: string | null };
  items: { no: string | null; name: string | null; unit: string | null; qty: number | null; unitPrice: number | null; amount: number | null; vatRate: string | null }[];
  totals: { beforeTax: number | null; tax: number | null; total: number | null; inWords: string | null };
  signaturePresent: boolean;
};
export type Extraction = { data: InvoiceData; confidence: number; fieldsToCheck: Issue[]; warnings: string[] };

export const MST_RE = /^\d{10}(-?\d{3})?$/;
const MAX_XML = 5 * 1024 * 1024;

/** Tìm giá trị đầu tiên (duyệt sâu) của thẻ có tên `name`. */
function find(o: any, name: string): any {
  if (o === null || typeof o !== 'object') return undefined;
  if (Array.isArray(o)) { for (const x of o) { const r = find(x, name); if (r !== undefined) return r; } return undefined; }
  if (name in o) return o[name];
  for (const k of Object.keys(o)) { const r = find(o[k], name); if (r !== undefined) return r; }
  return undefined;
}
const str = (v: any): string | null => { if (v === undefined || v === null || typeof v === 'object') return null; const s = String(v).trim(); return s === '' ? null : s; };
const num = (v: any): number | null => { const s = str(v); if (s === null) return null; const n = Number(s); return Number.isFinite(n) ? n : null; };
const arr = (v: any): any[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
const isoDate = (v: any): string | null => { const s = str(v); if (!s) return null; const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s); if (!m) return null; const d = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`); return d.toISOString().slice(0, 10) === `${m[1]}-${m[2]}-${m[3]}` ? `${m[1]}-${m[2]}-${m[3]}` : null; };

/** Đọc hóa đơn điện tử XML (cấu trúc TT78/2021: HDon > DLHDon). Chỉ đọc; KHÔNG kiểm tra chữ ký số hay đối chiếu cơ quan thuế. */
export function extractInvoiceXml(buf: Buffer, today = new Date().toISOString().slice(0, 10)): Extraction {
  if (buf.length > MAX_XML) throw new Error('Tệp XML quá lớn (tối đa 5 MB).');
  const text = buf.toString('utf8').replace(/^\uFEFF/, '');
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error('XML có khai báo DOCTYPE/ENTITY nên bị từ chối vì lý do an toàn.');
  let root: any;
  try { root = new XMLParser({ ignoreAttributes: true, parseTagValue: false, trimValues: true, removeNSPrefix: true, processEntities: true }).parse(text); } catch (e: any) { throw new Error(`XML không đọc được: ${String(e.message ?? e).slice(0, 120)}`); }
  const dl = find(root, 'DLHDon');
  if (!dl) throw new Error('Không phải hóa đơn điện tử theo cấu trúc TT78 (thiếu thẻ DLHDon).');
  const tt = dl.TTChung ?? {}; const nd = dl.NDHDon ?? {}; const nb = nd.NBan ?? {}; const nm = nd.NMua ?? {}; const tg = nd.TToan ?? {};
  const items = arr(nd.DSHHDVu?.HHDVu).map((h: any) => ({ no: str(h.STT), name: str(h.THHDVu), unit: str(h.DVTinh), qty: num(h.SLuong), unitPrice: num(h.DGia), amount: num(h.ThTien), vatRate: str(h.TSuat) }));
  const data: InvoiceData = {
    format: 'XML_TT78', invoiceForm: str(tt.KHMSHDon), series: str(tt.KHHDon), number: str(tt.SHDon), issueDate: isoDate(tt.NLap), currency: str(tt.DVTTe), exchangeRate: num(tt.TGia),
    seller: { name: str(nb.Ten), taxCode: str(nb.MST)?.replace(/\s/g, '') ?? null, address: str(nb.DChi) },
    buyer: { name: str(nm.Ten), taxCode: str(nm.MST)?.replace(/\s/g, '') ?? null, address: str(nm.DChi) },
    items, totals: { beforeTax: num(tg.TgTCThue), tax: num(tg.TgTThue), total: num(tg.TgTTTBSo), inWords: str(tg.TgTTTBChu) },
    signaturePresent: find(root, 'Signature') !== undefined || find(root, 'DSCKS') !== undefined,
  };
  const issues: Issue[] = [];
  const need = (f: string, v: any, label: string) => { if (v === null || v === undefined) issues.push({ field: f, reason: `Thiếu ${label}.` }); };
  need('number', data.number, 'số hóa đơn'); need('issueDate', data.issueDate, 'ngày lập hợp lệ'); need('seller.taxCode', data.seller.taxCode, 'MST người bán'); need('totals.total', data.totals.total, 'tổng tiền thanh toán');
  for (const [f, v] of [['seller.taxCode', data.seller.taxCode], ['buyer.taxCode', data.buyer.taxCode]] as const) if (v && !MST_RE.test(v)) issues.push({ field: f, reason: `Mã số thuế "${v}" không đúng định dạng (10 hoặc 13 số).` });
  if (data.issueDate && data.issueDate > today) issues.push({ field: 'issueDate', reason: 'Ngày lập hóa đơn nằm ở tương lai.' });
  const tol = !data.currency || data.currency === 'VND' ? 1 : 0.05;
  const lineSum = items.reduce((a, i) => a + (i.amount ?? 0), 0);
  if (data.totals.beforeTax !== null && items.length && items.every((i) => i.amount !== null) && Math.abs(lineSum - data.totals.beforeTax) > tol) issues.push({ field: 'totals.beforeTax', reason: `Tổng thành tiền các dòng (${lineSum}) khác tiền chưa thuế (${data.totals.beforeTax}).` });
  if (data.totals.beforeTax !== null && data.totals.tax !== null && data.totals.total !== null && Math.abs(data.totals.beforeTax + data.totals.tax - data.totals.total) > tol) issues.push({ field: 'totals.total', reason: `Tiền chưa thuế + thuế (${data.totals.beforeTax + data.totals.tax}) khác tổng thanh toán (${data.totals.total}).` });
  items.forEach((i, idx) => { if (i.qty !== null && i.unitPrice !== null && i.amount !== null && Math.abs(i.qty * i.unitPrice - i.amount) > Math.max(tol, Math.abs(i.amount) * 0.001)) issues.push({ field: `items[${idx}].amount`, reason: `Dòng ${i.no ?? idx + 1}: số lượng × đơn giá khác thành tiền.` }); });
  if (!items.length) issues.push({ field: 'items', reason: 'Không có dòng hàng hóa/dịch vụ.' });
  const confidence = issues.length ? Math.max(0.2, 0.9 - 0.15 * issues.length) : 0.98;
  return { data, confidence: Math.round(confidence * 100) / 100, fieldsToCheck: issues, warnings: [data.signaturePresent ? 'Có chữ ký số trong tệp nhưng hệ thống CHƯA kiểm tra hiệu lực chữ ký và chưa đối chiếu với cơ quan thuế.' : 'Tệp không có chữ ký số; hệ thống chưa đối chiếu với cơ quan thuế.'] };
}
