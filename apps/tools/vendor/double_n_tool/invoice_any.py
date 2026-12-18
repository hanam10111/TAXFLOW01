# -*- coding: utf-8 -*-
"""Đọc hóa đơn / biên lai của BẤT KỲ nhà cung cấp nước ngoài nào (TikTok, Agoda, Google, Meta, Microsoft, Booking...)
để lập bảng kê khai thuế nhà thầu (FCT).

Cách làm: lấy chữ trong PDF (PDF scan thì OCR), rồi tìm các trường theo nhãn song ngữ Anh–Việt:
nhà cung cấp, MST/VAT ID, số hóa đơn, ngày, tiền tệ, tiền trước thuế, thuế, tổng, bên mua.
Hóa đơn Meta dùng bộ đọc riêng (chính xác hơn). Mỗi dòng có "độ tin cậy" và ghi chú — trường nào không chắc
thì để trống và đưa vào sheet "Cần rà soát", KHÔNG tự đoán.
"""
import os
import re
import shutil
import tempfile
from collections import Counter
from datetime import date, datetime

import pdfplumber
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter as CL
from openpyxl.worksheet.datavalidation import DataValidation

from common import Cancelled, walk_collect
from fx_any import _to_float

# ── hằng số ──────────────────────────────────────────────────────────────────
MONTHS = {m: i for i, names in enumerate(
    [("jan", "january", "janvier"), ("feb", "february"), ("mar", "march"), ("apr", "april"), ("may",), ("jun", "june"),
     ("jul", "july"), ("aug", "august"), ("sep", "sept", "september"), ("oct", "october"), ("nov", "november"),
     ("dec", "december")], 1) for m in names}
CODES = ("USD", "EUR", "GBP", "SGD", "VND", "JPY", "AUD", "CAD", "HKD", "CNY", "KRW", "THB", "MYR", "IDR", "INR",
         "CHF", "NZD", "TWD", "AED")
COMPANY = re.compile(
    r"([A-Z][\w&.,'’\-]*(?:\s+[\w&.,'’\-]+){0,6}?\s+(?:Pte\.?\s*Ltd\.?|Pty\.?\s*Ltd\.?|Ltd\.?|Limited|L\.?L\.?C\.?|Inc\.?|"
    r"Incorporated|GmbH|B\.V\.|BV|S\.A\.|S\.?r\.?l\.?|Corporation|Corp\.?|Company|AG|UAB|K\.K\.|Co\.,?\s*Ltd\.?))(?=[\s,.;)]|$)(?!\s*(?:Pte|Ltd|Limited|LLC|Inc))")
VN_MARK = re.compile(r"CÔNG TY|CONG TY|TNHH|CỔ PHẦN|JSC|VIỆT NAM|VIET ?NAM|Hồ Chí Minh|Ho Chi Minh|Hà Nội|Hanoi", re.I)
COUNTRIES = [("Singapore", "Singapore"), ("Ireland", "Ireland"), ("United States", "Hoa Kỳ"), ("U.S.A", "Hoa Kỳ"),
             ("USA", "Hoa Kỳ"), ("California", "Hoa Kỳ"), ("United Kingdom", "Anh"), ("Hong Kong", "Hồng Kông"),
             ("China", "Trung Quốc"), ("Japan", "Nhật Bản"), ("Netherlands", "Hà Lan"), ("Germany", "Đức"),
             ("Australia", "Úc"), ("Thailand", "Thái Lan"), ("Malaysia", "Malaysia"), ("Luxembourg", "Luxembourg"),
             ("Canada", "Canada"), ("Korea", "Hàn Quốc"), ("India", "Ấn Độ")]
SUFFIX_COUNTRY = [(r"Pte", "Singapore"), (r"Pty", "Úc"), (r"GmbH", "Đức"), (r"B\.?V\b", "Hà Lan"), (r"K\.K", "Nhật Bản")]

