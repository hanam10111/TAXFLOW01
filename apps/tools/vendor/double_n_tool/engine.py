# -*- coding: utf-8 -*-
"""Engine xử lý hóa đơn Meta, bảng kê GTGT và tỷ giá VietinBank (không chứa giao diện)."""

import glob
import os
import re
import shutil
import subprocess
import tempfile
from collections import Counter
from datetime import datetime

import pdfplumber
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

import vat_invoice
from common import walk_collect

STATUSES    = ["Đã thanh toán", "Không thành công", "Đang chờ", "Chưa thanh toán"]
META_NAME   = "Meta Platforms Ireland Limited"
META_TAX    = "9000000327"


def collect_pdfs(inputs, tmp, log):
    return walk_collect(inputs, tmp, log, (".pdf",))


# ════════════════════════════════════════════════════════════════════════════
# 2. ĐỌC PDF HÓA ĐƠN META
# ════════════════════════════════════════════════════════════════════════════
def _num(s):
    return int(re.sub(r"[^\d]", "", s)) if s else 0


def _dt(s):
    m = re.match(r"(?:(\d+):(\d+) )?(\d+) tháng (\d+), (\d+)", s)
    h, mi, d, mo, y = m.groups()
    return datetime(int(y), int(mo), int(d), int(h or 0), int(mi or 0))


def parse_pdf(fp):
    with pdfplumber.open(fp) as pdf:
        t = "\n".join(p.extract_text() or "" for p in pdf.pages)
    if "Ngày lập hóa đơn/thanh toán" not in t:
        raise ValueError("không phải hóa đơn/biên lai Meta")
    L = t.split("\n")

    def g(p):
        m = re.search(p, t)
        return m.group(1) if m else ""

    buyer = ""
    try:
        mi = next(i for i, l in enumerate(L) if l.startswith(META_NAME))
        lm = max(i for i, l in enumerate(L[:mi]) if re.search(r"₫$", l))
        parts = []
        for l in L[lm + 1:mi]:
            if re.match(r"(Căn|Số|Tầng|Phòng|Lầu|\d)", l):
                break
            parts.append(l)
        buyer = " ".join(parts).strip() or L[mi][len(META_NAME):].strip()
    except Exception:
        pass

    btax = next((re.sub(r"\D", "", x) for x in re.findall(r"(?:Mã số thuế|Tax ID):\s*([\d\-]+)", t)
                 if re.sub(r"\D", "", x) != META_TAX), "")
    total = _num(g(r"([\d\.]+)\s*₫\s*\nID giao dịch"))
    sub, vat, rate = g(r"Tổng phụ:\s*([\d\.]+)"), g(r"VAT:\s*([\d\.]+)\s*₫"), g(r"Thuế suất:\s*(\d+)%")
    periods = re.findall(r"Từ ([\d:]+ \d+ tháng \d+, \d+) đến ([\d:]+ \d+ tháng \d+, \d+)", t)
    pm = g(r"Phương thức thanh toán\s*(?:Đã thanh toán|Không thành công|Đang chờ)?\s*\n([^\n]+)")
    return dict(
        loai="Hóa đơn thuế" if L[0].startswith("Hóa đơn thuế") else "Biên lai",
        inv=g(r"Hóa đơn #\s*([A-Za-z0-9\-]+)"),
        date=_dt(g(r"Ngày lập hóa đơn/thanh toán\s*\n([^\n]+)")),
        status=next((s for s in STATUSES if s in t), ""),
        buyer=buyer, btax=btax, acc=g(r"ID tài khoản:\s*(\d+)"),
        accname=re.sub(r"^(Hóa đơn thuế cho|Biên lai cho)\s*", "", L[0]),
        prod="Meta quảng cáo" if "Meta quảng cáo" in t else "",
        pstart=min(_dt(a) for a, b in periods) if periods else None,
        pend=max(_dt(b) for a, b in periods) if periods else None,
        sub=_num(sub) if sub else total, rate=int(rate) if rate else 0, vat=_num(vat) if vat else 0, total=total,
        pm=pm, ref=g(r"Số tham chiếu:\s*(\S+)"), txn=g(r"ID giao dịch\s*\n([\d\-]+)"),
        file=os.path.basename(fp))


# ════════════════════════════════════════════════════════════════════════════
# 3. XUẤT EXCEL HÓA ĐƠN META
# ════════════════════════════════════════════════════════════════════════════
_FILL = PatternFill(start_color="BDD7EE", end_color="BDD7EE", fill_type="solid")
_THIN = Side(style="thin")
_BD   = Border(left=_THIN, right=_THIN, top=_THIN, bottom=_THIN)
_CTR  = Alignment(horizontal="center", vertical="center", wrap_text=True)
_RT   = Alignment(horizontal="right", vertical="center")


