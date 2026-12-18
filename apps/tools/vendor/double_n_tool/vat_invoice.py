# -*- coding: utf-8 -*-
"""
BẢNG KÊ MUA VÀO / BÁN RA từ hóa đơn GTGT điện tử (file PDF có lớp chữ).

- Đọc từng PDF, trích: ký hiệu, số, ngày, người bán/mua + MST, mặt hàng, tiền chưa thuế, thuế suất, tiền thuế, tổng.
- Tự nhận diện MUA VÀO hay BÁN RA theo MST doanh nghiệp (nhập tay hoặc tự suy ra = MST xuất hiện nhiều nhất).
- Kiểm tra: chưa thuế + thuế = tổng; đối chiếu số tiền bằng chữ; loại hóa đơn trùng; hóa đơn ngoại tệ quy đổi theo tỷ giá ghi trên hóa đơn.
- Không đoán: file scan, file không đọc được, hóa đơn điều chỉnh... được đưa vào sheet "Cần rà soát" / "Không đưa vào bảng kê".
"""
import os
import re
import unicodedata
from collections import Counter
from datetime import date

import pdfplumber
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter as CL

CASH_LIMIT = 5_000_000          # ngưỡng cảnh báo thanh toán tiền mặt (đồng)
RATES = (0.05, 0.08, 0.10)

# ----------------------------------------------------------------------------
# 1. ĐỌC TEXT
# ----------------------------------------------------------------------------
PROVIDER = re.compile(r"cung cấp|Created by|Khởi tạo|Phát hành bởi|[Gg]iải pháp|Xuất bởi|provided by|"
                      r"Signature|Ký bởi|Được ký|Digitally|Signed|[Tt]ra cứu")


def _page_lines(page):
    """Dựng dòng chữ từ tọa độ từ: khoảng cách cột lớn -> 3 dấu cách, khoảng cách giữa các từ -> 1 dấu cách."""
    words = page.extract_words(x_tolerance=1.5, y_tolerance=2, keep_blank_chars=False, use_text_flow=False)
    words = [w for w in words if w.get("upright", True)]          # bỏ chữ xoay dọc (watermark)
    words.sort(key=lambda w: (w["top"], w["x0"]))
    lines, cur, top = [], [], None
    for w in words:
        if top is None or abs(w["top"] - top) <= 4:
            cur.append(w)
            top = w["top"] if top is None else top
        else:
            lines.append(cur)
            cur, top = [w], w["top"]
    if cur:
        lines.append(cur)
    out = []
    for ln in lines:
        ln.sort(key=lambda w: w["x0"])
        s, prev = "", None
        for w in ln:
            if prev is not None:
                gap = w["x0"] - prev["x1"]
                h = max(prev["bottom"] - prev["top"], 6)
                s += "   " if gap > 0.8 * h else " "
            s += w["text"]
            prev = w
        out.append(s)
    return out


def read_text(fp):
    with pdfplumber.open(fp) as pdf:
        n = len(pdf.pages)
        lines = []
        for p in pdf.pages:
            lines += _page_lines(p)
    t = "\n".join(lines).replace("ı", "i").replace("\xad", "-")          # "Hı̀nh" -> "Hình"
    t = unicodedata.normalize("NFC", t)
    return "\n".join(l.rstrip() for l in t.splitlines()), n


# ----------------------------------------------------------------------------
# 2. MST / TÊN
# ----------------------------------------------------------------------------
def _mst_in(seg):
    seg = seg.strip()
    m = re.match(r"(\d{10})(?:\s*-\s*(\d{3}))?(?!\d)", seg)
    if m:
        return m.group(1) + ("-" + m.group(2) if m.group(2) else "")
    m = re.match(r"((?:\d[\s|]*){10,13})", seg)          # số bị cách rời: "0 3 0 5 9 ..."
    if m:
        d = re.sub(r"\D", "", m.group(1))
        if len(d) == 10:
            return d
        if len(d) == 13:
            return d[:10] + "-" + d[10:]
    return None


_MST_LBL = re.compile(r"(?:MST/CCCD[^:\n]*:|Mã số thuế|MST|Tax\s*[Cc]ode|taxcode)\s*(?:\([^)]*\))?[ \t]*:?[ \t]*")


def find_msts(lines):
    """[(chỉ số dòng, mst)] theo thứ tự xuất hiện, bỏ dòng của đơn vị cung cấp phần mềm/chữ ký."""
    out = []
    for i, ln in enumerate(lines):
        if PROVIDER.search(ln):
            continue
        for m in _MST_LBL.finditer(ln):
            v = _mst_in(ln[m.end():])
            if v:
                out.append((i, v))
                break
    return out


_KW = re.compile(r"(CÔNG TY|CTY|C\.TY|DOANH NGHIỆP|DNTN|HỘ KINH DOANH|NGÂN HÀNG|TỔNG CÔNG TY|CHI NHÁNH|TẬP ĐOÀN|"
                 r"TRUNG TÂM|ĐỊA ĐIỂM KINH DOANH)", re.I)
_ENG = re.compile(r"COMPANY|LIMITED|\bCO\.|\bLTD|\bJSC|CORP|JOINT|STOCK")
_NOTNAME = re.compile(r"cung cấp|HÓA ĐƠN|Mã số|Địa chỉ|Điện thoại|Ký hiệu|Số \(|MST|Mã của", re.I)
_SELL_STRONG = re.compile(r"(?:Đơn vị bán(?: hàng)?|Đơn v[ịi][^:\n]{0,10}n hàng|Seller|Tên người bán|Sale Company|"
                          r"Tên đơn vị bán|Người bán hàng \(Seller\))\b[^:\n]*:[ \t]*(.*)")
