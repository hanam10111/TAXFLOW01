# -*- coding: utf-8 -*-
"""
Trích xuất tờ khai hải quan xuất/nhập khẩu (HQ7X / HQ7N) -> Excel theo dõi hồ sơ.

Đầu ra gồm 3 sheet:
  • THEO DÕI HỒ SƠ : bảng chi tiết 29 cột, ngày/số là dữ liệu thật (lọc, sắp xếp, tính toán được)
  • TỔNG HỢP        : cộng theo loại hình / tháng / khách hàng (công thức sống, tự cập nhật)
  • KIỂM TRA        : file lỗi, tờ khai trùng, cảnh báo thiếu dữ liệu
"""
import os
import re
import shutil
import tempfile
from datetime import date, datetime

import openpyxl
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from common import Cancelled, walk_collect

MAIN_SHEET = "THEO DÕI HỒ SƠ"
COMPANY = "CÔNG TY TNHH SẢN XUẤT MINH PHÁT"

# ─── Kiểu dáng ──────────────────────────────────────────────────────────────
_THIN = Side(style="thin", color="9FB6CD")
_BD = Border(left=_THIN, right=_THIN, top=_THIN, bottom=_THIN)
_CTR = Alignment(horizontal="center", vertical="center", wrap_text=True)
_LEFT = Alignment(horizontal="left", vertical="center", wrap_text=True)
_RT = Alignment(horizontal="right", vertical="center")


def _fill(hex_):
    return PatternFill("solid", fgColor=hex_)


FILL_TITLE, FILL_GRP1, FILL_GRP2 = _fill("1F4E78"), _fill("2E75B6"), _fill("2E75B6")
FILL_GRP3, FILL_GRP4, FILL_GRP5 = _fill("375623"), _fill("833C00"), _fill("4472C4")
FILL_GRP6, FILL_GRP7 = _fill("4472C4"), _fill("4472C4")
FILL_ROW_ODD, FILL_TOT = _fill("EBF3FB"), _fill("D6E4BC")
FILL_WARN, FILL_ERR = _fill("FFF2CC"), _fill("F8CBAD")

FONT_H = Font(name="Arial", bold=True, size=10, color="FFFFFF")
FONT_D = Font(name="Arial", size=10)
FONT_B = Font(name="Arial", bold=True, size=10)

FMT_DATE, FMT_USD, FMT_VND = "dd/mm/yyyy", "#,##0.00", "#,##0"


# ═══════════════════════════════════════════════════════════════════════════
# Phân tích dữ liệu
# ═══════════════════════════════════════════════════════════════════════════
def _vn_num(v):
    """Số kiểu Việt Nam hoặc số thật của Excel -> float.
       14.686,2 -> 14686.2 | 1.234.567 -> 1234567 | 26.089 -> 26089 | 14686.2 (số thật) -> 14686.2"""
    if v is None or isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return float(v)
    s = re.sub(r"[^\d.,\-]", "", str(v))
    if not s or s in "-.,":
        return None
    neg = s.startswith("-")
    s = s.lstrip("-")
    if "," in s and "." in s:
        # ký tự xuất hiện sau cùng là dấu thập phân
        if s.rfind(",") > s.rfind("."):
            s = s.replace(".", "").replace(",", ".")
        else:
            s = s.replace(",", "")
    elif "," in s:
        head, _, tail = s.rpartition(",")
        s = s.replace(",", "") if (s.count(",") > 1 or len(tail) == 3 and 1 <= len(head) <= 3 and head != "0") \
            else head + "." + tail
    elif "." in s:
        head, _, tail = s.rpartition(".")
        if s.count(".") > 1 or (len(tail) == 3 and 1 <= len(head) <= 3 and head != "0"):
            s = s.replace(".", "")
    try:
        x = float(s)
    except ValueError:
        return None
    return -x if neg else x


def _parse_tygia(v):
    """' - 26.089' -> 26089.0 ; 26089 -> 26089.0. Tỷ giá hợp lệ phải > 100."""
    if v is None:
        return None
    if isinstance(v, (int, float)):
        return float(v) if v > 100 else None
    m = re.search(r"\d[\d.,]*", str(v))
    if not m:
        return None
    x = _vn_num(m.group(0))
    if x is not None and x < 1000 and re.fullmatch(r"\d{1,3}[.,]\d{3}", m.group(0)):
        x *= 1000
    return x if x and x > 100 else None