def _header(ws, headers, height=None):
    for c, h in enumerate(headers, 1):
        x = ws.cell(1, c, h)
        x.fill, x.border, x.alignment = _FILL, _BD, _CTR
        x.font = Font(name="Arial", bold=True, size=11)
    if height:
        ws.row_dimensions[1].height = height


def build_basic(rows, out):
    wb = Workbook()
    ws = wb.active
    ws.title = "Hóa đơn Meta"
    _header(ws, ["ID tài khoản", "Ngày lập hóa đơn/thanh toán", "Đã thanh toán/Không thành công",
                 "Số tiền", "Số hóa đơn", "Số tham chiếu"])
    for i, r in enumerate(rows, start=2):
        vals = [r["acc"], r["date"], r["status"], r["total"], r["inv"] or "—", r["ref"] or "—"]
        for c, v in enumerate(vals, 1):
            x = ws.cell(i, c, v)
            x.font, x.border, x.alignment = Font(name="Arial", size=11), _BD, _CTR
        ws.cell(i, 2).number_format = "dd/mm/yyyy"
        ws.cell(i, 4).number_format = '#,##0 "₫"'
        ws.cell(i, 4).alignment = _RT
    n = len(rows) + 1
    t = n + 1
    ws.cell(t, 3, "Tổng cộng").font = Font(name="Arial", bold=True)
    ws.cell(t, 3).alignment = _RT
    x = ws.cell(t, 4, f"=SUM(D2:D{n})")
    x.font, x.number_format = Font(name="Arial", bold=True), '#,##0 "₫"'
    for c in range(1, 7):
        ws.cell(t, c).border = _BD
    for i, w in enumerate([20, 16, 26, 16, 26, 18], 1):
        ws.column_dimensions[get_column_letter(i)].width = w
    ws.freeze_panes = "A2"
    wb.save(out)


def build_tax(rows, out):
    sheet = "Chi tiết hóa đơn"
    wb = Workbook()
    ws = wb.active
    ws.title = sheet
    H = ["STT", "Loại chứng từ", "Số hóa đơn", "Ngày lập hóa đơn/thanh toán", "Đã thanh toán/Không thành công",
         "Tên người bán", "MST người bán", "Tên người mua", "MST người mua", "ID tài khoản", "Tên tài khoản QC",
         "Loại sản phẩm", "Kỳ QC từ ngày", "Kỳ QC đến ngày", "Giá trị trước VAT", "Thuế suất VAT (%)",
         "Tiền VAT Meta đã thu", "Tổng tiền thanh toán", "Meta có thu VAT trên chứng từ?",
         "FCT-VAT 10% tự kê khai (tham khảo)", "Phương thức thanh toán", "Số tham chiếu", "ID giao dịch", "Tên file PDF"]
    _header(ws, H, 48)
    for i, r in enumerate(rows, start=2):
        pm = r["pm"].replace("····", " ···· ").replace("  ", " ").strip()
        v = [i - 1, r["loai"], r["inv"] or "—", r["date"], r["status"], META_NAME, META_TAX, r["buyer"],
             r["btax"] or "—", r["acc"], r["accname"], r["prod"], r["pstart"], r["pend"], r["sub"], r["rate"],
             r["vat"], r["total"], "Có" if r["vat"] else "Không",
             f'=IF(AND(E{i}="Đã thanh toán",S{i}="Không"),ROUND(O{i}*0.1,0),0)', pm, r["ref"] or "—", r["txn"], r["file"]]
        for c, val in enumerate(v, 1):
            x = ws.cell(i, c, val)
            x.font, x.border, x.alignment = Font(name="Arial", size=10), _BD, _CTR
        for c in (4, 13, 14):
            ws.cell(i, c).number_format = "dd/mm/yyyy"
        for c in (15, 17, 18, 20):
            ws.cell(i, c).number_format = "#,##0"
            ws.cell(i, c).alignment = _RT
    n = len(rows) + 1
    t = n + 1
    ws.cell(t, 5, "Tổng (chỉ Đã thanh toán)").font = Font(name="Arial", bold=True)
    for c in (15, 17, 18, 20):
        L = get_column_letter(c)
        f = f'=SUMIFS({L}2:{L}{n},$E$2:$E${n},"Đã thanh toán")' if c != 20 else f"=SUM({L}2:{L}{n})"
        x = ws.cell(t, c, f)
        x.font, x.number_format, x.alignment = Font(name="Arial", bold=True), "#,##0", _RT
    for c in range(1, len(H) + 1):
        ws.cell(t, c).border = _BD
    for i, w in enumerate([6, 14, 22, 14, 18, 28, 14, 36, 14, 19, 16, 14, 13, 13, 15, 10, 14, 16, 14, 18, 16, 14, 34, 50], 1):
        ws.column_dimensions[get_column_letter(i)].width = w
    ws.freeze_panes = "D2"
    ws.auto_filter.ref = f"A1:{get_column_letter(len(H))}{n}"

    w2 = wb.create_sheet("Tổng hợp theo tài khoản")
    _header(w2, ["ID tài khoản", "Tên tài khoản QC", "Số chứng từ đã thanh toán", "Giá trị trước VAT",
                 "Tiền VAT Meta đã thu", "Tổng thanh toán", "FCT-VAT 10% tự kê khai (tham khảo)"], 40)
    accs = sorted({(r["acc"], r["accname"]) for r in rows})
    D = f"'{sheet}'!"
    for i, (a, nm) in enumerate(accs, start=2):
        w2.cell(i, 1, a)
        w2.cell(i, 2, nm)
        w2.cell(i, 3, f'=COUNTIFS({D}$J$2:$J${n},A{i},{D}$E$2:$E${n},"Đã thanh toán")')
        for c, col in ((4, "O"), (5, "Q"), (6, "R"), (7, "T")):
            w2.cell(i, c, f'=SUMIFS({D}${col}$2:${col}${n},{D}$J$2:$J${n},A{i},{D}$E$2:$E${n},"Đã thanh toán")')
        for c in range(1, 8):
            x = w2.cell(i, c)
            x.font, x.border = Font(name="Arial", size=10), _BD
            x.alignment = _CTR if c < 4 else _RT
            if c >= 4:
                x.number_format = "#,##0"
    tr = len(accs) + 2
    w2.cell(tr, 2, "Tổng cộng").font = Font(name="Arial", bold=True)
    for c in range(3, 8):
        L = get_column_letter(c)
        x = w2.cell(tr, c, f"=SUM({L}2:{L}{tr - 1})")
        x.font, x.number_format, x.alignment = Font(name="Arial", bold=True), "#,##0", _RT
    for c in range(1, 8):
        w2.cell(tr, c).border = _BD
    for i, w in enumerate([20, 18, 16, 18, 18, 18, 22], 1):
        w2.column_dimensions[get_column_letter(i)].width = w
    wb.save(out)