PROFILES = [  # (từ khóa trong văn bản, tên mặc định, nước, loại dịch vụ mặc định)
    (r"TikTok", "TikTok Pte. Ltd.", "Singapore", "Quảng cáo trực tuyến"),
    (r"Agoda", "Agoda Company Pte. Ltd.", "Singapore", "Dịch vụ đặt phòng / lưu trú"),
    (r"Booking\.com", "Booking.com B.V.", "Hà Lan", "Dịch vụ đặt phòng / lưu trú"),
    (r"Airbnb", "Airbnb Ireland UC", "Ireland", "Dịch vụ đặt phòng / lưu trú"),
    (r"Google", "Google Asia Pacific Pte. Ltd.", "Singapore", "Quảng cáo trực tuyến"),
    (r"Microsoft", "Microsoft", "", "Phần mềm / dịch vụ đám mây"),
    (r"Amazon Web Services|AWS", "Amazon Web Services", "", "Phần mềm / dịch vụ đám mây"),
    (r"Adobe", "Adobe", "", "Phần mềm / dịch vụ đám mây"),
    (r"LinkedIn", "LinkedIn Singapore Pte. Ltd.", "Singapore", "Quảng cáo trực tuyến"),
    (r"Zoom", "Zoom Video Communications", "Hoa Kỳ", "Phần mềm / dịch vụ đám mây"),
    (r"Apple", "Apple", "", "Phần mềm / dịch vụ đám mây"),
    (r"Alibaba", "Alibaba", "Trung Quốc", "Khác"),
]
CATEGORIES = [  # (loại, regex nhận diện)
    ("Quảng cáo trực tuyến", r"advertis|ads?\b|campaign|impression|quảng cáo|ad spend|promot"),
    ("Dịch vụ đặt phòng / lưu trú", r"hotel|booking|check-?in|room|stay|accommodation|lưu trú|khách sạn|đặt phòng"),
    ("Phần mềm / dịch vụ đám mây", r"subscription|licen[sc]e|software|cloud|hosting|saas|server|domain|phần mềm|thuê bao"),
    ("Vận tải / logistics", r"freight|shipping|logistic|vận chuyển|cước"),
]
CATEGORY_LIST = [c for c, _ in CATEGORIES] + ["Khác"]
SERVICE_RATE = 0.05          # mặc định tham khảo — người dùng sửa ở sheet "Tham số thuế"

MONEY = r"(?:(?:US|S|HK|A|C|NZ)?\$|€|£|¥|₫)?\s?\d{1,3}(?:[.,\s]\d{3})*(?:[.,]\d{1,4})?|\d+(?:[.,]\d{1,4})?"
MONEY_RE = re.compile(MONEY)


# ── tiện ích ─────────────────────────────────────────────────────────────────
def parse_date_text(s):
    """Trả về (date | None, mơ_hồ). Hiểu dd/mm/yyyy, yyyy-mm-dd, 'Mar 5, 2025', '5 March 2025', '15 tháng 3, 2025'."""
    s = s.strip()
    m = re.search(r"(?<!\d)(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)", s)
    if m:
        try:
            return date(int(m[1]), int(m[2]), int(m[3])), False
        except ValueError:
            pass
    m = re.search(r"(?<!\d)(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2})(?!\d)", s)
    if m:
        a, b, y = int(m[1]), int(m[2]), int(m[3])
        try:
            if a > 12:
                return date(y, b, a), False
            if b > 12:
                return date(y, a, b), False
            return date(y, b, a), a != b                      # mặc định ngày/tháng, báo mơ hồ
        except ValueError:
            pass
    m = re.search(r"(?<!\d)(\d{1,2})\s*(?:st|nd|rd|th)?[\s\-]+([A-Za-z]{3,9})\.?,?[\s\-]+(20\d{2})", s)
    if m and m[2].lower() in MONTHS:
        try:
            return date(int(m[3]), MONTHS[m[2].lower()], int(m[1])), False
        except ValueError:
            pass
    m = re.search(r"([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})", s)
    if m and m[1].lower() in MONTHS:
        try:
            return date(int(m[3]), MONTHS[m[1].lower()], int(m[2])), False
        except ValueError:
            pass
    m = re.search(r"(\d{1,2})\s*tháng\s*(\d{1,2})[,\s]*(?:năm\s*)?(20\d{2})", s, re.I)
    if m:
        try:
            return date(int(m[3]), int(m[2]), int(m[1])), False
        except ValueError:
            pass
    return None, False


def money_in(s):
    """Số tiền cuối cùng trong chuỗi (bỏ ký hiệu tiền tệ); None nếu không có."""
    s = re.sub(r"\d+(?:\.\d+)?\s*%", " ", s)
    vals = []
    for t in MONEY_RE.findall(s):
        t = re.sub(r"[^\d.,]", "", t.replace(" ", ""))
        if not t or not re.search(r"\d", t):
            continue
        try:
            vals.append(_to_float(t))
        except ValueError:
            pass
    return vals[-1] if vals else None


def _lines(text):
    return [re.sub(r"\s+", " ", l).strip() for l in text.splitlines() if l.strip()]


def find_after(lines, label_re, value_fn, *, look_next=True, start=0):
    """Tìm dòng khớp nhãn; lấy giá trị ở cùng dòng (sau nhãn) hoặc dòng kế tiếp."""
    rx = re.compile(label_re, re.I)
    for i in range(start, len(lines)):
        m = rx.search(lines[i])
        if not m:
            continue
        v = value_fn(lines[i][m.end():])
        if v is None and look_next and i + 1 < len(lines):
            v = value_fn(lines[i + 1])
        if v is not None:
            return v, i
    return None, -1