def _parse_date(v):
    if v is None:
        return None
    if isinstance(v, datetime):
        return v.date()
    if isinstance(v, date):
        return v
    m = re.search(r"(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})", str(v))
    if m:
        try:
            return date(int(m.group(3)), int(m.group(2)), int(m.group(1)))
        except ValueError:
            return None
    return None


def _txt(ws, r, c):
    v = ws.cell(r, c).value
    return "" if v is None else str(v).strip()


def _parse_so_tk(v):
    if v is None:
        return ""
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    s = re.sub(r"\D", "", str(v))
    return s if 9 <= len(s) <= 15 else ""


def _parse_loaihinh(s):
    """'E62  2' -> 'E62' ; 'B11' -> 'B11'"""
    m = re.match(r"\s*([A-Z]\d{2})", str(s or "").upper())
    return m.group(1) if m else ""


def _parse_hd_from_ghichu(ghichu):
    """'HĐ số: MP/HFT/VN-01H/2026 ngày 05/12/2025' -> ('MP/HFT/VN-01H/2026', date)"""
    if not ghichu:
        return "", None
    s = str(ghichu)
    m = re.search(r"H[ĐD]\s*(?:s[ốo])?\s*[:：]?\s*([A-Za-z0-9][^\s,;]*)", s, re.IGNORECASE)
    so = m.group(1).strip() if m else ""
    m2 = re.search(r"ng[àa]y\s+(\d{1,2}/\d{1,2}/\d{4})", s, re.IGNORECASE)
    return so, (_parse_date(m2.group(1)) if m2 else None)


def parse_hq7x(path):
    """Tờ khai xuất khẩu HQ7X."""
    wb = openpyxl.load_workbook(path, data_only=True)
    try:
        ws = wb.active
        so_tk = _parse_so_tk(ws.cell(4, 5).value)
        if not so_tk:
            raise ValueError("không tìm thấy số tờ khai (không đúng mẫu HQ7X)")
        usd = _vn_num(ws.cell(53, 21).value)
        tygia = _parse_tygia(ws.cell(55, 19).value)
        so_hd, ngay_hd = _parse_hd_from_ghichu(_txt(ws, 64, 6))
        return {
            "loai": "XK", "so_tk": so_tk, "loai_hinh": _parse_loaihinh(ws.cell(6, 12).value),
            "ngay_tk": _parse_date(ws.cell(8, 6).value),
            "nguoi_nk": _txt(ws, 30, 6), "nuoc_nk": _txt(ws, 35, 6), "so_van_don": _txt(ws, 39, 8),
            "so_inv": _txt(ws, 49, 18), "ngay_inv": _parse_date(ws.cell(51, 19).value),
            "pt_tt": _txt(ws, 52, 19), "tri_gia_usd": usd, "tygia": tygia,
            "tri_gia_vnd": round(usd * tygia) if usd and tygia else None,
            "so_hd": so_hd, "ngay_hd": ngay_hd,
        }
    finally:
        wb.close()


def parse_hq7n(path):
    """Tờ khai nhập khẩu HQ7N (tỷ giá được tính ngược từ trị giá tính thuế)."""
    wb = openpyxl.load_workbook(path, data_only=True)
    try:
        ws = wb.active
        so_tk = _parse_so_tk(ws.cell(4, 5).value)
        if not so_tk:
            raise ValueError("không tìm thấy số tờ khai (không đúng mẫu HQ7N)")
        usd = _vn_num(ws.cell(45, 16).value)
        vnd = _vn_num(ws.cell(46, 10).value)
        return {
            "loai": "NK", "so_tk": so_tk, "loai_hinh": _parse_loaihinh(ws.cell(6, 16).value),
            "ngay_tk": _parse_date(ws.cell(8, 7).value),
            "nguoi_nk": _txt(ws, 23, 8), "nuoc_nk": _txt(ws, 27, 8), "so_van_don": _txt(ws, 31, 4),
            "so_inv": _txt(ws, 41, 10), "ngay_inv": _parse_date(ws.cell(43, 10).value),
            "pt_tt": _txt(ws, 44, 10), "tri_gia_usd": usd,
            "tygia": round(vnd / usd) if usd and vnd else None,
            "tri_gia_vnd": vnd, "so_hd": "", "ngay_hd": None,
        }
    finally:
        wb.close()