# ════════════════════════════════════════════════════════════════════════════
# 4. XỬ LÝ HÓA ĐƠN META (hàm chính)
# ════════════════════════════════════════════════════════════════════════════
def run(inputs, out, mode="basic", log=print, progress=None, mst="", kind="auto"):
    tmp = tempfile.mkdtemp(prefix="meta_inv_")
    try:
        pdfs = collect_pdfs(inputs, tmp, log)
        log(f"Tìm thấy {len(pdfs)} file PDF.")
        if not pdfs:
            raise RuntimeError("Không tìm thấy file PDF nào.")
        if mode == "vat":
            return vat_invoice.process(pdfs, out, mst, kind, log, progress)
        rows, seen, dup, errors = [], set(), 0, []
        for i, fp in enumerate(pdfs, 1):
            try:
                r = parse_pdf(fp)
                key = (r["txn"], r["loai"]) if r["txn"] else fp
                if key in seen:
                    dup += 1
                else:
                    seen.add(key)
                    rows.append(r)
            except Exception as e:
                errors.append(os.path.basename(fp))
                log(f"  ! Bỏ qua {os.path.basename(fp)}: {e}")
            if progress:
                progress(i, len(pdfs))
        if not rows:
            raise RuntimeError("Không đọc được hóa đơn nào.")
        rows.sort(key=lambda r: r["date"])
        (build_tax if mode == "tax" else build_basic)(rows, out)
        st = Counter(r["status"] for r in rows)
        paid = sum(r["total"] for r in rows if r["status"] == "Đã thanh toán")
        log(f"✓ Hoàn tất: {len(rows)} chứng từ ({', '.join(f'{k}: {v}' for k, v in st.items())}).")
        log(f"  Tổng tiền đã thanh toán: {paid:,.0f} ₫".replace(",", "."))
        if dup:
            log(f"  Đã loại {dup} chứng từ trùng.")
        if errors:
            log(f"  ⚠ {len(errors)} file lỗi/không đọc được.")
        log(f"  → Đã lưu: {out}")
        return len(rows)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


# ════════════════════════════════════════════════════════════════════════════
# 5. MODULE TỶ GIÁ VIETINBANK
# ════════════════════════════════════════════════════════════════════════════
CURRENCIES = ['USD','EUR','JPY','GBP','AUD','CAD','CHF','CNY',
              'DKK','HKD','KRW','LAK','NOK','NZD','SEK','SGD','THB','SAR','KWD']
NO_CASH = {'CNY','DKK','LAK','NOK','SEK','SAR','KWD'}
SKIP_PATTERNS = ['trung tam','NHNN','Floor rate','Ceilling','gia san','gia tran',
                 'Exchange rate','Central','SBV','cap nhat','updated','VND','ngay']

TITLE_BG = "0D3B6E"; DARK_BLUE = "1B4F8A"; MID_BLUE = "2E75B6"
LIGHT_BG  = "EBF3FB"; ALT_ROW   = "DDEEFF"; HEADER_FG = "FFFFFF"
GRN = "1E6B3C"; RED = "7B1D00"; WEEKEND_ROW = "FFF0E8"