# ── trích xuất từng trường ───────────────────────────────────────────────────
def get_invoice_no(lines, fname):
    def val(s):
        for m in re.finditer(r"[A-Za-z0-9][A-Za-z0-9\-_/.]{2,32}", s):
            t = m.group(0).strip(".-/")
            if re.search(r"\d", t) and not re.fullmatch(r"20\d{2}[-/.]\d{1,2}[-/.]\d{1,2}", t):
                return t
        return None
    labels = (r"(?:tax\s+)?invoice\s*(?:no\.?|number|num\.?|id|#)\s*[:#]?",
              r"receipt\s*(?:no\.?|number|#|id)\s*[:#]?", r"(?:document|statement|bill)\s*(?:no\.?|number|#|id)\s*[:#]?",
              r"số\s*(?:hóa đơn|chứng từ|biên lai)\s*[:#]?", r"hóa đơn\s*(?:số|#)\s*[:#]?",
              r"reference\s*(?:no\.?|number|#)\s*[:#]?", r"\binvoice\b\s*[:#]")
    for lb in labels:
        v, _ = find_after(lines, lb, val, look_next=True)
        if v:
            return v
    m = re.search(r"[A-Za-z0-9\-_]*\d{4,}[A-Za-z0-9\-_]*", os.path.splitext(fname)[0])
    return m.group(0) if m else ""


def get_date(lines):
    labels = (r"invoice\s*date|date\s*of\s*(?:issue|invoice)|issue\s*date|issued(?:\s*on)?|billing\s*date|"
              r"ngày\s*(?:hóa đơn|lập|xuất|phát hành)|payment\s*date|ngày\s*thanh toán|\bdate\b|ngày")
    ambiguous = False
    for lb in (labels,):
        rx = re.compile(lb, re.I)
        for i, l in enumerate(lines):
            m = rx.search(l)
            if not m:
                continue
            for cand in (l[m.end():], lines[i + 1] if i + 1 < len(lines) else ""):
                d, amb = parse_date_text(cand)
                if d:
                    return d, amb
    for l in lines:
        d, amb = parse_date_text(l)
        if d:
            return d, amb
    return None, ambiguous


def get_currency(text, lines, total_idx):
    near = " ".join(lines[max(0, total_idx - 1):total_idx + 2]) if total_idx >= 0 else ""
    for src in (near, text):
        cnt = Counter(re.findall(r"(?<![A-Za-z])(" + "|".join(CODES) + r")(?![A-Za-z])", src))
        if cnt:
            return cnt.most_common(1)[0][0], ""
        if "₫" in src or "đ" in src and re.search(r"\d\s?đ\b", src):
            return "VND", ""
        if "€" in src:
            return "EUR", ""
        if "£" in src:
            return "GBP", ""
        if re.search(r"US\$", src):
            return "USD", ""
        if "$" in src:
            return "USD", "Chỉ có ký hiệu $ — kiểm tra lại loại tiền (USD/SGD/AUD…)"
    return "", ""


def get_amounts(lines):
    """(sub, tax, total, rate, idx_total)."""
    def scan(include, exclude=None, last=False):
        hit = None
        for i, l in enumerate(lines):
            if re.search(include, l, re.I) and not (exclude and re.search(exclude, l, re.I)):
                v = money_in(re.split(include, l, flags=re.I, maxsplit=1)[-1]) if re.search(include, l, re.I) else None
                if v is None and i + 1 < len(lines) and not re.search(r"[A-Za-z]{4,}", lines[i + 1]):
                    v = money_in(lines[i + 1])
                if v is not None:
                    hit = (v, i)
                    if not last:
                        return hit
        return hit
    bad_total = r"sub-?\s*total|excl|before|net|tax total|total tax|vat|gst|thuế|chưa"
    total = None
    for inc, last in ((r"total\s*(?:amount\s*)?(?:due|payable|charged)|amount\s*due|balance\s*due|grand\s*total|invoice\s*total", False),
                      (r"tổng\s*(?:cộng|thanh toán|tiền|giá trị)|thành tiền", False),
                      (r"amount\s*(?:paid|charged)|total\s*paid", False),
                      (r"\btotal\b", True)):
        total = scan(inc, bad_total, last)
        if total:
            break
    sub = scan(r"sub-?\s*total|net\s*(?:amount|total)|amount\s*before\s*(?:tax|vat|gst)|total\s*(?:excl|before)[^\d]*(?:tax|vat|gst)?|"
               r"tổng phụ|trước thuế|chưa\s*(?:có\s*)?thuế")
    tax_lines = [(i, l) for i, l in enumerate(lines)
                 if re.search(r"\b(?:vat|gst|sales tax|tax|thuế(?:\s*gtgt)?)\b", l, re.I)
                 and not re.search(r"tax\s*(?:id|reg|no|number|invoice)|mã số thuế|mst|excl|before|total tax\s*id|tax code|chưa|trước|net\b|sub-?total", l, re.I)]
    tax, rate = None, None
    for i, l in tax_lines:
        mr = re.search(r"(\d+(?:[.,]\d+)?)\s*%", l)
        v = money_in(l)
        if v is None and i + 1 < len(lines) and not re.search(r"[A-Za-z]{4,}", lines[i + 1]):
            v = money_in(lines[i + 1])
        if v is not None:
            tax = (tax or 0) + v if mr is None or v != float(mr[1].replace(",", ".")) else tax
            if mr and rate is None:
                rate = float(mr[1].replace(",", "."))
    return (sub[0] if sub else None, tax, total[0] if total else None, rate, total[1] if total else -1)


