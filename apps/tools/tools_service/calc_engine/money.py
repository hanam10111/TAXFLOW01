# -*- coding: utf-8 -*-
import datetime
import json
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation, localcontext

MAX = Decimal("1e15")        # chặn số vô lý (1.000 nghìn tỷ đồng)


class InputError(ValueError):
    pass


def D(v, name, lo=Decimal(0), hi=MAX, required=True):
    """Chuyển đầu vào (số hoặc chuỗi số) sang Decimal. KHÔNG nhận bool/NaN/Infinity; chuyển qua chuỗi để tránh sai số nhị phân của float."""
    if v is None or v == "":
        if required:
            raise InputError(f"Thiếu {name}")
        return Decimal(0)
    if isinstance(v, bool) or not isinstance(v, (int, float, str, Decimal)):
        raise InputError(f"{name} không phải số")
    try:
        if isinstance(v, float):
            if v != v or v in (float("inf"), float("-inf")):
                raise InputError(f"{name} không phải số hợp lệ")
            v = round(v, 4)            # triệt nhiễu nhị phân của số thực từ trình duyệt (vd. 0,1 × 1.000.000)
        x = Decimal(str(v).strip().replace(",", "")) if not isinstance(v, Decimal) else v
    except InvalidOperation:
        raise InputError(f"{name} không phải số hợp lệ")
    if not x.is_finite():
        raise InputError(f"{name} không phải số hợp lệ")
    if x < lo:
        raise InputError(f"{name} không được nhỏ hơn {fmt_num(lo)}")
    if x > hi:
        raise InputError(f"{name} vượt quá giới hạn cho phép")
    return x


def I(v, name, lo=0, hi=10 ** 6, required=True):
    x = D(v, name, Decimal(lo), Decimal(hi), required)
    if x != x.to_integral_value():
        raise InputError(f"{name} phải là số nguyên")
    return int(x)


def date_(v, name, required=True, default=None):
    if v in (None, ""):
        if default is not None:
            return default
        if required:
            raise InputError(f"Thiếu {name}")
        return None
    try:
        if not isinstance(v, str) or len(v) != 10:
            raise ValueError
        return datetime.date.fromisoformat(v)
    except ValueError:
        raise InputError(f"{name} phải có dạng YYYY-MM-DD")


def round_vnd(x):
    """Làm tròn đến 1 đồng, ROUND_HALF_UP. ĐÂY LÀ QUY ƯỚC CỦA PHẦN MỀM (không phải quy định pháp luật); công thức nào có quy định làm tròn riêng phải ghi trong giả định."""
    return x.quantize(Decimal(1), rounding=ROUND_HALF_UP)


def fmt_num(x):
    x = Decimal(x)
    return f"{x:,.0f}".replace(",", ".") if x == x.to_integral_value() else f"{x:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def vnd(x):
    return fmt_num(round_vnd(Decimal(x))) + " đồng"


def pct(r):
    return f"{(Decimal(r) * 100).normalize():f}".replace(".", ",") + "%"


def jsonable(o):
    """Decimal → số JSON hiển thị (int nếu nguyên, ngược lại float). Dữ liệu LƯU TRỮ dùng chuỗi (xem dumps_exact)."""
    if isinstance(o, Decimal):
        return int(o) if o == o.to_integral_value() else float(o)
    if isinstance(o, dict):
        return {k: jsonable(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [jsonable(v) for v in o]
    return o


def dumps_exact(o):
    def default(x):
        if isinstance(x, Decimal):
            return format(x, "f")
        if isinstance(x, (datetime.date, datetime.datetime)):
            return x.isoformat()
        raise TypeError(type(x))
    return json.dumps(o, ensure_ascii=False, sort_keys=True, default=default)


def with_precision(fn):
    def w(*a, **k):
        with localcontext() as c:
            c.prec = 40
            return fn(*a, **k)
    return w