def _to_float(s):
    s = s.strip().replace(' ', '')
    if ',' in s and '.' in s:
        return float(s.replace('.', '').replace(',', '.'))
    elif ',' in s:
        p = s.split(',')
        if len(p) == 2 and len(p[1]) <= 2:
            return float(s.replace(',', '.'))
        return float(s.replace(',', ''))
    elif '.' in s:
        p = s.split('.')
        if len(p) == 2 and len(p[1]) == 3:
            return float(s.replace('.', ''))
        return float(s)
    return float(s)


def _extract_numbers(text):
    nums = []
    for tok in re.findall(r'[\d]+(?:[.,][\d]+)*', text):
        try:
            nums.append(_to_float(tok))
        except Exception:
            pass
    return nums


class OcrUnavailable(RuntimeError):
    """Không có bộ OCR nào dùng được trên máy này (lỗi chung, không cần thử tiếp các file khác)."""


def _setup_tesseract():
    import pytesseract
    if shutil.which("tesseract"):
        return
    for p in (r"C:\Program Files\Tesseract-OCR\tesseract.exe",
              r"C:\Program Files (x86)\Tesseract-OCR\tesseract.exe",
              os.path.expanduser(r"~\AppData\Local\Programs\Tesseract-OCR\tesseract.exe")):
        if os.path.exists(p):
            pytesseract.pytesseract.tesseract_cmd = p
            return
    raise ImportError("tesseract")


def _pdf_to_images(pdf_path, dpi=200):
    """PDF -> danh sách ảnh PIL (mặc định 200 DPI). Thử PyMuPDF, rồi pdfplumber (đã có sẵn), rồi pdftoppm."""
    from PIL import Image
    try:
        try:
            import pymupdf as fitz
        except ImportError:
            import fitz
        imgs = []
        with fitz.open(pdf_path) as doc:
            for page in doc:
                pix = page.get_pixmap(dpi=dpi)
                imgs.append(Image.frombytes("RGB", (pix.width, pix.height), pix.samples))
        if imgs:
            return imgs
    except Exception:
        pass
    try:
        with pdfplumber.open(pdf_path) as pdf:
            imgs = [pg.to_image(resolution=dpi).original.convert("RGB") for pg in pdf.pages]
        if imgs:
            return imgs
    except Exception:
        pass
    if shutil.which("pdftoppm"):
        tmp = tempfile.mkdtemp(prefix="tygia_img_")
        try:
            subprocess.run(["pdftoppm", "-r", str(dpi), "-png", pdf_path, os.path.join(tmp, "p")],
                           capture_output=True, timeout=60, check=True,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            return [Image.open(f).convert("RGB") for f in sorted(glob.glob(os.path.join(tmp, "p*.png")))]
        finally:
            shutil.rmtree(tmp, ignore_errors=True)
    raise OcrUnavailable("Không chuyển được PDF thành ảnh. Chạy: pip install pymupdf")


def _rows_from_words(words):
    """words: [(x, y_center, h, text)] -> các dòng text (ghép các ô cùng hàng, sắp theo x)."""
    words = sorted(words, key=lambda w: (w[1], w[0]))
    rows = []
    for w in words:
        if rows and abs(w[1] - rows[-1][0]) <= max(8, rows[-1][1] * 0.6):
            rows[-1][2].append(w)
        else:
            rows.append([w[1], w[2], [w]])
    return [" ".join(c[3] for c in sorted(cells, key=lambda c: c[0])) for _y, _h, cells in rows]


_WIN_OCR_PS = r"""
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType = WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Await($op, $type) {
    $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result
}
$eng = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if ($null -eq $eng) {
    $eng = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage((New-Object Windows.Globalization.Language 'en-US'))
}
if ($null -eq $eng) { throw 'Khong tao duoc Windows OCR engine' }
foreach ($path in $args) {
    $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($path)) ([Windows.Storage.StorageFile])
    $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    $dec = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bmp = Await ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $res = Await ($eng.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
    Write-Output '#PAGE'
    foreach ($l in $res.Lines) { foreach ($w in $l.Words) {
        $r = $w.BoundingRect
        Write-Output ("{0}`t{1}`t{2}`t{3}" -f [int]$r.X, [int]($r.Y + $r.Height / 2), [int]$r.Height, $w.Text)
    } }
}
"""


def _ocr_windows(images):
    """OCR có sẵn của Windows 10/11 (không cần cài gì, chạy với mọi phiên bản Python)."""
    if os.name != "nt":
        raise ImportError("windows-ocr")
    tmp = tempfile.mkdtemp(prefix="tygia_win_")
    try:
        paths = []
        for i, im in enumerate(images):
            fp = os.path.join(tmp, f"p{i}.png")
            im.save(fp)
            paths.append(fp)
        ps1 = os.path.join(tmp, "ocr.ps1")
        with open(ps1, "w", encoding="utf-8-sig") as f:
            f.write(_WIN_OCR_PS)
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        r = subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ps1] + paths,
                           capture_output=True, text=True, encoding="utf-8", errors="replace",
                           timeout=180, creationflags=flags)
        if r.returncode != 0:
            raise RuntimeError((r.stderr or r.stdout).strip()[:300])
        pages, cur = [], None
        for ln in r.stdout.splitlines():
            if ln.strip() == "#PAGE":
                cur = []
                pages.append(cur)
            elif cur is not None and ln.count("\t") >= 3:
                x, y, h, t = ln.split("\t", 3)
                cur.append((int(x), int(y), int(h), t.strip()))
        return "\n".join("\n".join(_rows_from_words(pg)) for pg in pages)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


