# -*- coding: utf-8 -*-
"""Trích xuất tỷ giá ngoại tệ của BẤT KỲ ngân hàng nào (PDF chữ / PDF scan / ảnh scan / Excel / CSV / TXT).

- Tự nhận diện ngân hàng (tên file, thư mục, nội dung) và ngày (tên file, thư mục, nội dung).
- Đọc từng dòng "MÃ TIỀN + các cột số": 3 số = Mua TM / Mua CK / Bán; 2 số = Mua CK / Bán; 4 số trở lên lấy 3 số đầu.
- Kiểm tra logic (Bán ≥ Mua CK ≥ Mua TM); dòng bất thường được đánh dấu để rà soát, không tự sửa.
- Xuất Excel: tổng hợp theo ngày từng ngân hàng · bảng chi tiết · tra cứu tỷ giá theo ngày · kiểm tra.
"""
import os
import re
import shutil
import tempfile
from datetime import date, datetime

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter as CL
from openpyxl.worksheet.datavalidation import DataValidation

from common import Cancelled, walk_collect

EXTS = (".pdf", ".xlsx", ".xlsm", ".csv", ".txt")

CURRENCIES = ["USD", "EUR", "JPY", "GBP", "AUD", "CAD", "CHF", "CNY", "DKK", "HKD", "KRW", "LAK", "NOK", "NZD",
              "SEK", "SGD", "THB", "SAR", "KWD", "MYR", "INR", "RUB", "TWD", "AED", "PHP", "IDR", "ZAR", "CZK"]
_CUR_RE = re.compile(r"(?<![A-Za-z])(" + "|".join(CURRENCIES) + r")(?![A-Za-z])")

BANKS = [  # (tên hiển thị, các từ khóa không dấu, viết thường)
    ("VietinBank", ("vietinbank", "vietin bank", "viettinbank", "viettin bank", "vietin", "viettin", "ctg")),
    ("Vietcombank", ("vietcombank", "vcb")),
    ("BIDV", ("bidv",)),
    ("Agribank", ("agribank",)),
    ("Techcombank", ("techcombank", "tcb")),
    ("MB Bank", ("mbbank", "mb bank", "ngan hang quan doi")),
    ("ACB", ("acb", "a chau")),
    ("Sacombank", ("sacombank", "stb")),
    ("VPBank", ("vpbank",)),
    ("TPBank", ("tpbank",)),
    ("HDBank", ("hdbank",)),
    ("OCB", ("ocb", "phuong dong")),
    ("MSB", ("msb", "hang hai")),
    ("Eximbank", ("eximbank",)),
    ("SeABank", ("seabank",)),
    ("SHB", ("shb",)),
    ("VIB", ("vib",)),
    ("HSBC", ("hsbc",)),
    ("Shinhan Bank", ("shinhan",)),
    ("Standard Chartered", ("standard chartered",)),
    ("Citibank", ("citibank",)),
    ("NHNN (tỷ giá trung tâm)", ("ngan hang nha nuoc", "ty gia trung tam", "sbv")),
]
UNKNOWN_BANK = "Ngân hàng khác"


def _strip_accents(s):
    import unicodedata
    s = unicodedata.normalize("NFD", s.replace("đ", "d").replace("Đ", "D"))
    return "".join(c for c in s if unicodedata.category(c) != "Mn").lower()


def detect_bank(path, text):
    """Ngân hàng nào xuất hiện trước thì lấy. Dòng ghi chú "Tỷ giá trung tâm do NHNN công bố" in kèm ở nhiều bảng tỷ giá
    ngân hàng, nên NHNN chỉ được chọn khi không nhận ra ngân hàng nào khác."""
    nhnn = BANKS[-1]
    for banks in (BANKS[:-1], [nhnn]):
        for src in (_strip_accents(path.replace("\\", "/")), _strip_accents(text[:1500])):
            for name, keys in banks:
                for k in keys:
                    if re.search(r"(?<![a-z0-9])" + re.escape(k) + r"(?![a-z0-9])", src):
                        return name
    return UNKNOWN_BANK