_SELL_WEAK = re.compile(r"(?:Tên công ty|Company name)\b[^:\n]*:[ \t]*(.*)")
_BUY_LBL = re.compile(r"(?:Tên đơn vị|Đơn vị mua(?: hàng)?|Tên khách hàng|Customer name|Tên người mua|"
                      r"Company(?:'s)? name|Tên công ty|Tên khách)\b[^:\n]*:[ \t]*(.*)", re.I)


def _seg0(s):
    return re.split(r"\s{3,}", s.strip())[0].strip()


def _cont(lines, i, name):
    """Tên bị ngắt dòng: '(LOẠI HÌNH ...' / 'GIAO NHẬN THỊNH' + 'LONG'."""
    if i + 1 >= len(lines):
        return name
    seg = _seg0(lines[i + 1])
    if name.count("(") > name.count(")") and seg and ":" not in seg[:6]:
        return name + " " + seg
    if (name.upper() == name and seg and len(seg) < 45 and ":" not in seg and not re.search(r"\d", seg)
            and seg.upper() == seg and not _NOTNAME.search(seg) and not _ENG.search(seg)
            and not re.match(r"(NGƯỜI|STT|\()", seg)):
        return name + " " + seg
    return name


def find_seller_name(lines, idx):
    n = len(lines)
    # 1) nhãn rõ ràng ("Đơn vị bán hàng (Seller): ...") quanh dòng MST
    for pat, lo, hi in ((_SELL_STRONG, idx - 12, idx + 12), (_SELL_WEAK, idx - 12, idx + 2)):
        for i in sorted(range(max(0, lo), min(n, hi + 1)), key=lambda k: (abs(k - idx), k)):
            if PROVIDER.search(lines[i]):
                continue
            m = pat.search(lines[i])
            if not m:
                continue
            v, at = _seg0(m.group(1)), i
            if not v and i + 1 < n:
                v, at = _seg0(lines[i + 1]), i + 1
            if v and len(v) > 3 and not _NOTNAME.search(v):
                return _cont(lines, at, v)
    # 2) khối tiêu đề phía trên dòng MST: lấy dòng có từ khóa doanh nghiệp trên cùng
    cands = []
    for j in range(idx, max(-1, idx - 9), -1):
        if PROVIDER.search(lines[j]):
            continue
        for seg in re.split(r"\s{3,}", lines[j].strip()):
            if _KW.search(seg) and not _NOTNAME.search(seg):
                cands.append((j, seg.strip()))
                break
    if not cands:
        return ""
    main = [c for c in cands if not re.match(r"Chi nhánh", c[1], re.I)] or cands
    j, name = max(main, key=lambda c: c[0])
    name = _cont(lines, j, name)
    for k in range(j + 1, idx):                     # "Chi nhánh ... : XYZ" ngay dưới tên chính
        m = re.match(r"Chi nhánh[^:\n]*:\s*(.+)", lines[k].strip(), re.I)
        if m:
            name += " - " + _seg0(m.group(1))
            break
    return name


def find_buyer_name(lines, idx):
    for i in range(idx, max(-1, idx - 7), -1):
        m = _BUY_LBL.search(lines[i])
        if m:
            v = _seg0(m.group(1))
            if v and len(v) > 3 and not _NOTNAME.search(v):
                return v
    return ""


# ----------------------------------------------------------------------------
# 3. SỐ TIỀN
# ----------------------------------------------------------------------------
_TOK = re.compile(r"(?<![\d.,/-])(\d{1,3}(?:[.,]\d{3})+|\d+)(?![\d]|[.,]\d)")
_DEC = re.compile(r"(?<![\d.,])(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2})(?![\d])")
_NOISE = re.compile(r"Điện thoại|Phone|\bTel\b|Số tài khoản|Account|Acc No|A/C|Mã tra cứu|Mã số bí mật|MST|Mã của|"
                    r"Mã số thuế|Tax [Cc]ode|STK|Tra cứu|tra cứu|Invoice code|Verification|Fax|Email|Số tham chiếu|"
                    r"bảng kê số|hợp đồng|Ngày|tháng|Số hóa đơn|Mã CQT|Mã khách|Số thuê bao|Số \(|Ký hiệu")
_KEEP = re.compile(r"Cộng|Tổng|Total|CỘNG|TỔNG")


def _vnd(s):
    return float(re.sub(r"[.,]", "", s))


def _int_tokens(t):
    out = []
    for ln in t.splitlines():
        if _NOISE.search(ln) and not _KEEP.search(ln):
            continue
        for m in _TOK.finditer(ln):
            out.append(_vnd(m.group(1)))
    return out


def find_triple(t, minv=100):
    """(tổng, chưa thuế, thuế, thuế suất|None) - bộ ba a + b = c có b ≈ 5/8/10% a; nếu không có thì b ≤ 10% a."""
    S = _int_tokens(t)
    st, U = set(S), sorted(set(S))
    c1, c2 = [], []
    for a in U:
        if a < minv:
            continue
        for c in U:
            if c <= a:
                continue
            b = c - a
            if b not in st:
                continue
            ok = [r for r in RATES if abs(b - a * r) <= max(3, a * 0.0006)]
            if ok:
                c1.append((c, a, b, ok[0]))
            elif b / a <= 0.1015:
                c2.append((c, a, b, None))
    if c1:
        best = max(c1)
        rates = {x[3] for x in c1 if x[0] >= best[0] * 0.2}
        if len(rates) > 1:                       # hóa đơn nhiều mức thuế: tìm dòng tổng = tổng các mức
            per = {}
            for c, a, b, r in c1:
                if r not in per or c > per[r][0]:
                    per[r] = (c, a, b, r)
            sa = sum(x[1] for x in per.values())
            sb = sum(x[2] for x in per.values())
            sc = sum(x[0] for x in per.values())
            if sa in st and sb in st and sc in st:
                return (sc, sa, sb, "multi")
        return best
    if c2:
        return max(c2)
    return None