_RAPID = None


def _rapid_engine():
    """Tạo bộ RapidOCR dùng chung. Nếu đặt TOOLS_OCR_THREADS (số luồng tính toán cho mỗi tiến trình) thì giới hạn đúng số đó:
    mặc định onnxruntime chiếm TẤT CẢ nhân CPU của máy, làm máy đứng hình khi xử lý nhiều file."""
    global _RAPID
    if _RAPID is None:
        import sys
        from rapidocr_onnxruntime import RapidOCR
        try:
            n = int(os.environ.get("TOOLS_OCR_THREADS", "0"))
        except ValueError:
            n = 0
        patched = []
        if n > 0:
            # Mỗi phiên bản RapidOCR đặt InferenceSession ở một module khác nhau → tìm động; không tìm được thì bỏ qua
            # việc giới hạn luồng (OCR vẫn chạy bình thường) chứ không làm hỏng cả tính năng.
            try:
                import rapidocr_onnxruntime  # noqa: F401
                for name, mod in list(sys.modules.items()):
                    if not name.startswith("rapidocr_onnxruntime") or mod is None:
                        continue
                    orig = getattr(mod, "InferenceSession", None)
                    if orig is None or not callable(orig):
                        continue

                    def limited(path, sess_options=None, providers=None, _orig=orig, **kw):
                        if sess_options is not None:
                            try:
                                sess_options.intra_op_num_threads = n
                                sess_options.inter_op_num_threads = 1
                            except Exception:
                                pass
                        return _orig(path, sess_options=sess_options, providers=providers, **kw)
                    setattr(mod, "InferenceSession", limited)
                    patched.append((mod, orig))
            except Exception:
                pass
        try:
            _RAPID = RapidOCR()
        finally:
            for mod, orig in patched:
                setattr(mod, "InferenceSession", orig)
    return _RAPID


def _ocr_rapid(images, fast=False):
    """OCR bằng RapidOCR (nếu người dùng đã cài thêm: pip install rapidocr-onnxruntime).
    fast=True: bỏ bước nhận diện chữ xoay ngược (bảng tỷ giá luôn đứng thẳng) → bớt ~10% khối lượng tính."""
    import io
    ocr = _rapid_engine()
    out = []
    for im in images:
        buf = io.BytesIO()
        im.save(buf, format="PNG")
        res, _ = ocr(buf.getvalue(), use_cls=not fast)
        words = []
        for box, txt, _c in (res or []):
            ys = [pt[1] for pt in box]
            words.append((min(pt[0] for pt in box), (min(ys) + max(ys)) / 2, max(ys) - min(ys), txt))
        out += _rows_from_words(words)
    return "\n".join(out)


def _ocr_tesseract(images):
    import pytesseract
    _setup_tesseract()
    try:
        langs = pytesseract.get_languages(config="")
    except Exception:
        langs = []
    lang = "vie+eng" if "vie" in langs else "eng"
    return "\n".join(pytesseract.image_to_string(im, lang=lang, config="--psm 6") for im in images)


_BACKEND_OK = None          # nhớ bộ OCR chạy được để khỏi thử lại ở các file sau


def _ocr_pdf(pdf_path, log=print, dpi=200, fast=False):
    """OCR một file PDF ảnh VietinBank, trả về text. Thử lần lượt: Windows OCR -> RapidOCR -> Tesseract."""
    global _BACKEND_OK
    images = _pdf_to_images(pdf_path, dpi)
    backends = [("Windows OCR", _ocr_windows), ("RapidOCR", _ocr_rapid), ("Tesseract", _ocr_tesseract)]
    if _BACKEND_OK:
        backends = [b for b in backends if b[0] == _BACKEND_OK] + [b for b in backends if b[0] != _BACKEND_OK]
    errors = []
    for name, fn in backends:
        try:
            text = fn(images, fast) if fn is _ocr_rapid else fn(images)
        except ImportError:
            continue
        except Exception as e:
            errors.append(f"{name}: {e}")
            continue
        if text.strip():
            if _BACKEND_OK != name:
                _BACKEND_OK = name
                log(f"  (Bộ OCR đang dùng: {name})")
            return text
        errors.append(f"{name}: không đọc được chữ")
    raise OcrUnavailable("Không có bộ OCR nào chạy được. " + " | ".join(errors) +
                         "  → Cách khắc phục: dùng Windows 10/11 (OCR có sẵn), hoặc cài Tesseract: "
                         "https://github.com/UB-Mannheim/tesseract/wiki")


