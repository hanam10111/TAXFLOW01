import { Injectable } from '@nestjs/common';
import AdmZip = require('adm-zip');
import { computePeriod, PeriodSpec } from '@taxflow/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { today } from '../../common/date.util';

export const fold = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'd').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');

const STOP = new Set(['cong', 'ty', 'tnhh', 'co', 'phan', 'cp', 'mtv', 'mot', 'thanh', 'vien', 'hai', 'tm', 'dv', 'sx', 'san', 'xuat', 'thuong', 'mai', 'dich', 'vu', 'va', 'xay', 'dung', 'dau', 'tu', 'kinh', 'doanh', 'ltd', 'jsc', 'corp', 'company', 'chi', 'nhanh', 'the']);
const ROMAN: Record<string, number> = { i: 1, ii: 2, iii: 3, iv: 4 };

export interface Suggestion {
  company?: { id: string; name: string; confidence: number; reason: string };
  period?: { spec: PeriodSpec; periodId?: string; confidence: number; reason: string };
  category?: { id: string; name: string; confidence: number; reason: string };
  task?: { id: string; code: string; confidence: number; candidates: number };
  candidates?: { companies: { id: string; name: string; score: number }[]; categories: { id: string; name: string; score: number }[] };
}

interface CompanyIdx { id: string; code: string; name: string; taxCode: string; tokens: string[]; phrase: string }

@Injectable()
export class ClassifierService {
  private cache = new Map<string, { companies: CompanyIdx[]; exp: number }>();
  constructor(private prisma: PrismaService) {}

  private async companies(orgId: string): Promise<CompanyIdx[]> {
    const hit = this.cache.get(orgId);
    if (hit && hit.exp > Date.now()) return hit.companies;
    const rows = await this.prisma.company.findMany({ where: { organizationId: orgId, deletedAt: null }, select: { id: true, code: true, name: true, taxCode: true } });
    const companies = rows.map((c) => {
      const all = fold(c.name).split(' ').filter(Boolean);
      const distinct = all.filter((t) => !STOP.has(t) && t.length >= 2);
      const tokens = distinct.length ? distinct : all;
      return { ...c, tokens, phrase: tokens.join(' ') };
    });
    this.cache.set(orgId, { companies, exp: Date.now() + 20_000 });
    return companies;
  }
  invalidate(orgId: string) { this.cache.delete(orgId); }

  // ───── content scan: lấy văn bản thô từ XML/CSV/TXT/XLSX/DOCX để tìm MST ─────
  private textOf(ext: string, buf: Buffer): string {
    try {
      if (['xml', 'csv', 'txt'].includes(ext)) return buf.subarray(0, 300_000).toString('utf8');
      if (['xlsx', 'docx'].includes(ext)) {
        const zip = new AdmZip(buf);
        const names = ext === 'xlsx' ? ['xl/sharedStrings.xml', 'xl/worksheets/sheet1.xml'] : ['word/document.xml'];
        return names.map((n) => zip.getEntry(n)?.getData().subarray(0, 300_000).toString('utf8') ?? '').join(' ');
      }
    } catch { /* bỏ qua: không đọc được nội dung */ }
    return '';
  }