def find_foreign(t):
    """(mã tiền, tỷ giá) nếu hóa đơn lập bằng ngoại tệ."""
    m = re.search(r"(?:Payment currency|Đồng tiền thanh toán|Loại tiền|Đơn vị tiền tệ)[^:\n]*:[ \t]*([A-Za-z]{3})\b", t)
    if not m or m.group(1).upper() == "VND":
        return None, None
    cur = m.group(1).upper()
    r = re.search(r"(?:Tỷ giá|Tỉ giá|Exchange rate|Rate)[^:\n]*:[ \t]*([\d.,]+)", t)
    fx = None
    if r:
        s = r.group(1).strip(".,")
        fx = float(re.sub(r"[.,]", "", s)) if re.fullmatch(r"\d{1,3}([.,]\d{3})+", s) else float(s.replace(",", "."))
    return cur, fx


def find_triple_foreign(t):
    S = []
    for ln in t.splitlines():
        if _NOISE.search(ln) and not _KEEP.search(ln):
            continue
        S += [float(m.group(1).replace(".", "").replace(",", ".")) for m in _DEC.finditer(ln)]
    best = None
    for a in set(S):
        for c in set(S):
            if not c > a > 0:
                continue
            b = round(c - a, 2)
            if not any(abs(x - b) < 0.011 for x in S):
                continue
            if any(abs(b - a * r) < 0.02 for r in RATES):
                if best is None or c > best[0]:
                    best = (c, a, b)
    return best


# --- số tiền bằng chữ ---------------------------------------------------------
_D = {"không": 0, "một": 1, "mốt": 1, "hai": 2, "ba": 3, "bốn": 4, "tư": 4, "năm": 5, "lăm": 5, "nhăm": 5,
      "sáu": 6, "bảy": 7, "bẩy": 7, "tám": 8, "chín": 9}
_SC = {"nghìn": 1000, "ngàn": 1000, "triệu": 10 ** 6, "tỷ": 10 ** 9, "tỉ": 10 ** 9}
_VOC = set(_D) | set(_SC) | {"trăm", "mươi", "mười", "linh", "lẻ", "lẽ", "đồng", "chẵn", "rưỡi", "và"}


def words_to_int(s):
    toks = [w for w in re.split(r"[\s,./;]+", s.lower()) if w]
    total = g = pend = 0
    for w in toks:
        if w in ("đồng", "chẵn"):
            break
        if w in _D:
            pend = _D[w]
        elif w == "trăm":
            g += pend * 100
            pend = 0
        elif w == "mươi":
            g += (pend or 1) * 10
            pend = 0
        elif w == "mười":
            g += 10
            pend = 0
        elif w in _SC:
            g += pend
            total += g * _SC[w]
            g = pend = 0
        elif w in ("linh", "lẻ", "lẽ", "và"):
            continue
        else:
            return None
    return total + g + pend


def find_words_total(lines):
    for i, ln in enumerate(lines):
        m = re.search(r"(?:Số tiền viết bằng chữ|Tổng số tiền viết bằng chữ|Tổng tiền bằng chữ|"
                      r"Số tiền bằng chữ|SỐ TIỀN VIẾT BẰNG CHỮ)[^:\n]*:[ \t]*(.*)", ln, re.I)
        if m:
            s = m.group(1)
            if not s.strip() and i + 1 < len(lines):
                s = lines[i + 1]
            elif i + 1 < len(lines):
                nxt = lines[i + 1].strip()
                if nxt and all(w in _VOC for w in re.split(r"[\s,./;]+", nxt.lower()) if w):
                    s += " " + nxt
            if re.search(r"đồng", s, re.I) or re.search(r"[a-zà-ỹ]", s):
                if re.search(r"đô la|USD|cents", s, re.I):
                    return None
                return words_to_int(s)
    return None


# ----------------------------------------------------------------------------
# 4. TRƯỜNG KHÁC
# ----------------------------------------------------------------------------
def find_serial(t):
    m = re.search(r"Ký hiệu[^:\n]{0,40}:[ \t]*([A-Z0-9]{5,8})\b", t) or re.search(r"\b([12][CK]\d{2}[A-Z]{3})\b", t)
    if not m:
        return None
    s = m.group(1)
    return "1" + s if re.fullmatch(r"[CK]\d{2}[A-Z]{3}", s) else s


_NO = re.compile(r"(?:Số hóa đơn|Số/Inv\.?\s?No|Invoice No|Inv\.?\s?No|Số)\s*\.?\s*(?:\([^)]*\))?\s*\.?\s*:\s*(\d{1,10})\b")


def find_no(t):
    L = t.splitlines()
    for ln in L:
        if re.search(r"bảng kê|Mã khách|Số thuê bao", ln):
            continue
        m = _NO.search(ln)
        if m:
            return m.group(1)
    for i, ln in enumerate(L):                       # nhãn "Số (No):" trống, số nằm ở dòng liền kề
        if re.search(r"(?:^|\s)Số\s*(?:\([^)]*\))?\s*:\s*$", ln):
            for k in (i - 1, i + 1):
                if 0 <= k < len(L):
                    m = re.search(r"(?:^|\s)(\d{1,10})\s*$", L[k])
                    if m and not re.search(r"Ký hiệu|Serial|Ngày|Date|Mã", L[k]):
                        return m.group(1)
    return None