def _parse_tygia_text(text, date_str):
    """Parse OCR text của 1 PDF tỷ giá VietinBank."""
    lines = text.splitlines()
    result = {}

    for cur in CURRENCIES:
        cur_lines = []
        for ln in lines:
            if any(sk.lower() in ln.lower() for sk in SKIP_PATTERNS):
                continue
            if cur in ln.upper():
                cur_lines.append(ln)

        if not cur_lines:
            continue

        all_nums = []
        for ln in cur_lines[:4]:
            all_nums.extend(_extract_numbers(ln))

        # Loại bỏ chỉ số hàng (1-19)
        filtered = [n for n in all_nums if not (1 <= n <= 19 and n == int(n))]

        if cur in NO_CASH:
            # Chỉ có 2 cột: Mua CK và Bán
            if len(filtered) >= 2:
                result[cur] = (None, filtered[-2], filtered[-1])
        else:
            # 3 cột: Mua TM, Mua CK, Bán
            if len(filtered) >= 3:
                result[cur] = (filtered[0], filtered[1], filtered[2])
            elif len(filtered) == 2:
                result[cur] = (filtered[0], filtered[0], filtered[1])

    return result


def _extract_date_from_filename(filename):
    """Trích ngày từ tên file PDF tỷ giá."""
    name = os.path.splitext(os.path.basename(filename))[0]
    # Các mẫu ngày phổ biến: YYYYMMDD, YYYY-MM-DD, DD-MM-YYYY
    patterns = [
        r'(\d{4})[_\-](\d{2})[_\-](\d{2})',
        r'(\d{2})[_\-](\d{2})[_\-](\d{4})',
        r'(\d{8})',
    ]
    for pat in patterns:
        m = re.search(pat, name)
        if m:
            groups = m.groups()
            if len(groups) == 1:
                s = groups[0]
                try:
                    return f"{s[:4]}-{s[4:6]}-{s[6:8]}"
                except Exception:
                    pass
            elif len(groups) == 3:
                if int(groups[0]) > 1900:  # YYYY-MM-DD
                    return f"{groups[0]}-{groups[1]}-{groups[2]}"
                else:  # DD-MM-YYYY
                    return f"{groups[2]}-{groups[1]}-{groups[0]}"
    return None