  private detectCompany(nameFold: string, text: string, companies: CompanyIdx[]): { best?: Suggestion['company']; list: { id: string; name: string; score: number }[] } {
    const scores = new Map<string, { score: number; reason: string; tokenCount: number }>();
    const bump = (id: string, score: number, reason: string, tokenCount = 0) => { const cur = scores.get(id); if (!cur || score > cur.score) scores.set(id, { score, reason, tokenCount }); };
    const digits = nameFold.replace(/ /g, '');
    // 1) MST trong tên file
    for (const c of companies) {
      const tc = c.taxCode.replace(/\D/g, '');
      if (tc.length >= 10 && (digits.includes(tc) || nameFold.includes(tc))) bump(c.id, 0.98, `Mã số thuế ${c.taxCode} trong tên file`);
      const code = fold(c.code);
      if (code.length >= 3 && new RegExp(`(^| )${code}( |$)`).test(nameFold)) bump(c.id, 0.95, `Mã doanh nghiệp ${c.code} trong tên file`);
    }
    // 2) Tên doanh nghiệp
    const full: CompanyIdx[] = [];
    for (const c of companies) {
      if (!c.tokens.length || scores.has(c.id)) continue;
      const have = c.tokens.filter((t) => new RegExp(`(^| )${t}( |$)`).test(nameFold));
      if (have.length === c.tokens.length) full.push(c);
      else if (have.length / c.tokens.length >= 0.6 && have.some((t) => t.length >= 4)) bump(c.id, 0.55, 'Khớp một phần tên doanh nghiệp', have.length);
    }
    // loại các công ty có tập token là con thực sự của công ty khác cũng khớp đầy đủ (ABC ⊂ ABC Trading)
    const keep = full.filter((c) => !full.some((o) => o !== c && o.tokens.length > c.tokens.length && c.tokens.every((t) => o.tokens.includes(t))));
    keep.forEach((c) => bump(c.id, 0.88 + 0.015 * Math.min(c.tokens.length, 6), `Tên doanh nghiệp "${c.name}" trong tên file`, c.tokens.length));
    // 3) MST trong nội dung file
    if (text) {
      const found = new Set<string>();
      for (const m of text.matchAll(/(?<!\d)(\d{10})(?:-?(\d{3}))?(?!\d)/g)) found.add(m[1]);
      const hit = companies.filter((c) => found.has(c.taxCode.replace(/\D/g, '').slice(0, 10)));
      if (hit.length === 1) bump(hit[0].id, 0.93, `Mã số thuế ${hit[0].taxCode} trong nội dung file`);
      else if (hit.length > 1) hit.forEach((c) => bump(c.id, 0.5, 'Nội dung có nhiều mã số thuế khác nhau'));
    }
    const list = [...scores.entries()].map(([id, v]) => ({ id, name: companies.find((c) => c.id === id)!.name, score: v.score })).sort((a, b) => b.score - a.score);
    if (!list.length) return { list };
    const [a, b] = list;
    let conf = a.score;
    if (b && b.score >= 0.5 && a.score - b.score < 0.2) conf = Math.min(conf, 0.6); // mơ hồ → hạ độ tin cậy
    return { best: { id: a.id, name: a.name, confidence: Math.round(conf * 100) / 100, reason: scores.get(a.id)!.reason + (conf < a.score ? ' (nhiều doanh nghiệp tương tự)' : '') }, list };
  }

  private detectPeriod(nameFold: string, tz: string): { spec: PeriodSpec; confidence: number; reason: string } | undefined {
    const now = today(tz); const cy = +now.slice(0, 4); const cm = +now.slice(5, 7);
    let m: RegExpMatchArray | null;
    const yearOrNull = (y?: string) => (y ? +y : undefined);
    const mk = (fn: () => PeriodSpec, hasYear: boolean, reason: string) => { try { return { spec: fn(), confidence: hasYear ? 0.95 : 0.7, reason: hasYear ? reason : `${reason} (không ghi năm – cần xác nhận)` }; } catch { return undefined; } };
    if ((m = nameFold.match(/(?:^| )(20\d{2}) ?(0[1-9]|1[0-2])(?: |$)/))) return mk(() => computePeriod('MONTH', +m![1], +m![2]), true, 'Tháng/năm dạng YYYY-MM trong tên file');
    if ((m = nameFold.match(/(?:^| )(?:thang|th|t) ?0?(\d{1,2}) ?(20\d{2})?(?: |$)/))) { const mo = +m[1]; const y = yearOrNull(m[2]); if (mo >= 1 && mo <= 12) return mk(() => computePeriod('MONTH', y ?? (mo <= cm ? cy : cy - 1), mo), !!y, `Tháng ${mo}${y ? '/' + y : ''} trong tên file`); }
    if ((m = nameFold.match(/(?:^| )(0?[1-9]|1[0-2]) (20\d{2})(?: |$)/))) return mk(() => computePeriod('MONTH', +m![2], +m![1]), true, `Tháng ${m![1]}/${m![2]} trong tên file`);
    if ((m = nameFold.match(/(?:^| )(?:quy|q) ?(iv|iii|ii|i|[1-4]) ?(20\d{2})?(?: |$)/))) { const q = ROMAN[m[1]] ?? +m[1]; const y = yearOrNull(m[2]); return mk(() => computePeriod('QUARTER', y ?? cy, q), !!y, `Quý ${q}${y ? '/' + y : ''} trong tên file`); }
    if ((m = nameFold.match(/(?:^| )6 thang (dau|cuoi) nam ?(20\d{2})?(?: |$)/))) { const y = yearOrNull(m[2]); return mk(() => computePeriod('HALF_YEAR', y ?? cy, m![1] === 'dau' ? 1 : 2), !!y, '6 tháng trong tên file'); }
    if ((m = nameFold.match(/(?:^| )(?:nam|fy|bctc|quyet toan)? ?(20\d{2})(?: |$)/))) return mk(() => computePeriod('YEAR', +m![1], 1), true, `Năm ${m[1]} trong tên file`);
    return undefined;
  }