def find_date(t):
    m = re.search(r"Ngày[^\d\n]{0,25}(\d{1,2})[^\d\n]{0,25}tháng[^\d\n]{0,25}(\d{1,2})[^\d\n]{0,25}năm[^\d\n]{0,25}(\d{4})(?!\d)",
                  t, re.I)
    if not m:                                         # năm nằm ở dòng dưới: "(Day) (month) (year) 2026"
        m2 = re.search(r"Ngày[^\d\n]{0,25}(\d{1,2})[^\d\n]{0,25}tháng[^\d\n]{0,25}(\d{1,2})[^\d\n]{0,25}năm[^\n]*\n([^\n]*\n)?",
                       t, re.I)
        if m2:
            y = re.search(r"(?<!\d)(20\d{2})(?!\d)", m2.group(0)[m2.group(0).index("năm"):]) if "năm" in m2.group(0) else None
            if y:
                try:
                    return date(int(y.group(1)), int(m2.group(2)), int(m2.group(1)))
                except ValueError:
                    return None
    if not m:
        m = re.search(r"Ngày(?: lập| mua|\s*\(?[Dd]ate\)?)?\s*:?\s*(\d{1,2})/(\d{1,2})/(\d{4})", t)
    if not m:
        return None
    try:
        return date(int(m.group(3)), int(m.group(2)), int(m.group(1)))
    except ValueError:
        return None


_HDR = re.compile(r"\(No\.?\)|\(Description|\(1\)|A\s+B\s+C|^\s*STT\b|\(Unit|6=4|\(Quantity|Name of|\(NO\)|\(KIND|"
                  r"^\s*[a-c]\s+[a-c]\s|^\s*\d(\s+\d){2,}\s*$|^\s*\d\s+\d\s+\d|^\s*\(?(Amount|VAT|Total|Product)", re.I)
_STOP = re.compile(r"Cộng|Tổng|Thuế suất|Total|Số tiền viết|Mã của|Tiền thuế|Thuế GTGT|CỘNG|TỔNG|SỐ TIỀN")
_BAD = re.compile(r"^(tính|phần|cont|đơn vị tính|đơn vị|tháng \d+/\d+|số|lượng|thuế|suất|\(unit\)|chai|cái|rate\)|gtgt|"
                  r"chất|hàng|đặc trưng|tính lượng|hàng hóa|hóa,|dịch vụ|\(.*|[^()]*\)|.*:|[A-Z0-9]{8,})$")


def find_items(t):
    """Trích 1-2 mặt hàng đầu tiên (chỉ để tham khảo)."""
    L = t.splitlines()
    st = None
    for i, l in enumerate(L):
        if re.search(r"tên hàng|description of goods|dịch vụ sử dụng|diễn giải|nội dung dịch vụ|tên dịch vụ", l, re.I):
            st = i
            break
    if st is None:
        return ""
    out, first = [], True
    for l in L[st + 1:st + 45]:
        if _STOP.search(l):
            if out:
                break
            continue                                   # dòng tiêu đề chứa "Total/Cộng": bỏ qua, chưa gặp hàng
        s = l.strip()
        if not s or _HDR.search(l):
            continue
        m = re.match(r"^(\d{1,2})\s+(.*)", s)
        body = m.group(2) if m else s
        seg = re.split(r"\s{3,}", body)[0].strip()
        if not seg or re.fullmatch(r"[\d.,%\s()/-]+", seg) or len(seg) <= 3 or _BAD.match(seg):
            continue
        if first or m:
            out.append(seg)
            first = False
        if len(out) >= 2:
            break
    return "; ".join(out)[:140]


def find_pay(t):
    m = re.search(r"(?:Hình thức thanh toán|Phương thức thanh toán|Payment method|HTTT|Pay\. method|Method of payment)"
                  r"[^:\n]*:[ \t]*([^\n]*?)(?:\s{3,}|$)", t)
    return m.group(1).strip() if m else ""


def find_ratelabel(t):
    m = re.search(r"Thuế suất[^\n]{0,40}?(KKKNT|KCT|KHÔNG CHỊU THUẾ)", t, re.I) or \
        re.search(r"\((KKKNT|KCT)\)", t)
    return m.group(1).upper().replace(" ", "") if m else None