def _build_tygia_excel(all_data, out_path):
    """Tạo file Excel tỷ giá chuyên nghiệp từ dict {date_str: {cur: (cash, xfer, sell)}}."""
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill, Border, Side, Alignment
    from openpyxl.utils import get_column_letter
    import calendar

    wb = Workbook()
    ws_summary = wb.active
    ws_summary.title = "Tổng hợp theo ngày"

    def mk_fill(hex_color):
        return PatternFill("solid", fgColor=hex_color)

    def mk_font(bold=False, color="000000", size=10):
        return Font(name="Arial", bold=bold, color=color, size=size)

    thin = Side(style="thin", color="B0C4DE")
    med  = Side(style="medium", color="1B4F8A")
    bd_thin = Border(left=thin, right=thin, top=thin, bottom=thin)
    bd_med  = Border(left=med,  right=med,  top=med,  bottom=med)

    # ── Sheet: Tổng hợp theo ngày ──────────────────────────────────────────
    # Tiêu đề lớn
    ws_summary.merge_cells("A1:BQ1")
    t = ws_summary["A1"]
    t.value = "BẢNG TỶ GIÁ NGOẠI TỆ NGÂN HÀNG VIETINBANK"
    t.font  = Font(name="Arial", bold=True, size=16, color=HEADER_FG)
    t.fill  = mk_fill(TITLE_BG)
    t.alignment = Alignment(horizontal="center", vertical="center")
    ws_summary.row_dimensions[1].height = 36

    ws_summary.merge_cells("A2:BQ2")
    s = ws_summary["A2"]
    dates_sorted = sorted(all_data.keys())
    if dates_sorted:
        s.value = f"Từ ngày {dates_sorted[0]} đến ngày {dates_sorted[-1]}  |  Tổng: {len(dates_sorted)} ngày giao dịch  |  19 loại ngoại tệ"
    s.font      = Font(name="Arial", size=11, color=HEADER_FG, italic=True)
    s.fill      = mk_fill(DARK_BLUE)
    s.alignment = Alignment(horizontal="center", vertical="center")
    ws_summary.row_dimensions[2].height = 22

    # Header hàng 3: STT, Ngày, Thứ, rồi từng loại tiền
    headers_row3 = ["STT", "Ngày", "Thứ"]
    headers_row4 = ["", "", ""]
    col_map = {}  # cur -> (col_cash, col_xfer, col_sell)

    cur_col = 4
    for cur in CURRENCIES:
        col_map[cur] = (cur_col, cur_col+1, cur_col+2)
        # Gộp 3 cột cho tên tiền
        start_ltr = get_column_letter(cur_col)
        end_ltr   = get_column_letter(cur_col+2)
        ws_summary.merge_cells(f"{start_ltr}3:{end_ltr}3")
        c = ws_summary.cell(3, cur_col, cur)
        c.font      = Font(name="Arial", bold=True, size=10, color=HEADER_FG)
        c.fill      = mk_fill(MID_BLUE)
        c.alignment = Alignment(horizontal="center", vertical="center")

        if cur in NO_CASH:
            ws_summary.cell(4, cur_col,   "—").alignment   = Alignment(horizontal="center")
            ws_summary.cell(4, cur_col+1, "Mua CK").font   = Font(name="Arial", size=9, bold=True, color=HEADER_FG)
            ws_summary.cell(4, cur_col+2, "Bán").font      = Font(name="Arial", size=9, bold=True, color=HEADER_FG)
            for cc in range(cur_col, cur_col+3):
                ws_summary.cell(4, cc).fill      = mk_fill(DARK_BLUE)
                ws_summary.cell(4, cc).alignment = Alignment(horizontal="center", vertical="center")
        else:
            for label, cc in [("Mua TM", cur_col), ("Mua CK", cur_col+1), ("Bán", cur_col+2)]:
                cell = ws_summary.cell(4, cc, label)
                cell.font      = Font(name="Arial", size=9, bold=True, color=HEADER_FG)
                cell.fill      = mk_fill(GRN if "Mua" in label else RED)
                cell.alignment = Alignment(horizontal="center", vertical="center")
        cur_col += 3

    # STT, Ngày, Thứ headers
    for col, lbl in [(1, "STT"), (2, "Ngày"), (3, "Thứ")]:
        for row in [3, 4]:
            c = ws_summary.cell(row, col)
            c.fill = mk_fill(TITLE_BG)
            c.font = Font(name="Arial", bold=True, size=10, color=HEADER_FG)
            c.alignment = Alignment(horizontal="center", vertical="center")
        ws_summary.merge_cells(f"{get_column_letter(col)}3:{get_column_letter(col)}4")
        ws_summary.cell(3, col).value = lbl
    ws_summary.row_dimensions[3].height = 20
    ws_summary.row_dimensions[4].height = 18

    # Dữ liệu
    DAY_VN = ["Thứ Hai","Thứ Ba","Thứ Tư","Thứ Năm","Thứ Sáu","Thứ Bảy","Chủ Nhật"]
    for stt, date_str in enumerate(dates_sorted, 1):
        row = 4 + stt
        try:
            dt = datetime.strptime(date_str, "%Y-%m-%d")
            weekday = dt.weekday()
        except Exception:
            weekday = -1

        is_weekend = weekday >= 5
        row_fill = mk_fill(WEEKEND_ROW) if is_weekend else (mk_fill(ALT_ROW) if stt % 2 == 0 else None)

        def set_cell(r, c, v, num=False, fill=row_fill):
            cell = ws_summary.cell(r, c, v)
            cell.font = mk_font(size=10)
            cell.border = bd_thin
            cell.alignment = Alignment(horizontal="center" if not num else "right", vertical="center")
            if fill:
                cell.fill = fill
            if num and v is not None:
                cell.number_format = "#,##0"
            return cell

        set_cell(row, 1, stt)
        set_cell(row, 2, date_str)
        set_cell(row, 3, DAY_VN[weekday] if weekday >= 0 else "")

        day_data = all_data.get(date_str, {})
        for cur in CURRENCIES:
            cc, cx, cs = col_map[cur]
            vals = day_data.get(cur)
            if vals:
                cash_v, xfer_v, sell_v = vals
                set_cell(row, cc, int(cash_v) if cash_v is not None else "—", num=(cash_v is not None))
                set_cell(row, cx, int(xfer_v) if xfer_v is not None else None, num=True)
                set_cell(row, cs, int(sell_v) if sell_v is not None else None, num=True)
            else:
                for c in [cc, cx, cs]:
                    set_cell(row, c, "—")

    # Độ rộng cột
    ws_summary.column_dimensions["A"].width = 6
    ws_summary.column_dimensions["B"].width = 12
    ws_summary.column_dimensions["C"].width = 12
    for cur in CURRENCIES:
        cc, cx, cs = col_map[cur]
        for c in [cc, cx, cs]:
            ws_summary.column_dimensions[get_column_letter(c)].width = 11

    ws_summary.freeze_panes = "D5"

    # ── Sheet theo tháng ───────────────────────────────────────────────────
    months_set = {}
    for ds in dates_sorted:
        try:
            dt = datetime.strptime(ds, "%Y-%m-%d")
            key = (dt.year, dt.month)
            months_set.setdefault(key, []).append(ds)
        except Exception:
            pass

    for (yr, mo), month_dates in sorted(months_set.items()):
        ws_m = wb.create_sheet(f"T{mo:02d}-{yr}")
        ws_m.merge_cells("A1:D1")
        mh = ws_m["A1"]
        mh.value = f"TỶ GIÁ THÁNG {mo:02d}/{yr} — VIETINBANK"
        mh.font  = Font(name="Arial", bold=True, size=14, color=HEADER_FG)
        mh.fill  = mk_fill(TITLE_BG)
        mh.alignment = Alignment(horizontal="center", vertical="center")
        ws_m.row_dimensions[1].height = 30

        # Header đơn giản cho sheet tháng
        for ci, lbl in enumerate(["Ngày", "Thứ", "Tiền tệ", "Mua TM", "Mua CK", "Bán"], 1):
            c = ws_m.cell(2, ci, lbl)
            c.font      = Font(name="Arial", bold=True, size=10, color=HEADER_FG)
            c.fill      = mk_fill(MID_BLUE)
            c.alignment = Alignment(horizontal="center", vertical="center")
            c.border    = bd_thin
        ws_m.row_dimensions[2].height = 18

        data_row = 3
        for ds in month_dates:
            try:
                dt = datetime.strptime(ds, "%Y-%m-%d")
                wd = dt.weekday()
            except Exception:
                wd = -1
            is_wend = wd >= 5
            day_data = all_data.get(ds, {})
            first = True
            for cur in CURRENCIES:
                vals = day_data.get(cur)
                rf = mk_fill(WEEKEND_ROW) if is_wend else None
                ws_m.cell(data_row, 1, ds if first else "").border = bd_thin
                ws_m.cell(data_row, 2, DAY_VN[wd] if first and wd >= 0 else "").border = bd_thin
                ws_m.cell(data_row, 3, cur).border = bd_thin
                ws_m.cell(data_row, 3).alignment = Alignment(horizontal="center")
                for ci in range(1, 7):
                    ws_m.cell(data_row, ci).font = mk_font(size=9)
                    if rf:
                        ws_m.cell(data_row, ci).fill = rf
                if vals:
                    cash_v, xfer_v, sell_v = vals
                    for ci, v in [(4, cash_v), (5, xfer_v), (6, sell_v)]:
                        cell = ws_m.cell(data_row, ci, int(v) if v is not None else "—")
                        cell.border    = bd_thin
                        cell.alignment = Alignment(horizontal="right")
                        cell.number_format = "#,##0"
                        if rf:
                            cell.fill = rf
                else:
                    for ci in range(4, 7):
                        ws_m.cell(data_row, ci, "—").border = bd_thin
                data_row += 1
                first = False

        for ci, w in zip(range(1, 7), [12, 12, 8, 12, 12, 12]):
            ws_m.column_dimensions[get_column_letter(ci)].width = w
        ws_m.freeze_panes = "A3"

    wb.save(out_path)