  private detectCategory(nameFold: string, text: string, cats: { id: string; name: string; keywords: string[] }[]): { best?: Suggestion['category']; list: { id: string; name: string; score: number }[] } {
    const res: { id: string; name: string; score: number; reason: string }[] = [];
    for (const c of cats) {
      let score = 0; let reason = '';
      const nm = fold(c.name);
      if (nm && nameFold.includes(nm)) { score = 0.95; reason = `Tên loại "${c.name}" trong tên file`; }
      for (const k of c.keywords) {
        const kw = fold(k); if (!kw) continue;
        if (new RegExp(`(^| )${kw}( |$)`).test(nameFold)) {
          const s = kw.includes(' ') ? 0.9 : kw.length >= 5 ? 0.75 : 0.65;
          if (s > score) { score = s; reason = `Từ khóa "${k}" trong tên file`; }
        }
      }
      if (c.name === 'Hóa đơn' && /<HDon>|<KHMSHDon>|<TTChung>/.test(text)) { score = Math.max(score, 0.92); reason = 'Nội dung XML là hóa đơn điện tử'; }
      if (score > 0) res.push({ id: c.id, name: c.name, score, reason });
    }
    res.sort((a, b) => b.score - a.score);
    if (!res.length) return { list: [] };
    let conf = res[0].score;
    if (res[1] && res[0].score - res[1].score < 0.1) conf = Math.min(conf, 0.65);
    return { best: { id: res[0].id, name: res[0].name, confidence: Math.round(conf * 100) / 100, reason: res[0].reason }, list: res.map(({ id, name, score }) => ({ id, name, score })) };
  }

  /** Phân loại một file. Không ghi dữ liệu – chỉ trả về đề xuất kèm độ tin cậy. */
  async classify(orgId: string, tz: string, file: { fileName: string; ext: string; buffer: Buffer }, known: { companyId?: string; categoryId?: string; periodId?: string } = {}): Promise<Suggestion> {
    const nameFold = fold(file.fileName.replace(/\.[^.]+$/, ''));
    const text = this.textOf(file.ext, file.buffer);
    const [companies, cats] = await Promise.all([this.companies(orgId), this.prisma.documentCategory.findMany({ where: { organizationId: orgId, deletedAt: null }, select: { id: true, name: true, keywords: true } })]);
    const out: Suggestion = {};
    const cand: NonNullable<Suggestion['candidates']> = { companies: [], categories: [] };
    if (!known.companyId) { const c = this.detectCompany(nameFold, text, companies); out.company = c.best; cand.companies = c.list.slice(0, 5); }
    if (!known.categoryId) { const c = this.detectCategory(nameFold, text, cats); out.category = c.best; cand.categories = c.list.slice(0, 5); }
    if (!known.periodId) {
      const p = this.detectPeriod(nameFold, tz);
      if (p) {
        const row = await this.prisma.taxPeriod.findFirst({ where: { organizationId: orgId, type: p.spec.type, year: p.spec.year, index: p.spec.index, deletedAt: null }, select: { id: true } });
        out.period = { ...p, periodId: row?.id };
      }
    }
    out.candidates = cand;
    return out;
  }
}