# ── ngày ────────────────────────────────────────────────────────────────────
def _mk(y, m, d):
    try:
        y, m, d = int(y), int(m), int(d)
        if 2000 <= y <= 2100:
            return date(y, m, d)
    except ValueError:
        pass
    return None


def date_from_path(path):
    """Tìm ngày trong tên file rồi tới tên các thư mục cha."""
    parts = path.replace("\\", "/").split("/")
    for part in reversed(parts[-4:]):
        name = os.path.splitext(part)[0]
        for pat, order in ((r"(?<!\d)(\d{4})[_\-./ ](\d{1,2})[_\-./ ](\d{1,2})(?!\d)", "ymd"),
                           (r"(?<!\d)(\d{1,2})[_\-./ ](\d{1,2})[_\-./ ](\d{4})(?!\d)", "dmy"),
                           (r"(?<!\d)(20\d{2})(\d{2})(\d{2})(?!\d)", "ymd"),
                           (r"(?<!\d)(\d{2})(\d{2})(20\d{2})(?!\d)", "dmy")):
            for m in re.finditer(pat, name):
                a, b, c = m.groups()
                d = _mk(a, b, c) if order == "ymd" else _mk(c, b, a)
                if d:
                    return d
    return None


def date_from_text(text):
    for m in re.finditer(r"(?:ng[àa]y|date|as of|cập nhật)[^\d]{0,15}(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})", text[:3000], re.I):
        d = _mk(m.group(3), m.group(2), m.group(1))
        if d:
            return d
    m = re.search(r"(?<!\d)(\d{1,2})[/\-.](\d{1,2})[/\-.](20\d{2})(?!\d)", text[:3000])
    return _mk(m.group(3), m.group(2), m.group(1)) if m else None


# ── số ──────────────────────────────────────────────────────────────────────
def _to_float(s):
    s = s.strip().replace(" ", "")
    if "," in s and "." in s:
        if s.rfind(",") > s.rfind("."):
            return float(s.replace(".", "").replace(",", "."))
        return float(s.replace(",", ""))
    if "," in s:
        p = s.split(",")
        if len(p) == 2 and len(p[1]) <= 2:
            return float(s.replace(",", "."))
        return float(s.replace(",", ""))
    if "." in s:
        p = s.split(".")
        if len(p) > 2 or (len(p) == 2 and len(p[1]) == 3 and len(p[0]) <= 3 and float(p[0] or 0) >= 1):
            return float(s.replace(".", ""))
    return float(s)


_DATE_TOK = re.compile(r"\d{1,2}[/\-]\d{1,2}[/\-]\d{2,4}|\d{1,2}:\d{2}(?::\d{2})?")


# Dòng ghi chú in kèm bảng tỷ giá, KHÔNG phải một dòng của bảng. Ví dụ:
#   "Tỷ giá trung tâm do NHNN công bố: 1 USD = 25.283 VND (Central exchange rate by SBV: 1 USD = 25.283 VND)"
#   "USD: Tỷ giá sàn 24.019/ Tỷ giá trần 26.547 (USD: Floor rate 24.019/ Ceiling rate 26.547)"
# Nếu để lọt, USD sẽ bị lấy nhầm thành (sàn, trần) và che mất dòng USD thật của bảng.
_NOTE_RE = re.compile(r"ty gia (?:trung tam|san|tran|tham chieu)|(?:floor|ceil\w*|central|reference)\s+(?:exchange\s+)?rate|\bsbv\b|\bcong bo\b|\b1\s*[a-z]{3}\s*=")


def is_note_line(ln):
    return bool(_NOTE_RE.search(_strip_accents(ln)))