def read_one_tk(path):
    """Tự nhận diện HQ7X/HQ7N (theo tên file, sai thì thử mẫu còn lại). Lỗi -> ném ValueError."""
    order = (parse_hq7n, parse_hq7x) if "HQ7N" in os.path.basename(path).upper() else (parse_hq7x, parse_hq7n)
    last = None
    for fn in order:
        try:
            return fn(path)
        except Exception as e:                      # thử mẫu còn lại
            last = e
    raise ValueError(str(last))


def _warnings(r):
    w = []
    if not r["loai_hinh"]:
        w.append("Thiếu loại hình")
    if not r["ngay_tk"]:
        w.append("Thiếu ngày tờ khai")
    if not r["tri_gia_usd"]:
        w.append("Thiếu trị giá USD")
    if not r["tygia"]:
        w.append("Thiếu tỷ giá")
    if not r["so_inv"]:
        w.append("Thiếu số invoice")
    if r["loai"] == "XK" and not r["so_hd"]:
        w.append("Không đọc được số hợp đồng từ ghi chú")
    return w


# ═══════════════════════════════════════════════════════════════════════════
# Xuất Excel
# ═══════════════════════════════════════════════════════════════════════════
GROUPS = [
    (1, 1, "STT", FILL_TITLE), (2, 2, "LOẠI HÌNH", FILL_TITLE),
    (3, 8, "HỢP ĐỒNG", FILL_GRP1), (9, 12, "INVOICE", FILL_GRP2),
    (13, 19, "TỜ KHAI HẢI QUAN", FILL_GRP3), (20, 23, "HÓA ĐƠN GTGT", FILL_GRP4),
    (24, 24, "PTVC", FILL_GRP5), (25, 28, "THANH TOÁN", FILL_GRP6), (29, 29, "SỐ VẬN ĐƠN", FILL_GRP7),
]
SUB_HEADERS = [
    "STT", "Loại hình",
    "Số HĐ", "Ngày HĐ", "Tên khách hàng", "T/C HĐ", "Trị giá (USD)", "Nước NK",
    "Số Invoice", "Ngày Invoice", "Trị giá USD", "Trị giá VND",
    "Số tờ khai", "Ngày TK", "Người NK", "Nước NK", "Trị giá USD", "Tỷ giá", "Trị giá VND",
    "Ngày HĐ", "Số HĐ", "Trị giá USD", "Trị giá VND",
    "PTVC",
    "Số CT", "Ngày", "Số tiền", "Phí NH",
    "Số vận đơn",
]
WIDTHS = [5, 10, 22, 12, 28, 10, 14, 12, 22, 12, 14, 16, 16, 12, 30, 12, 14, 10, 16,
          12, 20, 14, 16, 12, 16, 12, 16, 12, 22]


def _group_fill(c):
    for c1, c2, _l, f in GROUPS:
        if c1 <= c <= c2:
            return f
    return FILL_TITLE


def _title(ws, text, last_col, sub=None):
    ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=last_col)
    t = ws.cell(1, 1, text)
    t.font, t.fill, t.alignment = Font(name="Arial", bold=True, size=14, color="FFFFFF"), FILL_TITLE, _CTR
    ws.row_dimensions[1].height = 30
    if sub:
        ws.merge_cells(start_row=2, start_column=1, end_row=2, end_column=last_col)
        s = ws.cell(2, 1, sub)
        s.font, s.alignment = Font(name="Arial", italic=True, size=9, color="555555"), _CTR