def get_vendor(text, lines, buyer_hint=""):
    brand = None
    for rx, name, country, svc in PROFILES:
        if re.search(rx, text, re.I):
            brand = (rx, name, country, svc)
            break
    cands = []
    for l in lines[:60]:
        if VN_MARK.search(l):
            continue
        for m in COMPANY.finditer(l):
            c = re.sub(r"\s+", " ", m.group(1)).strip(" ,")
            if buyer_hint and buyer_hint.lower() in c.lower():
                continue
            if c not in cands and len(c) > 5:
                cands.append(c)
    vendor = None
    if brand:
        vendor = next((c for c in cands if re.search(brand[0], c, re.I)), None) or brand[1]
    elif cands:
        vendor = cands[0]
    else:
        vendor = lines[0][:60] if lines else ""
    country = brand[2] if brand else ""
    head = " ".join(lines[:30])
    for key, vn in COUNTRIES:
        if re.search(r"\b" + re.escape(key) + r"\b", head):
            country = vn
            break
    if not country:
        for rx, c in SUFFIX_COUNTRY:
            if re.search(rx, vendor):
                country = c
                break
    return vendor, country, (brand[3] if brand else "")


def get_buyer(lines):
    def val(s):
        s = s.strip(" :-")
        return s if len(s) > 3 and not re.fullmatch(r"[\d\W]+", s) else None
    v, i = find_after(lines, r"(?:bill(?:ed)?\s*to|sold\s*to|customer|client|người mua|đơn vị mua(?: hàng)?|khách hàng|tên đơn vị)\s*[:\-]?", val)
    if v and VN_MARK.search(v):
        return v
    for l in lines:
        if re.search(r"CÔNG TY|CONG TY|TNHH|CỔ PHẦN|JSC", l, re.I) and len(l) < 120:
            return l.strip(" :")
    return v or ""


def get_tax_ids(text):
    """(MST bên mua — 10/13 số VN, mã thuế NCC)."""
    buyer = ""
    m = re.search(r"(?:mã số thuế|MST|tax\s*(?:code|id)|VAT\s*(?:no|id|number)?)[^\d]{0,12}(\d{10}(?:-\d{3})?)\b", text, re.I)
    if m:
        buyer = m.group(1)
    vend = ""
    for m in re.finditer(r"(?:VAT|GST|Tax)\s*(?:Reg(?:istration)?\.?|ID|No\.?|Number)?\s*(?:ID|No\.?|Number)?\s*[:#]?\s*([A-Z]{0,3}[\dA-Z][\dA-Z\-]{6,18})",
                         text):
        c = m.group(1)
        if re.search(r"\d{4}", c) and c.replace("-", "") != buyer.replace("-", "") and not re.fullmatch(r"20\d{2}.*", c):
            vend = c
            break
    return buyer, vend


def get_status(text):
    t = text.lower()
    if re.search(r"không thành công|failed|declined", t):
        return "Không thành công"
    if re.search(r"đã thanh toán|\bpaid\b|payment received|amount paid|thanh toán thành công|\bsettled\b", t):
        return "Đã thanh toán"
    if re.search(r"chưa thanh toán|\bunpaid\b|overdue|amount due|balance due|\bpending\b", t):
        return "Chưa thanh toán"
    return "Không rõ"


def get_category(text, default):
    best, sc = default or "Khác", 0
    for name, rx in CATEGORIES:
        n = len(re.findall(rx, text, re.I))
        if n > sc:
            best, sc = name, n
    return best if (sc or default) else "Khác"


# ── đọc 1 file ───────────────────────────────────────────────────────────────
def read_pdf_text(fp, log):
    try:
        with pdfplumber.open(fp) as pdf:
            t = "\n".join(p.extract_text() or "" for p in pdf.pages)
    except Exception:                                          # noqa: BLE001
        t = ""
    if len(re.sub(r"\s", "", t)) >= 40:
        return t, False
    import engine
    return engine._ocr_pdf(fp, log), True


