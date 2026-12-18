# -*- coding: utf-8 -*-
"""Đọc số tiền / ngày / tỷ lệ từ câu hỏi tiếng Việt. Bảo thủ: không chắc thì KHÔNG đoán (trả None để hỏi lại)."""
import datetime
import re
import unicodedata
from decimal import Decimal as Dc, InvalidOperation


def norm(s):
    s = unicodedata.normalize("NFD", (s or "").replace("đ", "d").replace("Đ", "D"))
    return "".join(c for c in s if unicodedata.category(c) != "Mn").lower()


UNIT = {"ty": Dc(10) ** 9, "ti": Dc(10) ** 9, "trieu": Dc(10) ** 6, "tr": Dc(10) ** 6, "nghin": Dc(1000), "ngan": Dc(1000), "k": Dc(1000), "dong": Dc(1), "vnd": Dc(1), "d": Dc(1)}
NUM = re.compile(r"(?<![\d.,/\-])(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)(?:\s*(ty|ti|trieu|tr|nghin|ngan|k|dong|vnd|d)(?![a-z]))?")
_THOUSANDS = re.compile(r"^\d{1,3}([.,]\d{3})+$")


def to_dec(tok):
    try:
        if _THOUSANDS.match(tok):
            return Dc(re.sub(r"[.,]", "", tok))
        return Dc(tok.replace(",", "."))
    except InvalidOperation:
        return None


def money_list(t):
    """Các khoản tiền trong chuỗi ĐÃ chuẩn hóa (norm): [(giá_trị_đồng, bắt_đầu, kết_thúc)]. Số trần < 1.000 không có đơn vị không phải tiền."""
    out = []
    for m in NUM.finditer(t):
        v = to_dec(m.group(1))
        if v is None:
            continue
        unit = m.group(2)
        if unit:
            v = v * UNIT[unit]
        elif v < 1000:
            continue
        if t[m.end():m.end() + 1] == "%" or t[m.end():m.end() + 2].strip().startswith("%"):
            continue
        out.append((v, m.start(), m.end()))
    return out


def money_after(t, kw_regex, window=40):
    """Khoản tiền đầu tiên nằm trong `window` ký tự sau từ khóa (regex trên chuỗi chuẩn hóa)."""
    for k in re.finditer(kw_regex, t):
        seg_end = k.end() + window
        for v, s, e in money_list(t):
            if k.end() <= s < seg_end:
                return v
    return None


def dates(t):
    """Các ngày dd/mm/yyyy hoặc 'ngày d tháng m năm yyyy': [(date, bắt_đầu)]."""
    out = []
    for m in re.finditer(r"(?<!\d)(\d{1,2})[/\-.](\d{1,2})[/\-.](20\d{2})(?!\d)", t):
        out.append((m.group(1), m.group(2), m.group(3), m.start()))
    for m in re.finditer(r"ngay\s+(\d{1,2})\s+thang\s+(\d{1,2})\s+nam\s+(20\d{2})", t):
        out.append((m.group(1), m.group(2), m.group(3), m.start()))
    res = []
    for d, mo, y, pos in out:
        try:
            res.append((datetime.date(int(y), int(mo), int(d)), pos))
        except ValueError:
            continue
    return sorted(res, key=lambda x: x[1])


def last_day(year, month):
    nxt = datetime.date(year + (month == 12), month % 12 + 1, 1)
    return nxt - datetime.timedelta(days=1)