def parse_rates(text):
    """Trả về ({mã: (mua_tm, mua_ck, bán)}, [cảnh báo])."""
    out, warns = {}, []
    for ln in text.splitlines():
        if is_note_line(ln):
            continue
        m = _CUR_RE.search(ln)
        if not m or m.group(1) in out:
            continue
        rest = ln[m.end():]
        rest = re.sub(r"\([^)]*\)", " ", rest)                  # (50,100) = mệnh giá
        rest = _DATE_TOK.sub(" ", rest)
        nums = []
        for tok in re.findall(r"\d[\d.,]*\d|\d", rest):
            try:
                v = _to_float(tok)
            except ValueError:
                continue
            if v > 0:
                nums.append(v)
        if len(nums) < 2:
            continue
        cur = m.group(1)
        if len(nums) == 2:
            tm, ck, sell = None, nums[0], nums[1]
        else:
            tm, ck, sell = nums[0], nums[1], nums[2]
        bad = (sell < ck) or (tm is not None and tm > ck * 1.01)
        if bad:
            warns.append(f"{cur}: thứ tự Mua/Bán bất thường ({tm}, {ck}, {sell}) — nên đối chiếu file gốc")
        out[cur] = (tm, ck, sell)
    return out, warns


# ── đọc nguồn ───────────────────────────────────────────────────────────────
def read_text(fp, log):
    ext = os.path.splitext(fp)[1].lower()
    if ext == ".pdf":
        import pdfplumber
        try:
            with pdfplumber.open(fp) as pdf:
                text = "\n".join(p.extract_text() or "" for p in pdf.pages)
        except Exception:                                       # noqa: BLE001
            text = ""
        if parse_rates(text)[0]:
            return text, "PDF chữ"
        import engine                                           # PDF scan → OCR
        try:
            dpi = max(100, min(300, int(os.environ.get("TOOLS_FX_DPI", "150"))))
        except ValueError:
            dpi = 150
        return engine._ocr_pdf(fp, log, dpi=dpi, fast=True), "OCR"       # 150 DPI, bỏ dò chữ xoay: nhẹ hơn ~40% mà vẫn đọc đúng bảng
    if ext in (".xlsx", ".xlsm"):
        import openpyxl
        wb = openpyxl.load_workbook(fp, read_only=True, data_only=True)
        lines = []
        for ws in wb.worksheets:
            for row in ws.iter_rows(values_only=True):
                cells = ["" if v is None else (v.strftime("%d/%m/%Y") if isinstance(v, (datetime, date)) else str(v))
                         for v in row]
                lines.append("  ".join(cells))
        return "\n".join(lines), "Excel"
    for enc in ("utf-8-sig", "cp1258", "cp1252"):
        try:
            with open(fp, encoding=enc) as f:
                t = f.read()
            if ext == ".csv":
                import csv
                import io
                try:
                    dl = csv.Sniffer().sniff(t[:2000], delimiters=",;\t|").delimiter
                except csv.Error:
                    dl = ","
                t = "\n".join("  ".join(r) for r in csv.reader(io.StringIO(t), delimiter=dl))
            else:
                t = t.replace("\t", "  ")
            return t, "Văn bản"
        except UnicodeDecodeError:
            continue
    raise ValueError("không đọc được mã hóa ký tự")


# ── xuất Excel ──────────────────────────────────────────────────────────────
NAVY, BLUE, LIGHT, ALT, WK = "0D3B6E", "2E75B6", "EBF3FB", "DDEEFF", "FFF0E8"
_thin = Side(style="thin", color="B0C4DE")
BD = Border(left=_thin, right=_thin, top=_thin, bottom=_thin)
DAY_VN = ["Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy", "Chủ Nhật"]


def _hdr(c, fill=BLUE, size=10):
    c.font = Font(name="Arial", bold=True, color="FFFFFF", size=size)
    c.fill = PatternFill("solid", fgColor=fill)
    c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
    c.border = BD


def _cur_order(codes):
    return [c for c in CURRENCIES if c in codes] + sorted(c for c in codes if c not in CURRENCIES)