def run_tygia(inputs, out_path, log=print, progress=None):
    """
    Trích xuất tỷ giá VietinBank từ danh sách thư mục/file RAR/ZIP/PDF.
    Trả về số ngày đã xử lý.
    """
    tmp = tempfile.mkdtemp(prefix="tygia_ext_")
    try:
        pdfs = collect_pdfs(inputs, tmp, log)
        log(f"Tìm thấy {len(pdfs)} file PDF tỷ giá.")
        if not pdfs:
            raise RuntimeError("Không tìm thấy file PDF nào.")

        all_data = {}
        for i, fp in enumerate(pdfs, 1):
            date_str = _extract_date_from_filename(fp)
            if not date_str:
                log(f"  ⚠ Không xác định được ngày từ tên file: {os.path.basename(fp)}")
                if progress:
                    progress(i, len(pdfs))
                continue

            log(f"  OCR [{i}/{len(pdfs)}] {os.path.basename(fp)} → {date_str}")
            try:
                text = _ocr_pdf(fp, log)
                day_data = _parse_tygia_text(text, date_str)
                if day_data:
                    all_data[date_str] = day_data
                else:
                    log(f"    ⚠ Không parse được dữ liệu từ {os.path.basename(fp)}")
            except OcrUnavailable as e:
                raise RuntimeError(str(e))
            except Exception as e:
                log(f"    ! Lỗi xử lý {os.path.basename(fp)}: {e}")

            if progress:
                progress(i, len(pdfs))

        if not all_data:
            raise RuntimeError("Không trích xuất được dữ liệu tỷ giá nào.")

        log(f"Đang tạo file Excel với {len(all_data)} ngày...")
        _build_tygia_excel(all_data, out_path)
        log(f"✓ Hoàn tất! {len(all_data)} ngày, 19 loại ngoại tệ.")
        log(f"  → Đã lưu: {out_path}")
        return len(all_data)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


# ════════════════════════════════════════════════════════════════════════════
# 6. GIAO DIỆN HIỆN ĐẠI
# ════════════════════════════════════════════════════════════════════════════