def _build_main(wb, rows):
    ws = wb.active
    ws.title = MAIN_SHEET
    ws.sheet_properties.tabColor = "1F4E78"
    n = len(rows)
    ws.merge_cells("A1:AC2")
    t = ws["A1"]
    t.value = f"THEO DÕI HỒ SƠ XUẤT NHẬP KHẨU — {COMPANY}"
    t.font, t.fill, t.alignment = Font(name="Arial", bold=True, size=14, color="FFFFFF"), FILL_TITLE, _CTR
    ws.row_dimensions[1].height = 30

    for c1, c2, lbl, fill in GROUPS:
        ws.merge_cells(start_row=3, start_column=c1, end_row=4 if c1 == c2 else 3, end_column=c2)
        for c in range(c1, c2 + 1):                     # tô viền/màu cho cả vùng gộp
            for r in (3, 4):
                cell = ws.cell(r, c)
                cell.fill, cell.border = fill, _BD
        top = ws.cell(3, c1)
        top.value, top.font, top.alignment = lbl, FONT_H, _CTR
    for c, h in enumerate(SUB_HEADERS, 1):
        if c in (1, 2, 24, 29):                          # đã gộp dọc với dòng 3
            continue
        cell = ws.cell(4, c, h)
        cell.fill, cell.font, cell.alignment, cell.border = _group_fill(c), FONT_H, _CTR, _BD
    ws.row_dimensions[3].height, ws.row_dimensions[4].height = 22, 38

    for i, r in enumerate(rows, 1):
        rr = 4 + i
        vals = [
            i, r["loai_hinh"],
            r["so_hd"], r["ngay_hd"], "", "", None, r["nuoc_nk"],
            r["so_inv"], r["ngay_inv"], r["tri_gia_usd"], r["tri_gia_vnd"],
            r["so_tk"], r["ngay_tk"], r["nguoi_nk"], r["nuoc_nk"], r["tri_gia_usd"], r["tygia"], r["tri_gia_vnd"],
            None, "", None, None, "", "", None, None, None, r["so_van_don"],
        ]
        for c, v in enumerate(vals, 1):
            cell = ws.cell(rr, c, v)
            cell.font, cell.border, cell.alignment = FONT_D, _BD, _CTR
            if i % 2 == 0:
                cell.fill = FILL_ROW_ODD
        for c in (4, 10, 14, 20, 26):
            ws.cell(rr, c).number_format = FMT_DATE
        for c in (7, 11, 17, 22, 27):
            ws.cell(rr, c).number_format, ws.cell(rr, c).alignment = FMT_USD, _RT
        for c in (12, 18, 19, 23, 28):
            ws.cell(rr, c).number_format, ws.cell(rr, c).alignment = FMT_VND, _RT
        for c in (3, 5, 9, 13, 15, 29):
            ws.cell(rr, c).alignment = _LEFT
        ws.cell(rr, 13).number_format = "@"             # số tờ khai: giữ nguyên dạng chữ

    tr = 4 + n + 1
    ws.cell(tr, 2, "TỔNG CỘNG")
    for c in range(1, 30):
        cell = ws.cell(tr, c)
        cell.fill, cell.border, cell.font = FILL_TOT, _BD, FONT_B
    ws.cell(tr, 2).alignment = _CTR
    if n:
        for c in (11, 12, 17, 19):                       # SUBTOTAL: đúng cả khi đang lọc
            L = get_column_letter(c)
            cell = ws.cell(tr, c, f"=SUBTOTAL(109,{L}5:{L}{4 + n})")
            cell.number_format, cell.alignment = FMT_USD if c in (11, 17) else FMT_VND, _RT
        ws.auto_filter.ref = f"A4:AC{4 + n}"
    for i, w in enumerate(WIDTHS, 1):
        ws.column_dimensions[get_column_letter(i)].width = w
    ws.freeze_panes = "C5"
    ws.sheet_view.zoomScale = 90
    ws.page_setup.orientation, ws.page_setup.paperSize = "landscape", ws.PAPERSIZE_A3
    ws.page_setup.fitToWidth, ws.page_setup.fitToHeight = 1, 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.print_title_rows = "3:4"
    ws.oddFooter.center.text = "Trang &P / &N"
    return 4 + n