def parse_generic(fp, log=print):
    text, ocr = read_pdf_text(fp, log)
    base = os.path.basename(fp)
    notes = ["Đọc bằng OCR — kiểm tra số liệu"] if ocr else []

    if "Ngày lập hóa đơn/thanh toán" in text:                  # hóa đơn Meta tiếng Việt: dùng bộ đọc chuyên dụng
        import engine
        r = engine.parse_pdf(fp)
        return dict(vendor=engine.META_NAME, country="Ireland", vtax=engine.META_TAX, inv=r["inv"] or r["ref"] or r["txn"],
                    date=r["date"].date(), cat="Quảng cáo trực tuyến", buyer=r["buyer"], btax=r["btax"], cur="VND",
                    sub=r["sub"], tax=r["vat"], total=r["total"], status=r["status"] or "Không rõ", file=base,
                    conf="Cao", notes="Hóa đơn Meta (bộ đọc chuyên dụng)" + ("" if r["vat"] else " · Meta không thu VAT trên chứng từ"))

    lines = _lines(text)
    if not lines:
        raise ValueError("file không có chữ đọc được")
    if not re.search(r"invoice|receipt|hóa đơn|biên lai|statement|bill|tax", text, re.I) and not re.search(r"total|tổng", text, re.I):
        raise ValueError("không giống hóa đơn / biên lai")
    buyer = get_buyer(lines)
    vendor, country, svc = get_vendor(text, lines, buyer)
    inv = get_invoice_no(lines, base)
    d, amb = get_date(lines)
    sub, tax, total, rate, ti = get_amounts(lines)
    cur, cnote = get_currency(text, lines, ti)
    btax, vtax = get_tax_ids(text)
    if cnote:
        notes.append(cnote)
    if amb:
        notes.append("Ngày dạng số mơ hồ (ngày/tháng hay tháng/ngày) — đã hiểu là ngày/tháng")
    if total is None and sub is not None:
        total = sub + (tax or 0)
    if total is not None and sub is None:
        sub = total - (tax or 0)
    if None not in (sub, tax, total) and abs(sub + tax - total) > max(1.0, total * 0.005):
        notes.append(f"Trước thuế + thuế ({sub + tax:,.2f}) ≠ tổng ({total:,.2f}) — kiểm tra")
    if tax is None:
        tax = 0.0
    found = [bool(vendor), bool(inv), d is not None, total is not None, bool(cur)]
    conf = "Cao" if all(found) and not notes else ("Trung bình" if sum(found) >= 4 else "Thấp")
    miss = [n for n, f in zip(("nhà cung cấp", "số hóa đơn", "ngày", "tổng tiền", "tiền tệ"), found) if not f]
    if miss:
        notes.append("Thiếu: " + ", ".join(miss))
    return dict(vendor=vendor, country=country, vtax=vtax, inv=inv, date=d, cat=get_category(text, svc), buyer=buyer,
                btax=btax, cur=cur, sub=sub, tax=tax, total=total, status=get_status(text), file=base, conf=conf,
                notes=" · ".join(notes))


# ── tỷ giá từ file do công cụ Tỷ giá ngân hàng tạo ──────────────────────────
def load_fx(path):
    """Trả về {(ngân hàng, tiền tệ): [(ngày, mua_ck, bán), ...]} sắp theo ngày."""
    import openpyxl
    ws = openpyxl.load_workbook(path, read_only=True, data_only=True)["Chi tiết"]
    out = {}
    for r in ws.iter_rows(min_row=2, values_only=True):
        if not r or not r[0] or not isinstance(r[1], (datetime, date)):
            continue
        d = r[1].date() if isinstance(r[1], datetime) else r[1]
        out.setdefault((r[0], r[3]), []).append((d, r[5], r[6]))
    for v in out.values():
        v.sort()
    return out


def fx_for(fx, bank, cur, d):
    if cur == "VND":
        return 1.0, "VND"
    if not fx or d is None:
        return None, ""
    banks = {b for b, _ in fx}
    if bank not in banks:
        bank = sorted(banks)[0]
    rows = [x for x in fx.get((bank, cur), []) if x[0] <= d]
    if not rows:
        return None, ""
    day, ck, _ = rows[-1]
    return ck, f"{bank} · Mua CK · {day:%d/%m/%Y}"


# ── xuất Excel ───────────────────────────────────────────────────────────────
NAVY, BLUE = "0D3B6E", "2E75B6"
_t = Side(style="thin", color="B0C4DE")
BD = Border(left=_t, right=_t, top=_t, bottom=_t)
COLS = ["STT", "Nhà cung cấp nước ngoài", "Quốc gia", "MST / VAT ID của NCC", "Số hóa đơn", "Ngày hóa đơn", "Loại dịch vụ",
        "Bên mua", "MST bên mua", "Trạng thái thanh toán", "Tiền tệ", "Giá trị trước thuế", "Thuế NCC đã thu trên hóa đơn",
        "Tổng thanh toán", "Tỷ giá (VND)", "Nguồn tỷ giá", "NCC tự đăng ký nộp thuế? (Có/Không)", "Giá trị tính thuế (VND)",
        "Thuế suất GTGT nhà thầu", "Thuế suất TNDN nhà thầu", "GTGT nhà thầu phải nộp", "TNDN nhà thầu phải nộp",
        "Độ tin cậy", "Ghi chú / cần kiểm tra", "Tên file"]
CI = {n: i + 1 for i, n in enumerate(COLS)}


def L(name):
    return CL(CI[name])