# ----------------------------------------------------------------------------
# 5. PHÂN TÍCH 1 FILE
# ----------------------------------------------------------------------------
def parse_invoice(fp):
    """Trả về dict: status = ok | scan | skip | error."""
    name = os.path.basename(fp)
    t, npages = read_text(fp)
    d = dict(file=name, pages=npages)
    if len(t.strip()) < 80:
        d.update(status="scan", reason="File scan/ảnh, không có lớp chữ - cần nhập tay hoặc OCR")
        return d
    up = re.sub(r"\s+", " ", t.upper())
    head = up[:900]
    if "BIÊN BẢN" in head and re.search(r"ĐIỀU CHỈNH|THAY THẾ|HỦY", head):
        d.update(status="skip", loai="Biên bản điều chỉnh/thay thế/hủy hóa đơn",
                 reason="Không phải hóa đơn - chứng từ đi kèm hóa đơn điều chỉnh/thay thế")
        return d
    if not ("HÓA ĐƠN" in up or "HOÁ ĐƠN" in up or "VAT INVOICE" in up):
        d.update(status="skip", loai="Chứng từ khác", reason="Không nhận diện là hóa đơn GTGT")
        return d
    L = t.splitlines()
    ms = find_msts(L)
    d["msts"] = [m for _, m in ms]
    d["mst_idx"] = ms
    d["serial"], d["no"], d["date"] = find_serial(t), find_no(t), find_date(t)
    d["item"], d["pay"] = find_items(t), find_pay(t)
    d["adjust"] = bool(re.search(r"[Đđ]iều chỉnh (?:cho|tăng|giảm)|[Tt]hay thế cho|Adjust", t))
    d["lines"] = L
    d["words"] = find_words_total(L)
    cur, fx = find_foreign(t)
    d["cur"], d["fx"], d["note"] = cur or "VND", fx, []
    label = find_ratelabel(t)
    d["ratelabel"] = label
    d["sub"] = d["vat"] = d["tot"] = None
    d["rate"] = None
    if cur:
        tr = find_triple_foreign(t)
        d["usd"] = tr
        if tr and fx:
            c, a, b = tr
            d["sub"], d["vat"] = round(a * fx), round(b * fx)
            d["tot"] = d["sub"] + d["vat"]
            d["rate"] = "10%" if abs(b - a * 0.1) < 0.02 else "8%"
            d["note"].append(f"HĐ ngoại tệ: {a:,.2f} + thuế {b:,.2f} = {c:,.2f} {cur}; tỷ giá trên HĐ {fx:,.0f} → quy đổi VND")
        else:
            d["problem"] = "Hóa đơn ngoại tệ nhưng không đọc được số tiền hoặc tỷ giá"
    else:
        tr = find_triple(t)
        if tr:
            c, a, b, r = tr
            d["sub"], d["vat"], d["tot"] = a, b, c
            if r == "multi":
                d["rate"] = "Nhiều mức"
                d["note"].append("Hóa đơn nhiều mức thuế suất - cần tách theo từng mức khi kê khai")
            elif r:
                d["rate"] = "%d%%" % round(r * 100)
            else:
                d["rate"] = ("%.2f%%" % (b / a * 100)).replace(".", ",").replace(",00", "")
                d["note"].append("Thuế suất không phải 5/8/10% - cần kế toán xác nhận cách kê khai")
        elif label in ("KCT", "KKKNT") or re.search(r"không chịu thuế", t, re.I):
            toks = []
            for ln in L:
                if re.search(r"Cộng tiền hàng|Tổng (?:cộng )?(?:số )?tiền thanh toán|Tổng tiền chưa thuế|Cộng tiền dịch vụ", ln, re.I):
                    toks += [_vnd(m.group(1)) for m in _TOK.finditer(ln) if _vnd(m.group(1)) >= 100]
            amt = max(toks) if toks else d["words"]
            if amt:
                d["sub"] = d["tot"] = amt
                d["vat"] = 0
                d["rate"] = label or "KCT"
                if not toks:
                    d["note"].append("Số tiền lấy theo số tiền bằng chữ vì cột số tiền không đọc được")
        elif d["words"] and label:
            d["sub"] = d["tot"] = d["words"]
            d["vat"] = 0
            d["rate"] = label
            d["note"].append("Số tiền lấy theo số tiền bằng chữ vì cột số tiền không đọc được")
        if d["tot"] is None:
            d["problem"] = "Không xác định được bộ số chưa thuế / thuế / tổng"
    # đối chiếu số tiền bằng chữ
    if d["tot"] is not None and not cur and d["words"] is not None and d["words"] != d["tot"]:
        d["note"].append(f"LỆCH số tiền bằng chữ ({d['words']:,.0f}) so với tổng đọc được ({d['tot']:,.0f}) - kiểm tra lại")
        d["mismatch"] = True
    if d["adjust"]:
        d["note"].append("Hóa đơn điều chỉnh/thay thế - kiểm tra hóa đơn gốc, dấu (+/−) của số tiền")
    d["status"] = "ok"
    return d


# ----------------------------------------------------------------------------
# 6. GÁN CHIỀU MUA/BÁN
# ----------------------------------------------------------------------------
def _p10(m):
    return (m or "")[:10]


def detect_self_mst(docs):
    c = Counter()
    for d in docs:
        if d.get("status") == "ok":
            for m in {_p10(x) for x in d["msts"]}:
                c[m] += 1
    return c.most_common(1)[0][0] if c else ""


def assign(d, self_mst, kind):
    """Điền d['dir'] = mua|ban, d['cp_mst'], d['cp_name'] (đối tác)."""
    ms, idx = d["msts"], d["mst_idx"]
    s10 = _p10(self_mst)
    pos = [k for k, m in enumerate(ms) if _p10(m) == s10]
    if not pos:
        d["dir"] = None
        d["why"] = f"Không thấy MST doanh nghiệp ({self_mst}) trên hóa đơn"
        return
    others = [(k, m) for k, m in enumerate(ms) if _p10(m) != s10]
    if kind in ("mua", "ban"):
        direction = kind
    elif others:
        direction = "ban" if pos[0] < others[0][0] else "mua"
    else:
        d["dir"] = None
        d["why"] = "Chỉ có 1 MST trên hóa đơn - không xác định được mua vào hay bán ra (chọn chiều thủ công)"
        return
    d["dir"] = direction
    if others:
        k, m = others[0]
        d["cp_mst"] = m
        line = idx[k][0]
        d["cp_name"] = find_seller_name(d["lines"], line) if direction == "mua" else find_buyer_name(d["lines"], line)
    else:
        d["cp_mst"], d["cp_name"] = "", ""


# ----------------------------------------------------------------------------
# 7. EXCEL
# ----------------------------------------------------------------------------
AR = "Arial"
_F = Font(name=AR, size=10)
_FB = Font(name=AR, size=10, bold=True)
_FH = Font(name=AR, size=10, bold=True, color="FFFFFF")
_HF = PatternFill("solid", fgColor="1F4E78")
_YF = PatternFill("solid", fgColor="FFF2CC")
_GF = PatternFill("solid", fgColor="D9E1F2")
_TH = Side(style="thin", color="999999")
_BD = Border(left=_TH, right=_TH, top=_TH, bottom=_TH)
_NUM = "#,##0;(#,##0);-"