def build_excel(data, issues, out):
    """data = {(bank, date): {cur: (tm, ck, sell)}}; issues = [(file, vấn đề)]."""
    wb = Workbook()
    ws0 = wb.active
    ws0.title = "Tra cứu tỷ giá"
    banks = sorted({b for b, _ in data})

    # ---- Chi tiết (dạng dài) — làm trước để Tra cứu tham chiếu
    wd = wb.create_sheet("Chi tiết")
    heads = ["Ngân hàng", "Ngày", "Thứ", "Ngoại tệ", "Mua tiền mặt", "Mua chuyển khoản", "Bán", "Ghi chú"]
    for i, h in enumerate(heads, 1):
        _hdr(wd.cell(1, i, h))
    wd.row_dimensions[1].height = 30
    r = 2
    for (bank, d) in sorted(data, key=lambda k: (k[0], k[1])):
        for cur in _cur_order(data[(bank, d)]):
            tm, ck, sell = data[(bank, d)][cur]
            note = "Bất thường: Bán < Mua" if sell < ck or (tm is not None and tm > ck * 1.01) else ""
            vals = [bank, d, DAY_VN[d.weekday()], cur, tm, ck, sell, note]
            for c, v in enumerate(vals, 1):
                x = wd.cell(r, c, v)
                x.font, x.border = Font(name="Arial", size=10), BD
                x.alignment = Alignment(horizontal="right" if c in (5, 6, 7) else "center")
            wd.cell(r, 2).number_format = "dd/mm/yyyy"
            for c in (5, 6, 7):
                wd.cell(r, c).number_format = "#,##0.00"
            if note:
                for c in range(1, 9):
                    wd.cell(r, c).fill = PatternFill("solid", fgColor="FFE699")
            r += 1
    last = max(r - 1, 2)
    for i, w in enumerate([22, 12, 11, 10, 16, 18, 14, 26], 1):
        wd.column_dimensions[CL(i)].width = w
    wd.freeze_panes = "A2"
    wd.auto_filter.ref = f"A1:H{last}"

    # ---- Tổng hợp theo ngày — mỗi ngân hàng một sheet
    for bank in banks:
        days = sorted(d for b, d in data if b == bank)
        codes = set()
        for d in days:
            codes |= set(data[(bank, d)])
        curs = _cur_order(codes)
        nm = ("TH " + bank)[:31].replace("/", "-").replace("(", "").replace(")", "")
        ws = wb.create_sheet(nm)
        nc = 3 + 3 * len(curs)
        ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=max(nc, 4))
        t = ws.cell(1, 1, f"BẢNG TỶ GIÁ NGOẠI TỆ — {bank.upper()}")
        t.font, t.fill = Font(name="Arial", bold=True, size=15, color="FFFFFF"), PatternFill("solid", fgColor=NAVY)
        t.alignment = Alignment(horizontal="center", vertical="center")
        ws.row_dimensions[1].height = 34
        ws.merge_cells(start_row=2, start_column=1, end_row=2, end_column=max(nc, 4))
        s = ws.cell(2, 1, f"Từ {days[0]:%d/%m/%Y} đến {days[-1]:%d/%m/%Y}  |  {len(days)} ngày  |  {len(curs)} ngoại tệ")
        s.font, s.fill = Font(name="Arial", italic=True, size=11, color="FFFFFF"), PatternFill("solid", fgColor="1B4F8A")
        s.alignment = Alignment(horizontal="center", vertical="center")
        for col, lbl in ((1, "STT"), (2, "Ngày"), (3, "Thứ")):
            ws.merge_cells(start_row=3, start_column=col, end_row=4, end_column=col)
            for rr in (3, 4):
                _hdr(ws.cell(rr, col), NAVY)
            ws.cell(3, col).value = lbl
        col_of = {}
        c0 = 4
        for cur in curs:
            col_of[cur] = c0
            ws.merge_cells(start_row=3, start_column=c0, end_row=3, end_column=c0 + 2)
            _hdr(ws.cell(3, c0, cur))
            for k, lbl in enumerate(("Mua TM", "Mua CK", "Bán")):
                _hdr(ws.cell(4, c0 + k, lbl), "1E6B3C" if k < 2 else "7B1D00", 9)
            c0 += 3
        for i, d in enumerate(days, 1):
            row = 4 + i
            fill = PatternFill("solid", fgColor=WK) if d.weekday() >= 5 else (PatternFill("solid", fgColor=ALT) if i % 2 == 0 else None)
            for c, v in ((1, i), (2, d), (3, DAY_VN[d.weekday()])):
                x = ws.cell(row, c, v)
                x.font, x.border, x.alignment = Font(name="Arial", size=10), BD, Alignment(horizontal="center")
                if fill:
                    x.fill = fill
            ws.cell(row, 2).number_format = "dd/mm/yyyy"
            day = data[(bank, d)]
            for cur in curs:
                for k in range(3):
                    v = day[cur][k] if cur in day else None
                    x = ws.cell(row, col_of[cur] + k, v)
                    x.font, x.border, x.alignment = Font(name="Arial", size=10), BD, Alignment(horizontal="right")
                    x.number_format = "#,##0.00" if (v is not None and v < 1000) else "#,##0"
                    if fill:
                        x.fill = fill
        ws.column_dimensions["A"].width, ws.column_dimensions["B"].width, ws.column_dimensions["C"].width = 6, 12, 11
        for c in range(4, nc + 1):
            ws.column_dimensions[CL(c)].width = 11
        ws.freeze_panes = "D5"

    # ---- Kiểm tra
    wk = wb.create_sheet("Kiểm tra")
    for i, h in enumerate(["STT", "File", "Vấn đề"], 1):
        _hdr(wk.cell(1, i, h))
    for i, (f, msg) in enumerate(issues or [("—", "Không có vấn đề")], 1):
        for c, v in enumerate((i, f, msg), 1):
            x = wk.cell(i + 1, c, v)
            x.font, x.border = Font(name="Arial", size=10), BD
            x.alignment = Alignment(wrap_text=True, vertical="top")
    wk.column_dimensions["A"].width, wk.column_dimensions["B"].width, wk.column_dimensions["C"].width = 6, 48, 80

    # ---- Tra cứu (công thức, dùng ngày gần nhất không sau ngày cần tra)
    ws0.merge_cells("A1:D1")
    t = ws0["A1"]
    t.value = "TRA CỨU TỶ GIÁ THEO NGÀY"
    t.font, t.fill = Font(name="Arial", bold=True, size=15, color="FFFFFF"), PatternFill("solid", fgColor=NAVY)
    t.alignment = Alignment(horizontal="center", vertical="center")
    ws0.row_dimensions[1].height = 32
    labels = ["Ngân hàng", "Ngày cần tra", "Ngoại tệ", "Loại tỷ giá"]
    firstb = banks[0]
    lastd = max(d for _, d in data)
    defaults = [firstb, lastd, "USD", "Bán"]
    for i, (lb, dv) in enumerate(zip(labels, defaults), start=3):
        a = ws0.cell(i, 1, lb)
        a.font, a.fill, a.border = Font(name="Arial", bold=True), PatternFill("solid", fgColor=LIGHT), BD
        b = ws0.cell(i, 2, dv)
        b.font, b.border = Font(name="Arial", size=11, color="0000FF"), BD
        b.fill = PatternFill("solid", fgColor="FFFFE0")
    ws0["B4"].number_format = "dd/mm/yyyy"
    bank_list = ",".join(banks)
    if len(bank_list) < 250:
        dv1 = DataValidation(type="list", formula1=f'"{bank_list}"', allow_blank=False)
        ws0.add_data_validation(dv1)
        dv1.add("B3")
    dv2 = DataValidation(type="list", formula1='"Mua tiền mặt,Mua chuyển khoản,Bán"', allow_blank=False)
    ws0.add_data_validation(dv2)
    dv2.add("B6")
    D = "'Chi tiết'!"
    rng = lambda col: f"{D}${col}$2:${col}${last}"                                  # noqa: E731
    crit = f'{rng("A")},$B$3,{rng("D")},$B$5'
    ws0["A8"], ws0["B8"] = "Ngày tỷ giá áp dụng", f'=IFERROR(_xlfn.MAXIFS({rng("B")},{crit},{rng("B")},"<="&$B$4),"Không có dữ liệu")'
    ws0["A9"], ws0["B9"] = "Tỷ giá", (f'=IF(ISNUMBER(B8),SUMIFS(IF($B$6="Bán",{rng("G")},IF($B$6="Mua chuyển khoản",{rng("F")},{rng("E")})),'
                                      f'{crit},{rng("B")},B8),"—")')
    # SUMIFS không nhận mảng IF → dùng CHOOSE theo cột
    ws0["B9"] = (f'=IF(ISNUMBER(B8),SUMIFS(INDEX({D}$A$2:$H${last},0,IF($B$6="Bán",7,IF($B$6="Mua chuyển khoản",6,5))),'
                 f'{crit},{rng("B")},B8),"—")')
    for a in ("A8", "A9"):
        ws0[a].font, ws0[a].fill, ws0[a].border = Font(name="Arial", bold=True), PatternFill("solid", fgColor=LIGHT), BD
    ws0["B8"].number_format = "dd/mm/yyyy"
    ws0["B9"].number_format = "#,##0.00"
    ws0["B9"].font = Font(name="Arial", bold=True, size=13, color="1E6B3C")
    ws0["B8"].border = ws0["B9"].border = BD
    ws0["A11"] = ("Ô vàng nhập được. Nếu ngày cần tra là cuối tuần/ngày lễ không có bảng tỷ giá, hệ thống lấy ngày gần nhất trước đó. "
                  "Cần Excel 2019 trở lên (hàm MAXIFS).")
    ws0["A11"].font = Font(name="Arial", italic=True, size=9, color="666666")
    ws0.column_dimensions["A"].width, ws0.column_dimensions["B"].width = 24, 24
    wb.move_sheet("Tra cứu tỷ giá", offset=0)
    wb.save(out)


