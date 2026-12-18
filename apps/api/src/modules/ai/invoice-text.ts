import { Extraction, InvoiceData, Issue, MST_RE } from './invoice-xml';

/** Số theo kiểu Việt Nam (1.500.000 hoặc 1.500.000,50) hoặc kiểu Anh (1,500,000.50). */
export function parseVnNumber(raw: string): number | null {
  const s = raw.trim().replace(/\s/g, '');
  let t: string;
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) t = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) t = s.replace(/,/g, '');
  else if (/^\d+([.,]\d+)?$/.test(s)) t = s.replace(',', '.');
  else return null;
  const n = Number(t); return Number.isFinite(n) ? n : null;
}
const pad = (n: string | number) => String(n).padStart(2, '0');

/**
 * Suy đoán hóa đơn từ VĂN BẢN (PDF có lớp chữ hoặc OCR) bằng quy tắc. Đây là GỢI Ý: mọi trường đều bị đánh dấu "cần đối chiếu",
 * độ tin cậy luôn ≤ 0.6 và bị kéo xuống theo độ tin cậy OCR. Không có mô hình ngôn ngữ nào được gọi.
 */
export function extractInvoiceText(text: string, ocrConfidence: number | null): Extraction {
  // Bỏ dấu để khớp cả văn bản OCR bị mất dấu; chỉ lấy ra số/mã (ASCII) nên không ảnh hưởng nội dung.
  const t = text.replace(/\r/g, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');
  const first = (re: RegExp) => { const m = re.exec(t); return m ? m[1] : null; };
  const msts = [...t.matchAll(/(?:Ma\s*so\s*thue|MST|Tax\s*code)\s*(?:\(.*?\))?\s*[:：]?\s*(\d{10}(?:-?\d{3})?)/gi)].map((m) => m[1]);
  let date: string | null = null;
  const dm = /Ngay\s*(\d{1,2})\s*thang\s*(\d{1,2})\s*nam\s*(\d{4})/i.exec(t) ?? null;
  if (dm) date = `${dm[3]}-${pad(dm[2])}-${pad(dm[1])}`;
  else { const d2 = /(?:Ngay|Date)\s*[:：]?\s*(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})/i.exec(t); if (d2) date = `${d2[3]}-${pad(d2[2])}-${pad(d2[1])}`; }
  if (date) { const d = new Date(`${date}T00:00:00Z`); if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== date) date = null; }
  const money = (re: RegExp) => { const m = first(re); return m ? parseVnNumber(m) : null; };
  const data: InvoiceData = {
    format: 'TEXT_HEURISTIC', invoiceForm: first(/Mau\s*so\s*[:：]?\s*(\w{1,10})/i), series: first(/Ky\s*hieu\s*(?:\(.*?\))?\s*[:：]?\s*([A-Z0-9]{1,10})/i),
    number: first(/(?:So\s*hoa\s*don|So\s*\(No\.?\)|Invoice\s*No\.?|(?<!Mau\s*)So)\s*[:：.]?\s*(\d{1,8})\b/i), issueDate: date, currency: /\bUSD\b/.test(t) ? 'USD' : /VND|VNĐ|dong/i.test(t) ? 'VND' : null, exchangeRate: null,
    seller: { name: null, taxCode: msts[0] ?? null, address: null }, buyer: { name: null, taxCode: msts[1] ?? null, address: null }, items: [],
    totals: { beforeTax: money(/Cong\s*tien\s*hang[^\d\n]*([\d.,]+)/i), tax: money(/Tien\s*thue\s*GTGT[^\d\n]*([\d.,]+)/i), total: money(/Tong\s*(?:cong\s*)?(?:so\s*)?tien\s*thanh\s*toan[^\d\n]*([\d.,]+)/i), inWords: null }, signaturePresent: false,
  };
  const issues: Issue[] = [];
  const fields: [string, any, string][] = [['number', data.number, 'số hóa đơn'], ['issueDate', data.issueDate, 'ngày lập'], ['seller.taxCode', data.seller.taxCode, 'MST người bán'], ['buyer.taxCode', data.buyer.taxCode, 'MST người mua'], ['totals.total', data.totals.total, 'tổng thanh toán']];
  let found = 0;
  for (const [f, v, label] of fields) { if (v === null) issues.push({ field: f, reason: `Không tìm thấy ${label} trong văn bản.` }); else { found++; issues.push({ field: f, reason: 'Giá trị do quy tắc đoán từ văn bản — cần đối chiếu với bản gốc.' }); } }
  for (const [f, v] of [['seller.taxCode', data.seller.taxCode], ['buyer.taxCode', data.buyer.taxCode]] as const) if (v && !MST_RE.test(v)) issues.push({ field: f, reason: `MST "${v}" sai định dạng.` });
  if (data.totals.beforeTax !== null && data.totals.tax !== null && data.totals.total !== null && Math.abs(data.totals.beforeTax + data.totals.tax - data.totals.total) > 1) issues.push({ field: 'totals.total', reason: 'Tiền chưa thuế + thuế không khớp tổng thanh toán.' });
  issues.push({ field: 'items', reason: 'Dòng hàng hóa chưa được trích từ văn bản — nhập/đối chiếu thủ công.' });
  const base = 0.6 * (found / fields.length);
  const confidence = Math.round(Math.min(base, ocrConfidence ?? 1) * 100) / 100;
  return { data, confidence, fieldsToCheck: issues, warnings: ['Kết quả do quy tắc đoán từ văn bản, không phải dữ liệu hóa đơn gốc. Phải được người xác nhận trước khi dùng.'] };
}