def _grp(r):
    return {"8%": "Thuế suất 8%", "10%": "Thuế suất 10%", "5%": "Thuế suất 5%", "0%": "Thuế suất 0%",
            "KCT": "KCT - không chịu thuế GTGT", "KKKNT": "KKKNT - không kê khai, tính nộp thuế",
            "Nhiều mức": "Nhiều mức thuế suất"}.get(r, "Thuế suất khác (%s)" % r)


def _rate_num(r):
    if r in ("8%", "10%", "5%", "0%"):
        return int(r[:-1]) / 100
    if r in ("KCT", "KKKNT", "Nhiều mức", None):
        return 0
    try:
        return float(r.replace("%", "").replace(",", ".")) / 100
    except ValueError:
        return 0


def _hdr(ws, row, cols):
    for i, c in enumerate(cols, 1):
        a = ws.cell(row, i, c)
        a.font, a.fill, a.border = _FH, _HF, _BD
        a.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
    ws.row_dimensions[row].height = 32


def _sheet_ke(wb, title, heading, rows, who, self_name, self_mst, first=False):
    ws = wb.active if first else wb.create_sheet()
    ws.title = title
    ws["A1"] = heading
    ws["A1"].font = Font(name=AR, size=13, bold=True)
    kyvals = sorted({(r["date"].month, r["date"].year) for r in rows}) if rows else []
    ky = ", ".join("T%02d/%d" % k for k in kyvals) or "-"
    ws["A2"] = f"Kỳ: {ky}   |   Người nộp thuế: {self_name or '(chưa rõ tên)'}   |   MST: {self_mst}"
    ws["A2"].font = _F
    ws["A3"] = ("Đơn vị: đồng Việt Nam. Dữ liệu trích tự động từ file PDF hóa đơn điện tử; hóa đơn ngoại tệ đã quy đổi "
                "theo tỷ giá ghi trên hóa đơn. Số hóa đơn ghi như trên chứng từ.")
    ws["A3"].font = Font(name=AR, size=9, italic=True)
    cols = ["STT", "Mẫu số", "Ký hiệu hóa đơn", "Số hóa đơn", "Ngày hóa đơn", f"Tên {who}", f"MST {who}",
            "Mặt hàng / dịch vụ (trích)", "Doanh số chưa có thuế", "Thuế suất", "Thuế GTGT", "Tổng thanh toán",
            "Nhóm thuế", "Hình thức thanh toán", "Ghi chú", "File nguồn"]
    HR = 5
    _hdr(ws, HR, cols)
    r0 = HR + 1
    for i, x in enumerate(rows):
        r = r0 + i
        s = x["serial"] or ""
        vals = [i + 1, s[:1], s[1:], x["no"], x["date"], x["cp_name"], x["cp_mst"], x["item"], x["sub"],
                _rate_num(x["rate"]), x["vat"], x["tot"], _grp(x["rate"]), x["pay"], "; ".join(x["note"]), x["file"]]
        for c, v in enumerate(vals, 1):
            a = ws.cell(r, c, v)
            a.font, a.border = _F, _BD
        ws.cell(r, 4).number_format = "@"
        ws.cell(r, 5).number_format = "dd/mm/yyyy"
        for c in (9, 11, 12):
            ws.cell(r, c).number_format = _NUM
        ws.cell(r, 10).number_format = "0.##%"
        ws.cell(r, 2).alignment = ws.cell(r, 3).alignment = Alignment(horizontal="center")
        ws.cell(r, 8).alignment = Alignment(wrap_text=True, vertical="top")
        if x["note"]:
            ws.cell(r, 15).fill = _YF
    rl = r0 + max(len(rows), 1) - 1
    tr = rl + 1
    ws.cell(tr, 6, "TỔNG CỘNG")
    for c in (9, 11, 12):
        ws.cell(tr, c, f"=SUBTOTAL(9,{CL(c)}{r0}:{CL(c)}{rl})").number_format = _NUM
    for c in range(1, 17):
        a = ws.cell(tr, c)
        a.font, a.fill, a.border = _FB, _GF, _BD
    for c, w in zip(range(1, 17), [6, 7, 12, 11, 12, 44, 15, 48, 17, 9, 15, 17, 26, 16, 50, 34]):
        ws.column_dimensions[CL(c)].width = w
    ws.freeze_panes = ws.cell(r0, 7)
    ws.auto_filter.ref = f"A{HR}:P{rl}"
    return ws, r0, rl, tr


def _flag_rows(rows, kind):
    """Danh sách (hóa đơn, nhóm, nội dung) cần kế toán rà soát."""
    out = []
    for x in rows:
        if x["cur"] != "VND":
            out.append((x, "Hóa đơn ngoại tệ", f"Đã quy đổi VND theo tỷ giá ghi trên hóa đơn ({x['fx']:,.0f}); đối chiếu giấy báo nợ/sao kê và cách làm tròn."))
        if x["rate"] in ("KCT", "KKKNT"):
            out.append((x, "Không chịu thuế / không kê khai thuế", f"Thuế suất {x['rate']} - không có thuế GTGT; kiểm tra cách kê khai."))
        elif x["rate"] not in ("8%", "10%", "5%", "0%"):
            out.append((x, "Thuế suất khác", f"Thuế suất {x['rate']} - cần xác nhận cách kê khai."))
        if kind == "mua" and re.search(r"nhà hàng|pizza|restaurant|coffee|cafe|buffet|sashimi|quán ăn|takahiro|lẩu|nướng",
                                       (x["cp_name"] + " " + x["item"]), re.I):
            out.append((x, "Chi phí ăn uống", "Hóa đơn ăn uống - kiểm tra mục đích và điều kiện khấu trừ / chi phí được trừ."))
        pay = (x["pay"] or "").lower()
        if x["tot"] >= CASH_LIMIT and re.search(r"\btm\b|tiền mặt", pay) and not re.search(r"\bck\b|chuyển khoản", pay):
            out.append((x, "Thanh toán tiền mặt từ 5 triệu", f"Hình thức thanh toán trên hóa đơn: {x['pay']} - cần chứng từ thanh toán không dùng tiền mặt."))
        if x.get("mismatch"):
            out.append((x, "Lệch số tiền bằng chữ", "; ".join(n for n in x["note"] if n.startswith("LỆCH"))))
        if x.get("adjust"):
            out.append((x, "Hóa đơn điều chỉnh/thay thế", "Kiểm tra hóa đơn gốc và dấu (+/−) của số tiền."))
        if not x["cp_name"]:
            out.append((x, "Thiếu tên đối tác", "Không đọc được tên - điền tay trên bảng kê."))
        if not x["serial"] or not x["no"]:
            out.append((x, "Thiếu ký hiệu/số hóa đơn", "Điền tay trên bảng kê."))
    return out