def _build_summary(wb, rows, last):
    ws = wb.create_sheet("TỔNG HỢP")
    ws.sheet_properties.tabColor = "375623"
    M = f"'{MAIN_SHEET}'!"
    rng = lambda col: f"{M}${col}$5:${col}${max(last, 5)}"      # noqa: E731
    _title(ws, f"TỔNG HỢP TỜ KHAI — {COMPANY}", 5,
           "Số liệu liên kết trực tiếp với sheet THEO DÕI HỒ SƠ — tự cập nhật khi bạn sửa dữ liệu")

    def head(r, labels):
        for c, h in enumerate(labels, 1):
            x = ws.cell(r, c, h)
            x.font, x.fill, x.alignment, x.border = FONT_H, FILL_GRP1, _CTR, _BD

    def line(r, vals, fmts):
        for c, (v, f) in enumerate(zip(vals, fmts), 1):
            x = ws.cell(r, c, v)
            x.font, x.border = FONT_D, _BD
            x.alignment = _LEFT if c == 1 else _RT
            if f:
                x.number_format = f

    r = 4
    ws.cell(r, 1, "1. Theo loại hình").font = FONT_B
    r += 1
    head(r, ["Loại hình", "Số tờ khai", "Trị giá USD", "Trị giá VND"])
    types = sorted({x["loai_hinh"] or "(trống)" for x in rows})
    first = r + 1
    for t in types:
        r += 1
        key = "" if t == "(trống)" else t
        crit = f'"{key}"' if key else '""'
        line(r, [t, f"=COUNTIFS({rng('B')},{crit})", f"=SUMIFS({rng('Q')},{rng('B')},{crit})",
                 f"=SUMIFS({rng('S')},{rng('B')},{crit})"], [None, "#,##0", FMT_USD, FMT_VND])
    r += 1
    line(r, ["Tổng", f"=SUM(B{first}:B{r - 1})", f"=SUM(C{first}:C{r - 1})", f"=SUM(D{first}:D{r - 1})"],
         [None, "#,##0", FMT_USD, FMT_VND])
    for c in range(1, 5):
        ws.cell(r, c).font, ws.cell(r, c).fill = FONT_B, FILL_TOT

    r += 2
    ws.cell(r, 1, "2. Theo tháng (ngày tờ khai)").font = FONT_B
    r += 1
    head(r, ["Tháng", "Số tờ khai", "Trị giá USD", "Trị giá VND"])
    months = sorted({date(x["ngay_tk"].year, x["ngay_tk"].month, 1) for x in rows if x["ngay_tk"]})
    first = r + 1
    for m in months:
        r += 1
        a = f"A{r}"
        cond = f'{rng("N")},">="&{a},{rng("N")},"<"&EDATE({a},1)'
        line(r, [m, f"=COUNTIFS({cond})", f"=SUMIFS({rng('Q')},{cond})", f"=SUMIFS({rng('S')},{cond})"],
             ["mm/yyyy", "#,##0", FMT_USD, FMT_VND])
        ws.cell(r, 1).alignment = _CTR
    if months:
        r += 1
        line(r, ["Tổng", f"=SUM(B{first}:B{r - 1})", f"=SUM(C{first}:C{r - 1})", f"=SUM(D{first}:D{r - 1})"],
             [None, "#,##0", FMT_USD, FMT_VND])
        for c in range(1, 5):
            ws.cell(r, c).font, ws.cell(r, c).fill = FONT_B, FILL_TOT

    r += 2
    ws.cell(r, 1, "3. Theo khách hàng / đối tác").font = FONT_B
    r += 1
    head(r, ["Khách hàng", "Số tờ khai", "Trị giá USD", "Trị giá VND"])
    custs = sorted({x["nguoi_nk"] for x in rows if x["nguoi_nk"]})
    for cu in custs:
        r += 1
        cr = f"{rng('O')},A{r}"
        line(r, [cu, f"=COUNTIFS({cr})", f"=SUMIFS({rng('Q')},{cr})", f"=SUMIFS({rng('S')},{cr})"],
             [None, "#,##0", FMT_USD, FMT_VND])
    for i, w in enumerate([44, 14, 20, 22], 1):
        ws.column_dimensions[get_column_letter(i)].width = w
    ws.sheet_view.showGridLines = False