def build_excel(rows, out):
    wb = Workbook()
    ws = wb.active
    ws.title = "Chi tiết hóa đơn"
    n = len(rows)
    last = n + 1
    for i, h in enumerate(COLS, 1):
        c = ws.cell(1, i, h)
        c.font, c.fill = Font(name="Arial", bold=True, color="FFFFFF", size=10), PatternFill("solid", fgColor=BLUE)
        c.alignment, c.border = Alignment(horizontal="center", vertical="center", wrap_text=True), BD
    ws.row_dimensions[1].height = 54
    P = "'Tham số thuế'!"
    for k, r in enumerate(rows, start=2):
        base_expr = f'IF({L("Giá trị trước thuế")}{k}>0,{L("Giá trị trước thuế")}{k},{L("Tổng thanh toán")}{k})'
        skip = f'OR({L("Thuế NCC đã thu trên hóa đơn")}{k}>0,{L("NCC tự đăng ký nộp thuế? (Có/Không)")}{k}="Có",' \
               f'{L("Trạng thái thanh toán")}{k}="Chưa thanh toán",{L("Trạng thái thanh toán")}{k}="Không thành công",' \
               f'{L("Tỷ giá (VND)")}{k}="")'
        vals = {
            "STT": k - 1, "Nhà cung cấp nước ngoài": r["vendor"], "Quốc gia": r["country"] or "—",
            "MST / VAT ID của NCC": r["vtax"] or "—", "Số hóa đơn": r["inv"] or "—", "Ngày hóa đơn": r["date"],
            "Loại dịch vụ": r["cat"], "Bên mua": r["buyer"] or "—", "MST bên mua": r["btax"] or "—",
            "Trạng thái thanh toán": r["status"], "Tiền tệ": r["cur"] or "—", "Giá trị trước thuế": r["sub"],
            "Thuế NCC đã thu trên hóa đơn": r["tax"], "Tổng thanh toán": r["total"], "Tỷ giá (VND)": r.get("fx"),
            "Nguồn tỷ giá": r.get("fxsrc") or "", "NCC tự đăng ký nộp thuế? (Có/Không)": "Không",
            "Giá trị tính thuế (VND)": f'=IF({L("Tỷ giá (VND)")}{k}="","",ROUND({base_expr}*{L("Tỷ giá (VND)")}{k},0))',
            "Thuế suất GTGT nhà thầu": f'=IFERROR(VLOOKUP({L("Loại dịch vụ")}{k},{P}$A$5:$C$12,2,FALSE),0)',
            "Thuế suất TNDN nhà thầu": f'=IFERROR(VLOOKUP({L("Loại dịch vụ")}{k},{P}$A$5:$C$12,3,FALSE),0)',
            "GTGT nhà thầu phải nộp": f'=IF({skip},0,ROUND({L("Giá trị tính thuế (VND)")}{k}*{L("Thuế suất GTGT nhà thầu")}{k},0))',
            "TNDN nhà thầu phải nộp": f'=IF({skip},0,ROUND({L("Giá trị tính thuế (VND)")}{k}*{L("Thuế suất TNDN nhà thầu")}{k},0))',
            "Độ tin cậy": r["conf"], "Ghi chú / cần kiểm tra": r["notes"], "Tên file": r["file"]}
        for name, v in vals.items():
            c = ws.cell(k, CI[name], v)
            c.font, c.border = Font(name="Arial", size=10), BD
            c.alignment = Alignment(vertical="center", wrap_text=name in ("Ghi chú / cần kiểm tra", "Bên mua"))
        ws.cell(k, CI["Ngày hóa đơn"]).number_format = "dd/mm/yyyy"
        for nm in ("Giá trị trước thuế", "Thuế NCC đã thu trên hóa đơn", "Tổng thanh toán"):
            ws.cell(k, CI[nm]).number_format = "#,##0.00"
        for nm in ("Tỷ giá (VND)",):
            ws.cell(k, CI[nm]).number_format = "#,##0.00"
        for nm in ("Giá trị tính thuế (VND)", "GTGT nhà thầu phải nộp", "TNDN nhà thầu phải nộp"):
            ws.cell(k, CI[nm]).number_format = "#,##0"
        for nm in ("Thuế suất GTGT nhà thầu", "Thuế suất TNDN nhà thầu"):
            ws.cell(k, CI[nm]).number_format = "0.0%"
        for nm in ("Tỷ giá (VND)", "NCC tự đăng ký nộp thuế? (Có/Không)"):                 # ô người dùng được nhập
            ws.cell(k, CI[nm]).fill = PatternFill("solid", fgColor="FFFFE0")
        if r["conf"] != "Cao":
            ws.cell(k, CI["Độ tin cậy"]).fill = PatternFill("solid", fgColor="FFE699" if r["conf"] == "Trung bình" else "F4B6B6")
    t = n + 2
    ws.cell(t, CI["Tiền tệ"], "Tổng (VND)").font = Font(name="Arial", bold=True)
    for nm in ("Giá trị tính thuế (VND)", "GTGT nhà thầu phải nộp", "TNDN nhà thầu phải nộp"):
        c = ws.cell(t, CI[nm], f"=SUM({L(nm)}2:{L(nm)}{last})")
        c.font, c.number_format, c.border = Font(name="Arial", bold=True), "#,##0", BD
    dv = DataValidation(type="list", formula1='"Có,Không"', allow_blank=True)
    ws.add_data_validation(dv)
    dv.add(f'{L("NCC tự đăng ký nộp thuế? (Có/Không)")}2:{L("NCC tự đăng ký nộp thuế? (Có/Không)")}{last}')
    dv2 = DataValidation(type="list", formula1=f"{P}$A$5:$A$12", allow_blank=True)
    ws.add_data_validation(dv2)
    dv2.add(f'{L("Loại dịch vụ")}2:{L("Loại dịch vụ")}{last}')
    widths = [6, 34, 13, 18, 22, 13, 24, 34, 14, 15, 8, 16, 16, 16, 12, 30, 16, 18, 11, 11, 17, 17, 11, 50, 34]
    for i, w in enumerate(widths, 1):
        ws.column_dimensions[CL(i)].width = w
    ws.freeze_panes = "C2"
    ws.auto_filter.ref = f"A1:{CL(len(COLS))}{last}"

    # Tổng hợp theo NCC
    s = wb.create_sheet("Tổng hợp theo NCC")
    hd = ["Nhà cung cấp", "Số chứng từ", "Giá trị tính thuế (VND)", "GTGT nhà thầu phải nộp", "TNDN nhà thầu phải nộp"]
    for i, h in enumerate(hd, 1):
        c = s.cell(1, i, h)
        c.font, c.fill = Font(name="Arial", bold=True, color="FFFFFF"), PatternFill("solid", fgColor=BLUE)
        c.alignment, c.border = Alignment(horizontal="center", vertical="center", wrap_text=True), BD
    s.row_dimensions[1].height = 34
    D = "'Chi tiết hóa đơn'!"
    vend = sorted({r["vendor"] for r in rows})
    A = f"{D}${L('Nhà cung cấp nước ngoài')}$2:${L('Nhà cung cấp nước ngoài')}${last}"
    for i, v in enumerate(vend, 2):
        s.cell(i, 1, v)
        s.cell(i, 2, f"=COUNTIF({A},A{i})")
        for c, nm in ((3, "Giá trị tính thuế (VND)"), (4, "GTGT nhà thầu phải nộp"), (5, "TNDN nhà thầu phải nộp")):
            s.cell(i, c, f"=SUMIFS({D}${L(nm)}$2:${L(nm)}${last},{A},A{i})")
        for c in range(1, 6):
            x = s.cell(i, c)
            x.font, x.border = Font(name="Arial", size=10), BD
            if c >= 3:
                x.number_format = "#,##0"
    tr = len(vend) + 2
    s.cell(tr, 1, "Tổng cộng").font = Font(name="Arial", bold=True)
    for c in range(2, 6):
        x = s.cell(tr, c, f"=SUM({CL(c)}2:{CL(c)}{tr - 1})")
        x.font, x.number_format, x.border = Font(name="Arial", bold=True), "#,##0", BD
    for i, w in enumerate([44, 12, 22, 22, 22], 1):
        s.column_dimensions[CL(i)].width = w

    # Tham số thuế
    p = wb.create_sheet("Tham số thuế")
    p["A1"] = "THAM SỐ THUẾ NHÀ THẦU (FCT) — CHỈ LÀ GIÁ TRỊ MẶC ĐỊNH THAM KHẢO"
    p["A1"].font = Font(name="Arial", bold=True, size=13, color=NAVY)
    p["A2"] = ("Kế toán cần xác nhận lại tỷ lệ theo quy định hiện hành (Thông tư 103/2014/TT-BTC và văn bản sửa đổi, hướng dẫn mới) "
               "và theo từng hợp đồng. Sửa tỷ lệ ở các ô vàng — toàn bộ sheet Chi tiết tự tính lại.")
    p["A2"].font, p["A2"].alignment = Font(name="Arial", italic=True, size=9, color="9C0006"), Alignment(wrap_text=True, vertical="top")
    p.merge_cells("A2:C2")
    p.row_dimensions[2].height = 44
    for i, h in enumerate(["Loại dịch vụ", "Thuế GTGT nhà thầu", "Thuế TNDN nhà thầu"], 1):
        c = p.cell(4, i, h)
        c.font, c.fill = Font(name="Arial", bold=True, color="FFFFFF"), PatternFill("solid", fgColor=BLUE)
        c.border, c.alignment = BD, Alignment(horizontal="center")
    for i, cat in enumerate(CATEGORY_LIST, 5):
        p.cell(i, 1, cat)
        for c in (2, 3):
            x = p.cell(i, c, SERVICE_RATE)
            x.number_format, x.fill = "0.0%", PatternFill("solid", fgColor="FFFFE0")
        for c in range(1, 4):
            p.cell(i, c).border = BD
            p.cell(i, c).font = Font(name="Arial", size=10)
    p["A14"] = ("Không tính thuế nhà thầu khi: (1) hóa đơn đã có thuế do nhà cung cấp thu; (2) nhà cung cấp đã tự đăng ký, kê khai, nộp thuế qua "
                "cổng thông tin của cơ quan thuế (chọn \"Có\" ở cột tương ứng); (3) chứng từ chưa thanh toán / không thành công; "
                "(4) chưa có tỷ giá. Tỷ giá lấy từ file của tab \"Tỷ giá ngân hàng\" (tỷ giá mua chuyển khoản, ngày gần nhất không sau ngày hóa đơn).")
    p["A14"].alignment = Alignment(wrap_text=True, vertical="top")
    p["A14"].font = Font(name="Arial", size=9)
    p.merge_cells("A14:C14")
    p.row_dimensions[14].height = 90
    p.column_dimensions["A"].width, p.column_dimensions["B"].width, p.column_dimensions["C"].width = 34, 20, 20

    # Cần rà soát
    w = wb.create_sheet("Cần rà soát")
    for i, h in enumerate(["STT", "Tên file", "Độ tin cậy", "Nội dung cần kiểm tra"], 1):
        c = w.cell(1, i, h)
        c.font, c.fill = Font(name="Arial", bold=True, color="FFFFFF"), PatternFill("solid", fgColor=BLUE)
        c.border = BD
    todo = [r for r in rows if r["conf"] != "Cao" or r["notes"]] or [dict(file="—", conf="—", notes="Không có chứng từ cần rà soát")]
    for i, r in enumerate(todo, 2):
        for c, v in enumerate((i - 1, r["file"], r["conf"], r["notes"]), 1):
            x = w.cell(i, c, v)
            x.font, x.border, x.alignment = Font(name="Arial", size=10), BD, Alignment(wrap_text=True, vertical="top")
    for i, wd in enumerate([6, 44, 14, 100], 1):
        w.column_dimensions[CL(i)].width = wd
    wb.save(out)