def build_ke(mua, ban, review, skipped, self_mst, self_name, out):
    wb = Workbook()
    _, m0, ml, mt = _sheet_ke(wb, "Bảng kê mua vào", "BẢNG KÊ HÓA ĐƠN, CHỨNG TỪ HÀNG HÓA, DỊCH VỤ MUA VÀO",
                              mua, "người bán", self_name, self_mst, first=True)
    _, b0, bl, bt = _sheet_ke(wb, "Bảng kê bán ra", "BẢNG KÊ HÓA ĐƠN, CHỨNG TỪ HÀNG HÓA, DỊCH VỤ BÁN RA",
                              ban, "người mua", self_name, self_mst)
    # --- tổng hợp
    w2 = wb.create_sheet("Tổng hợp", 2)
    w2["A1"] = "TỔNG HỢP HÓA ĐƠN THEO THUẾ SUẤT"
    w2["A1"].font = Font(name=AR, size=13, bold=True)
    row = 3
    for title, sh, r0, rl, tr, rows in (("MUA VÀO (thuế GTGT đầu vào)", "Bảng kê mua vào", m0, ml, mt, mua),
                                        ("BÁN RA (thuế GTGT đầu ra)", "Bảng kê bán ra", b0, bl, bt, ban)):
        w2.cell(row, 1, title).font = _FB
        row += 1
        _hdr(w2, row, ["Nhóm thuế", "Số hóa đơn", "Doanh số chưa thuế", "Thuế GTGT", "Tổng thanh toán"])
        row += 1
        S = f"'{sh}'!"
        rng = lambda c: f"{S}${c}${r0}:${c}${rl}"
        groups = ["Thuế suất 8%", "Thuế suất 10%"] + sorted({_grp(x["rate"]) for x in rows} - {"Thuế suất 8%", "Thuế suất 10%"})
        g0 = row
        for g in groups:
            w2.cell(row, 1, g)
            w2.cell(row, 2, f'=COUNTIF({rng("M")},A{row})')
            for c, col in ((3, "I"), (4, "K"), (5, "L")):
                w2.cell(row, c, f'=SUMIF({rng("M")},A{row},{rng(col)})').number_format = _NUM
            for c in range(1, 6):
                w2.cell(row, c).font, w2.cell(row, c).border = _F, _BD
            row += 1
        w2.cell(row, 1, "TỔNG CỘNG")
        for c in range(2, 6):
            w2.cell(row, c, f"=SUM({CL(c)}{g0}:{CL(c)}{row - 1})")
            if c > 2:
                w2.cell(row, c).number_format = _NUM
        for c in range(1, 6):
            w2.cell(row, c).font, w2.cell(row, c).fill, w2.cell(row, c).border = _FB, _GF, _BD
        tot_row = row
        row += 1
        w2.cell(row, 1, "Đối chiếu với bảng kê chi tiết (phải bằng 0)").font = _F
        w2.cell(row, 2, f"=B{tot_row}-COUNTA({rng('D')})")
        w2.cell(row, 3, f"=C{tot_row}-{S}I{tr}").number_format = _NUM
        w2.cell(row, 4, f"=D{tot_row}-{S}K{tr}").number_format = _NUM
        w2.cell(row, 5, f"=E{tot_row}-C{tot_row}-D{tot_row}").number_format = _NUM
        for c in range(1, 6):
            w2.cell(row, c).font = _F
        row += 3
    w2.cell(row, 1, "Số liệu là tổng theo hóa đơn; việc hóa đơn nào đủ điều kiện khấu trừ / chi phí được trừ cần kế toán thuế "
                    "soát xét (xem sheet «Cần rà soát»).").font = Font(name=AR, size=9, italic=True)
    for c, w in zip("ABCDE", [44, 14, 20, 18, 20]):
        w2.column_dimensions[c].width = w
    # --- cần rà soát
    w4 = wb.create_sheet("Cần rà soát")
    w4["A1"] = "DANH SÁCH CẦN KẾ TOÁN RÀ SOÁT"
    w4["A1"].font = Font(name=AR, size=13, bold=True)
    _hdr(w4, 3, ["STT", "Nhóm", "Chiều", "Số hóa đơn", "Đối tác", "File nguồn", "Vấn đề / lưu ý"])
    n = 0
    items = [(x, g, v, "Mua vào") for x, g, v in _flag_rows(mua, "mua")] + \
            [(x, g, v, "Bán ra") for x, g, v in _flag_rows(ban, "ban")]
    for x, g, v, ch in items:
        n += 1
        for c, val in enumerate([n, g, ch, x["no"], x["cp_name"], x["file"], v], 1):
            a = w4.cell(3 + n, c, val)
            a.font, a.border, a.alignment = _F, _BD, Alignment(wrap_text=True, vertical="top")
    for d in review:                        # file không đưa được vào bảng kê vì không đọc/không xác định
        n += 1
        for c, val in enumerate([n, d["group"], "?", d.get("no") or "", d.get("who") or "", d["file"], d["reason"]], 1):
            a = w4.cell(3 + n, c, val)
            a.font, a.border, a.alignment = _F, _BD, Alignment(wrap_text=True, vertical="top")
            a.fill = _YF
    for c, w in zip("ABCDEFG", [6, 34, 10, 12, 44, 36, 80]):
        w4.column_dimensions[c].width = w
    # --- không đưa vào
    w5 = wb.create_sheet("Không đưa vào bảng kê")
    w5["A1"] = "FILE KHÔNG ĐƯA VÀO BẢNG KÊ"
    w5["A1"].font = Font(name=AR, size=13, bold=True)
    _hdr(w5, 3, ["STT", "File", "Loại chứng từ", "Lý do"])
    for i, s in enumerate(skipped, 1):
        for c, val in enumerate([i, s["file"], s["loai"], s["reason"]], 1):
            a = w5.cell(3 + i, c, val)
            a.font, a.border, a.alignment = _F, _BD, Alignment(wrap_text=True, vertical="top")
    for c, w in zip("ABCD", [6, 44, 44, 90]):
        w5.column_dimensions[c].width = w
    wb.save(out)