def _build_check(wb, issues):
    ws = wb.create_sheet("KIỂM TRA")
    ws.sheet_properties.tabColor = "C00000" if any(i[0] == "LỖI" for i in issues) else "7F7F7F"
    _title(ws, "KẾT QUẢ KIỂM TRA DỮ LIỆU", 4,
           "Xem các mục dưới đây trước khi sử dụng số liệu cho báo cáo")
    for c, h in enumerate(["Mức độ", "Tờ khai / File", "Nội dung", "Gợi ý xử lý"], 1):
        x = ws.cell(4, c, h)
        x.font, x.fill, x.alignment, x.border = FONT_H, FILL_GRP1, _CTR, _BD
    if not issues:
        ws.cell(5, 1, "OK").font = Font(name="Arial", bold=True, color="00803C")
        ws.cell(5, 3, "Không phát hiện lỗi hay cảnh báo nào.").font = FONT_D
    for i, (lvl, who, msg, hint) in enumerate(issues, 5):
        for c, v in enumerate((lvl, who, msg, hint), 1):
            x = ws.cell(i, c, v)
            x.font, x.border, x.alignment = FONT_D, _BD, _LEFT if c > 1 else _CTR
            x.fill = FILL_ERR if lvl == "LỖI" else FILL_WARN if lvl == "CẢNH BÁO" else FILL_ROW_ODD
    for i, w in enumerate([12, 34, 60, 50], 1):
        ws.column_dimensions[get_column_letter(i)].width = w
    ws.freeze_panes = "A5"


def build_excel(rows, out_path, issues=None):
    wb = Workbook()
    last = _build_main(wb, rows)
    _build_summary(wb, rows, last)
    _build_check(wb, issues or [])
    wb.properties.creator = "DOUBLE N TOOL"
    wb.properties.title = "Theo dõi hồ sơ xuất nhập khẩu"
    wb.save(out_path)


# ═══════════════════════════════════════════════════════════════════════════
# Điều phối
# ═══════════════════════════════════════════════════════════════════════════
def run_to_khai(inputs, out_path, log=print, progress=None, cancel=None):
    """Trả về dict: {'ok', 'errors', 'duplicates', 'warnings', 'out'}."""
    cancelled = cancel or (lambda: False)
    tmp = tempfile.mkdtemp(prefix="tokhai_")
    try:
        files = walk_collect(inputs, tmp, log, (".xlsx", ".xlsm"))
        log(f"Tìm thấy {len(files)} file Excel.")
        if not files:
            raise RuntimeError("Không tìm thấy file Excel (.xlsx) nào trong nguồn đã chọn.")
        rows, issues, seen, dup = [], [], {}, 0
        for i, fp in enumerate(files, 1):
            if cancelled():
                raise Cancelled()
            name = os.path.basename(fp)
            try:
                r = read_one_tk(fp)
            except Exception as e:
                issues.append(("LỖI", name, f"Không đọc được: {e}", "Kiểm tra file có đúng mẫu tờ khai HQ7X/HQ7N (.xlsx)"))
                log(f"  ! Bỏ qua {name}: {e}")
            else:
                if r["so_tk"] in seen:
                    dup += 1
                    issues.append(("CẢNH BÁO", name, f"Trùng tờ khai {r['so_tk']} (đã có ở file {seen[r['so_tk']]})",
                                   "Đã tự động loại bản trùng"))
                    log(f"  ! Trùng tờ khai {r['so_tk']} — bỏ qua {name}")
                else:
                    seen[r["so_tk"]] = name
                    r["_file"] = name
                    rows.append(r)
                    for w in _warnings(r):
                        issues.append(("CẢNH BÁO", f"{r['so_tk']} ({name})", w, "Kiểm tra / bổ sung thủ công trong Excel"))
            if progress:
                progress(i, len(files))
        if not rows:
            raise RuntimeError("Không đọc được tờ khai hợp lệ nào. Xem chi tiết ở nhật ký.")
        rows.sort(key=lambda x: (x["ngay_tk"] or date.max, x["so_tk"]))
        build_excel(rows, out_path, issues)
        n_err = sum(1 for x in issues if x[0] == "LỖI")
        n_warn = sum(1 for x in issues if x[0] == "CẢNH BÁO") - dup
        usd = sum(x["tri_gia_usd"] or 0 for x in rows)
        log(f"✓ Hoàn tất: {len(rows)} tờ khai — tổng trị giá {usd:,.2f} USD")
        if dup:
            log(f"  ⚠ Đã loại {dup} tờ khai trùng.")
        if n_err:
            log(f"  ⚠ {n_err} file lỗi — chi tiết ở sheet KIỂM TRA.")
        if n_warn > 0:
            log(f"  ⚠ {n_warn} cảnh báo thiếu dữ liệu — xem sheet KIỂM TRA.")
        log(f"  → Đã lưu: {out_path}")
        return {"ok": len(rows), "errors": n_err, "duplicates": dup, "warnings": max(n_warn, 0),
                "usd": usd, "out": out_path}
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