# ── hàm chính ────────────────────────────────────────────────────────────────
def run_invoices(inputs, out, log=print, progress=None, cancel=None, fx_file="", fx_bank=""):
    tmp = tempfile.mkdtemp(prefix="inv_any_")
    try:
        pdfs = walk_collect(inputs, tmp, log, (".pdf",))
        log(f"Tìm thấy {len(pdfs)} file PDF hóa đơn.")
        if not pdfs:
            raise RuntimeError("Không tìm thấy file PDF nào.")
        fx = None
        if fx_file:
            fx = load_fx(fx_file)
            log(f"Đã nạp tỷ giá từ {os.path.basename(fx_file)} ({len({b for b, _ in fx})} ngân hàng).")
        rows, seen, dup, bad = [], set(), 0, 0
        for i, fp in enumerate(pdfs, 1):
            if cancel and cancel():
                raise Cancelled()
            try:
                r = parse_generic(fp, log)
                key = (r["vendor"].lower(), r["inv"]) if r["inv"] else fp
                if key in seen:
                    dup += 1
                else:
                    seen.add(key)
                    r["fx"], r["fxsrc"] = fx_for(fx, fx_bank, r["cur"], r["date"])
                    if r["cur"] and r["cur"] != "VND" and r["fx"] is None:
                        r["notes"] = (r["notes"] + " · " if r["notes"] else "") + "Chưa có tỷ giá — nhập vào cột Tỷ giá (VND)"
                    rows.append(r)
                    log(f"  ✓ {r['file']}: {r['vendor']} · {r['inv'] or '?'} · {r['cur']} {r['total'] if r['total'] is not None else '?'} [{r['conf']}]")
            except Cancelled:
                raise
            except Exception as e:                              # noqa: BLE001
                if e.__class__.__name__ == "OcrUnavailable":
                    raise RuntimeError(str(e))
                bad += 1
                log(f"  ! Bỏ qua {os.path.basename(fp)}: {e}")
            if progress:
                progress(i, len(pdfs))
        if not rows:
            raise RuntimeError("Không đọc được hóa đơn nào.")
        rows.sort(key=lambda r: (r["date"] or date.max, r["vendor"]))
        build_excel(rows, out)
        low = sum(1 for r in rows if r["conf"] != "Cao")
        log(f"✓ Hoàn tất: {len(rows)} chứng từ của {len({r['vendor'] for r in rows})} nhà cung cấp.")
        if dup:
            log(f"  Đã loại {dup} chứng từ trùng.")
        if bad:
            log(f"  ⚠ {bad} file không đọc được.")
        if low:
            log(f"  ⚠ {low} chứng từ cần rà soát — xem sheet 'Cần rà soát'.")
        log(f"  → Đã lưu: {out}")
        return len(rows)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