# ----------------------------------------------------------------------------
# 8. XỬ LÝ CHÍNH
# ----------------------------------------------------------------------------
def process(pdfs, out, mst="", kind="auto", log=print, progress=None):
    """pdfs: danh sách đường dẫn PDF. mst: MST doanh nghiệp ('' = tự nhận diện). kind: auto | mua | ban."""
    docs = []
    for i, fp in enumerate(pdfs, 1):
        try:
            docs.append(parse_invoice(fp))
        except Exception as e:                           # noqa
            docs.append(dict(file=os.path.basename(fp), status="error", reason=f"Lỗi đọc file: {e}"))
        if progress:
            progress(i, len(pdfs))
    mst = re.sub(r"\D", "", mst or "")
    auto = not mst
    if auto:
        mst = detect_self_mst(docs)
        if not mst:
            raise RuntimeError("Không tìm thấy MST nào trên các hóa đơn.")
        log(f"Tự nhận diện MST doanh nghiệp: {mst} (xuất hiện nhiều nhất). Nếu sai, hãy nhập MST thủ công.")
    mst = mst[:10]
    mua, ban, review, skipped, seen, dup = [], [], [], [], {}, 0
    for d in docs:
        st = d["status"]
        if st == "skip":
            skipped.append(dict(file=d["file"], loai=d["loai"], reason=d["reason"]))
            continue
        if st in ("scan", "error"):
            review.append(dict(file=d["file"], group="Không đọc được" if st == "error" else "File scan", reason=d["reason"]))
            continue
        assign(d, mst, kind)
        if d["dir"] is None:
            review.append(dict(file=d["file"], group="Không xác định chiều mua/bán", reason=d["why"], no=d["no"]))
            continue
        if d.get("problem") or not d["serial"] or not d["no"] or not d["date"]:
            if d["adjust"] and d["tot"] is None:
                skipped.append(dict(file=d["file"], loai="Hóa đơn điều chỉnh thông tin",
                                    reason="Hóa đơn điều chỉnh không có số tiền - không cộng vào bảng kê; giữ cùng hóa đơn gốc"))
            else:
                miss = d.get("problem") or "Thiếu ký hiệu/số/ngày hóa đơn"
                review.append(dict(file=d["file"], group="Không đọc đủ số liệu", reason=miss, no=d["no"], who=d.get("cp_name")))
            continue
        key = (d["dir"], _p10(d["cp_mst"]), d["serial"], int(d["no"]))
        if key in seen:
            dup += 1
            skipped.append(dict(file=d["file"], loai="File trùng lặp",
                                reason=f"Trùng hóa đơn {d['serial']} số {d['no']} - đã có trong file «{seen[key]}»; chỉ kê khai 1 lần"))
            continue
        seen[key] = d["file"]
        (mua if d["dir"] == "mua" else ban).append(d)
    for lst in (mua, ban):
        lst.sort(key=lambda x: (x["date"], x["serial"], int(x["no"])))
    # tên doanh nghiệp: tìm trên hóa đơn mua = người mua
    self_name = ""
    for d in mua[:30]:
        for k, m in enumerate(d["msts"]):
            if _p10(m) == mst:
                self_name = find_buyer_name(d["lines"], d["mst_idx"][k][0])
                break
        if self_name:
            break
    build_ke(mua, ban, review, skipped, mst, self_name, out)
    f = lambda lst, k: sum(x[k] for x in lst)
    log(f"MUA VÀO: {len(mua)} hóa đơn | chưa thuế {f(mua, 'sub'):,.0f} | thuế GTGT {f(mua, 'vat'):,.0f} | tổng {f(mua, 'tot'):,.0f}".replace(",", "."))
    log(f"BÁN RA : {len(ban)} hóa đơn | chưa thuế {f(ban, 'sub'):,.0f} | thuế GTGT {f(ban, 'vat'):,.0f} | tổng {f(ban, 'tot'):,.0f}".replace(",", "."))
    if dup:
        log(f"Đã loại {dup} file trùng hóa đơn.")
    if skipped:
        log(f"Không đưa vào bảng kê: {len(skipped)} file (xem sheet «Không đưa vào bảng kê»).")
    if review:
        log(f"!!! {len(review)} file KHÔNG đọc được / không xác định - cần xử lý tay (sheet «Cần rà soát»):")
        for r in review:
            log(f"    - {r['file']}: {r['reason']}")
    log(f"Đã lưu: {out}")
    return len(mua) + len(ban)