# ── đọc nguồn song song (OCR rất nặng CPU) ─────────────────────────────────
def _pool_init(threads):
    """Chạy ở mỗi tiến trình con: hạ độ ưu tiên (máy vẫn dùng được bình thường) và mỗi tiến trình chỉ dùng 1 luồng tính toán."""
    os.environ["TOOLS_OCR_THREADS"] = str(threads)
    for k in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"):
        os.environ[k] = str(threads)
    try:
        os.nice(10)
    except (AttributeError, OSError):
        pass


def _read_job(fp):
    try:
        return read_text(fp, lambda *_: None)
    except Exception as e:                                      # noqa: BLE001
        return e


def _n_workers():
    try:
        n = int(os.environ.get("TOOLS_OCR_WORKERS", "0"))
    except ValueError:
        n = 0
    if n <= 0:
        n = max(1, min(2, (os.cpu_count() or 2) // 2))          # mặc định: tối đa 2 nhân, và không quá nửa số nhân của máy
    return n


# ── hàm chính ───────────────────────────────────────────────────────────────
def run_fx(inputs, out, log=print, progress=None, cancel=None):
    tmp = tempfile.mkdtemp(prefix="fx_any_")
    try:
        files = walk_collect(inputs, tmp, log, EXTS)
        log(f"Tìm thấy {len(files)} file tỷ giá.")
        if not files:
            raise RuntimeError("Không tìm thấy file PDF/Excel/CSV/TXT nào.")
        data, issues = {}, []
        # File đã biết chắc (ngân hàng, ngày) từ tên/thư mục mà trùng với file trước đó → không cần đọc (đỡ OCR vô ích).
        skip, seen = set(), set()
        for fp in files:
            d0, b0 = date_from_path(fp), detect_bank(fp, "")
            if d0 and b0 != UNKNOWN_BANK:
                if (b0, d0) in seen:
                    skip.add(fp)
                seen.add((b0, d0))
        todo = [fp for fp in files if fp not in skip]
        ex, futs = None, {}
        nw = min(_n_workers(), len(todo))
        if nw >= 1 and len(todo) > 1 and os.environ.get("TOOLS_OCR_INPROCESS") != "1":
            try:
                import concurrent.futures as cf
                import multiprocessing as mp
                ex = cf.ProcessPoolExecutor(max_workers=nw, mp_context=mp.get_context("spawn"), initializer=_pool_init, initargs=(1,))
                futs = {fp: ex.submit(_read_job, fp) for fp in todo}
                log(f"Đọc song song {nw} luồng nhẹ (ưu tiên thấp) để máy vẫn dùng được bình thường.")
            except Exception as e:                              # noqa: BLE001
                log(f"  (không chạy song song được: {e}; chuyển sang chạy tuần tự)")
                ex, futs = None, {}
        for i, fp in enumerate(files, 1):
            if cancel and cancel():
                if ex:
                    ex.shutdown(wait=False, cancel_futures=True)
                raise Cancelled()
            base = os.path.basename(fp)
            if fp in skip:
                issues.append((base, f"Trùng ngày {date_from_path(fp):%d/%m/%Y} của {detect_bank(fp, '')}: giữ file đầu tiên"))
                if progress:
                    progress(i, len(files))
                continue
            try:
                if fp in futs:
                    while True:                                 # chờ có kiểm tra hủy
                        try:
                            res = futs[fp].result(timeout=1)
                            break
                        except cf.TimeoutError:
                            if cancel and cancel():
                                ex.shutdown(wait=False, cancel_futures=True)
                                raise Cancelled()
                    if isinstance(res, Exception):
                        raise res
                    text, how = res
                else:
                    text, how = read_text(fp, log)
                d = date_from_path(fp) or date_from_text(text)
                if not d:
                    issues.append((base, "Không xác định được ngày (đặt ngày vào tên file, vd 2026-01-15)"))
                    log(f"  ⚠ {base}: không xác định được ngày")
                    continue
                rates, warns = parse_rates(text)
                if not rates:
                    issues.append((base, f"Không tìm thấy dòng tỷ giá nào ({how})"))
                    log(f"  ⚠ {base}: không đọc được tỷ giá ({how})")
                    continue
                bank = detect_bank(fp, text)
                key = (bank, d)
                if key in data:
                    issues.append((base, f"Trùng ngày {d:%d/%m/%Y} của {bank}: giữ file đầu tiên"))
                else:
                    data[key] = rates
                    if bank == UNKNOWN_BANK:
                        issues.append((base, "Không nhận diện được ngân hàng — đặt tên ngân hàng vào tên file/thư mục"))
                for w in warns:
                    issues.append((base, w))
                log(f"  ✓ {base}: {bank} · {d:%d/%m/%Y} · {len(rates)} ngoại tệ ({how})")
            except Cancelled:
                raise
            except Exception as e:                              # noqa: BLE001
                if e.__class__.__name__ == "OcrUnavailable":
                    raise RuntimeError(str(e))
                issues.append((base, f"Lỗi: {e}"))
                log(f"  ! {base}: {e}")
            if progress:
                progress(i, len(files))
        if not data:
            raise RuntimeError("Không trích xuất được dữ liệu tỷ giá nào.")
        if ex:
            ex.shutdown(wait=True)
        build_excel(data, issues, out)
        nb = len({b for b, _ in data})
        log(f"✓ Hoàn tất: {nb} ngân hàng, {len(data)} bảng tỷ giá theo ngày.")
        if issues:
            log(f"  ⚠ {len(issues)} điểm cần xem — sheet 'Kiểm tra' trong file Excel.")
        log(f"  → Đã lưu: {out}")
        return len(data)
    finally:
        try:
            if ex:
                ex.shutdown(wait=False, cancel_futures=True)
        except Exception:                                       # noqa: BLE001
            pass
        shutil.rmtree(tmp, ignore_errors=True)
