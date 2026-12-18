# -*- coding: utf-8 -*-
"""Kiểm soát đầu ra của AI: (1) con số, (2) đoạn trích nguyên văn, (3) nhãn nguồn [S#]."""
import re
from decimal import Decimal as Dc

from .text import to_dec, norm

_TOK = re.compile(r"(?<![\w/])(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)(?:\s*(tỷ|tỉ|triệu|nghìn|ngàn))?(?![\w])", re.I)
_MULT = {"tỷ": Dc(10) ** 9, "tỉ": Dc(10) ** 9, "triệu": Dc(10) ** 6, "nghìn": Dc(1000), "ngàn": Dc(1000)}


def numbers(text, with_units=True):
    """Tập giá trị số xuất hiện trong văn bản (đã chuẩn hóa dấu chấm/phẩy nghìn; có đơn vị 'triệu/tỷ' thì nhân lên)."""
    out = set()
    text = re.sub(r"\[S\d+\]", " ", text or "")
    for m in _TOK.finditer(text):
        v = to_dec(m.group(1))
        if v is None:
            continue
        out.add(v)
        if with_units and m.group(2):
            out.add(v * _MULT[m.group(2).lower()])
    return out


def foreign_numbers(answer, allowed_texts, small_ok=12):
    """Các con số trong câu trả lời KHÔNG xuất hiện trong bất kỳ văn bản cho phép nào (kết quả tính, nguồn, câu hỏi).
    Số nguyên ≤ small_ok được bỏ qua (số thứ tự bước/điều, tháng...)."""
    allowed = set()
    for t in allowed_texts:
        allowed |= numbers(t)
    bad = []
    text = re.sub(r"\[S\d+\]", " ", answer or "")
    for m in _TOK.finditer(text):
        v = to_dec(m.group(1))
        if v is None:
            continue
        cand = {v}
        if m.group(2):
            cand.add(v * _MULT[m.group(2).lower()])
        if any(c in allowed for c in cand):
            continue
        if v == v.to_integral_value() and v <= small_ok and not m.group(2):
            continue
        bad.append(m.group(0).strip())
    return list(dict.fromkeys(bad))


_Q = re.compile(r"[“\"«]([^”\"»]{30,500})[”\"»]")


def _k(s):
    return re.sub(r"\s+", " ", norm(s)).strip()


def unverified_quotes(answer, source_texts):
    """Đoạn trích trong ngoặc kép (≥ 30 ký tự) mà KHÔNG nằm nguyên văn trong nguồn nào."""
    keys = [_k(t) for t in source_texts]
    bad = []
    for m in _Q.finditer(answer or ""):
        q = _k(m.group(1))
        if q and not any(q in k for k in keys):
            bad.append(m.group(1).strip()[:120])
    return bad


def bad_labels(answer, n_sources):
    return sorted({int(x) for x in re.findall(r"\[S(\d+)\]", answer or "") if int(x) < 1 or int(x) > n_sources})
