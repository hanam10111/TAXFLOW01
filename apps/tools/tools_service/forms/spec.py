# -*- coding: utf-8 -*-
"""Đặc tả mẫu biểu (JSON), kiểm tra đặc tả, biểu thức an toàn (chỉ số học Decimal), chuẩn hóa/kiểm tra giá trị từng trường."""
import ast
import datetime
import re
from decimal import Decimal, InvalidOperation

from ..calc_engine.money import D, InputError, round_vnd

TYPES = ("text", "integer", "money", "decimal", "percent", "date", "enum")
SOURCES = ("manual", "calc", "computed")
KEY_RE = re.compile(r"^[a-z][a-z0-9_]{0,40}$")
TAG_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_\-]{0,60}$")
FUNCS = {"sum": lambda *a: sum(a, Decimal(0)), "min": min, "max": max, "abs": abs}


class SpecError(ValueError):
    pass


# ---------------------------------------------------------------- biểu thức an toàn
def _compile(expr):
    try:
        tree = ast.parse(expr.strip(), mode="eval")
    except SyntaxError:
        raise SpecError(f"Biểu thức không hợp lệ: {expr!r}")
    names = set()

    def check(n):
        if isinstance(n, ast.Expression):
            return check(n.body)
        if isinstance(n, ast.BinOp) and isinstance(n.op, (ast.Add, ast.Sub, ast.Mult, ast.Div)):
            return check(n.left), check(n.right)
        if isinstance(n, ast.UnaryOp) and isinstance(n.op, (ast.USub, ast.UAdd)):
            return check(n.operand)
        if isinstance(n, ast.Constant) and isinstance(n.value, (int, float)) and not isinstance(n.value, bool):
            return
        if isinstance(n, ast.Name):
            if n.id in FUNCS:
                raise SpecError(f"'{n.id}' là hàm, cần viết {n.id}(...)")
            names.add(n.id)
            return
        if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id in FUNCS and not n.keywords:
            for a in n.args:
                check(a)
            return
        if isinstance(n, ast.Compare):
            if not all(isinstance(o, (ast.Lt, ast.LtE, ast.Gt, ast.GtE, ast.Eq, ast.NotEq)) for o in n.ops):
                raise SpecError("Phép so sánh không được hỗ trợ")
            check(n.left)
            for c in n.comparators:
                check(c)
            return
        if isinstance(n, ast.BoolOp):
            for v in n.values:
                check(v)
            return
        raise SpecError(f"Biểu thức chứa thành phần không được phép: {type(n).__name__}")

    check(tree)
    return tree, names


def expr_names(expr):
    return _compile(expr)[1]


def evaluate(expr, env):
    """env: {tên: Decimal}. Không dùng eval(): duyệt cây đã kiểm tra."""
    tree, _ = _compile(expr)

    def ev(n):
        if isinstance(n, ast.Expression):
            return ev(n.body)
        if isinstance(n, ast.Constant):
            return Decimal(str(n.value))
        if isinstance(n, ast.Name):
            return env[n.id]
        if isinstance(n, ast.UnaryOp):
            v = ev(n.operand)
            return -v if isinstance(n.op, ast.USub) else v
        if isinstance(n, ast.BinOp):
            a, b = ev(n.left), ev(n.right)
            if isinstance(n.op, ast.Add):
                return a + b
            if isinstance(n.op, ast.Sub):
                return a - b
            if isinstance(n.op, ast.Mult):
                return a * b
            if b == 0:
                raise InputError("Chia cho 0 trong biểu thức")
            return a / b
        if isinstance(n, ast.Call):
            return FUNCS[n.func.id](*[ev(a) for a in n.args])
        if isinstance(n, ast.Compare):
            left, ok = ev(n.left), True
            for op, c in zip(n.ops, n.comparators):
                right = ev(c)
                ok = ok and {ast.Lt: left < right, ast.LtE: left <= right, ast.Gt: left > right, ast.GtE: left >= right, ast.Eq: left == right, ast.NotEq: left != right}[type(op)]
                left = right
            return ok
        if isinstance(n, ast.BoolOp):
            vals = [ev(v) for v in n.values]
            return all(vals) if isinstance(n.op, ast.And) else any(vals)
        raise SpecError("Biểu thức không hợp lệ")

    return ev(tree)


# ---------------------------------------------------------------- đặc tả
def validate_spec(spec):
    """Kiểm tra đặc tả mẫu; trả về spec đã chuẩn hóa. Ném SpecError nếu sai."""
    if not isinstance(spec, dict):
        raise SpecError("Đặc tả phải là một đối tượng JSON")
    fields = spec.get("fields")
    if not isinstance(fields, list) or not fields:
        raise SpecError("Cần ít nhất một trường")
    if len(fields) > 400:
        raise SpecError("Quá nhiều trường (tối đa 400)")
    keys, tags, out = set(), set(), []
    for i, f in enumerate(fields, 1):
        if not isinstance(f, dict):
            raise SpecError(f"Trường #{i} không hợp lệ")
        k = f.get("key")
        if not isinstance(k, str) or not KEY_RE.match(k) or k in FUNCS:
            raise SpecError(f"Trường #{i}: key phải gồm chữ thường/số/gạch dưới, bắt đầu bằng chữ (vd. tong_thue)")
        if k in keys:
            raise SpecError(f"Trùng key '{k}'")
        keys.add(k)
        if not (f.get("label") or "").strip():
            raise SpecError(f"Trường '{k}': thiếu nhãn hiển thị")
        t = f.get("type", "text")
        if t not in TYPES:
            raise SpecError(f"Trường '{k}': kiểu '{t}' không hợp lệ (chọn {', '.join(TYPES)})")
        if t == "enum" and not (isinstance(f.get("options"), list) and f["options"] and all(isinstance(o, str) and o for o in f["options"])):
            raise SpecError(f"Trường '{k}': kiểu enum cần danh sách options")
        tag = f.get("xml_tag") or k
        if not TAG_RE.match(tag):
            raise SpecError(f"Trường '{k}': xml_tag không hợp lệ")
        if tag in tags:
            raise SpecError(f"Trùng xml_tag '{tag}'")
        tags.add(tag)
        src = f.get("source") or {"kind": "manual"}
        if not isinstance(src, dict) or src.get("kind", "manual") not in SOURCES:
            raise SpecError(f"Trường '{k}': nguồn dữ liệu không hợp lệ")
        if src.get("kind") == "calc":
            if not (src.get("formula_id") and re.fullmatch(r"(values|inputs)\.[A-Za-z_][A-Za-z0-9_]*", src.get("path") or "")):
                raise SpecError(f"Trường '{k}': nguồn calc cần formula_id và path dạng values.xxx hoặc inputs.xxx")
            if t in ("enum",):
                raise SpecError(f"Trường '{k}': không lấy enum từ công thức")
        if src.get("kind") == "computed":
            if t not in ("money", "decimal", "percent", "integer"):
                raise SpecError(f"Trường '{k}': trường tính toán phải là số")
            if not (src.get("expr") or "").strip():
                raise SpecError(f"Trường '{k}': thiếu biểu thức")
        out.append({**f, "key": k, "type": t, "source": src, "xml_tag": tag, "required": bool(f.get("required")), "label": f["label"].strip()})
    # biểu thức chỉ tham chiếu trường có thật, số học thuần; không có vòng phụ thuộc
    deps = {}
    for f in out:
        if f["source"]["kind"] == "computed":
            tree_names = expr_names(f["source"]["expr"])
            if any(isinstance(n, ast.Compare) for n in ast.walk(_compile(f["source"]["expr"])[0])):
                raise SpecError(f"Trường '{f['key']}': biểu thức tính toán không được là phép so sánh")
            miss = tree_names - keys
            if miss:
                raise SpecError(f"Trường '{f['key']}': tham chiếu trường không tồn tại: {', '.join(sorted(miss))}")
            for n in tree_names:
                tgt = next(x for x in out if x["key"] == n)
                if tgt["type"] not in ("money", "decimal", "percent", "integer"):
                    raise SpecError(f"Trường '{f['key']}': '{n}' không phải trường số")
            deps[f["key"]] = tree_names
    order, state = [], {}

    def visit(k):
        if state.get(k) == 2:
            return
        if state.get(k) == 1:
            raise SpecError(f"Vòng phụ thuộc tại trường '{k}'")
        state[k] = 1
        for d in deps.get(k, ()):
            visit(d)
        state[k] = 2
        if k in deps:
            order.append(k)

    for k in deps:
        visit(k)
    rules = []
    for j, r in enumerate(spec.get("rules") or [], 1):
        if not isinstance(r, dict) or not (r.get("expr") or "").strip() or not (r.get("message") or "").strip():
            raise SpecError(f"Quy tắc #{j} cần expr và message")
        miss = expr_names(r["expr"]) - keys
        if miss:
            raise SpecError(f"Quy tắc #{j}: tham chiếu trường không tồn tại: {', '.join(sorted(miss))}")
        non_num = [n for n in expr_names(r["expr"]) if next(x for x in out if x["key"] == n)["type"] not in ("money", "decimal", "percent", "integer")]
        if non_num:
            raise SpecError(f"Quy tắc #{j}: chỉ được so sánh trường số (không phải: {', '.join(sorted(non_num))})")
        rules.append({"expr": r["expr"].strip(), "message": r["message"].strip()})
    root = (spec.get("xml") or {}).get("root") or "ToKhai"
    if not TAG_RE.match(root):
        raise SpecError("xml.root không hợp lệ")
    return {"title": (spec.get("title") or "").strip(), "fields": out, "rules": rules, "xml": {"root": root, "namespace": (spec.get("xml") or {}).get("namespace")}, "compute_order": order}


# ---------------------------------------------------------------- giá trị
NUMERIC = ("money", "decimal", "percent", "integer")


def parse_value(f, raw):
    """Chuẩn hóa giá trị nhập về chuỗi chuẩn. '' = để trống. Ném InputError nếu sai."""
    if raw is None or (isinstance(raw, str) and raw.strip() == ""):
        return ""
    t, lab = f["type"], f["label"]
    if t == "text":
        if not isinstance(raw, (str, int, float)) or isinstance(raw, bool):
            raise InputError(f"{lab}: không hợp lệ")
        s = str(raw).strip()
        if len(s) > 2000 or re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", s):
            raise InputError(f"{lab}: quá dài hoặc có ký tự không hợp lệ")
        return s
    if t == "enum":
        if raw not in f["options"]:
            raise InputError(f"{lab}: giá trị phải là một trong {', '.join(f['options'])}")
        return raw
    if t == "date":
        try:
            if not isinstance(raw, str) or len(raw) != 10:
                raise ValueError
            return datetime.date.fromisoformat(raw).isoformat()
        except ValueError:
            raise InputError(f"{lab}: phải có dạng YYYY-MM-DD")
    neg = bool(f.get("allow_negative"))
    lo = Decimal("-1e15") if neg else Decimal(0)
    x = D(raw, lab, lo=lo)
    if t == "integer" or t == "money":
        if x != x.to_integral_value():
            raise InputError(f"{lab}: phải là số nguyên" + (" (đồng)" if t == "money" else ""))
        x = x.to_integral_value()
    if t == "percent" and not (Decimal(0) <= x <= Decimal(100)):
        raise InputError(f"{lab}: phải từ 0 đến 100")
    for bound, cmp in (("min", lambda a, b: a < b), ("max", lambda a, b: a > b)):
        if f.get(bound) is not None and cmp(x, Decimal(str(f[bound]))):
            raise InputError(f"{lab}: {'nhỏ hơn' if bound == 'min' else 'lớn hơn'} giới hạn {f[bound]}")
    return format(x.normalize() if x != x.to_integral_value() else x.quantize(Decimal(1)), "f")


def to_num(s):
    try:
        return Decimal(s) if s not in ("", None) else Decimal(0)
    except InvalidOperation:
        return Decimal(0)


def compute(spec, values):
    """Tính các trường 'computed' theo thứ tự phụ thuộc. Trả về bản sao values đã điền; tiền được làm tròn đồng."""
    vals = dict(values)
    byk = {f["key"]: f for f in spec["fields"]}
    for k in spec["compute_order"]:
        f = byk[k]
        env = {n: to_num(vals.get(n, "")) for n in expr_names(f["source"]["expr"])}
        r = evaluate(f["source"]["expr"], env)
        r = round_vnd(r) if f["type"] in ("money", "integer") else r.quantize(Decimal("0.0001")).normalize()
        vals[k] = format(r, "f")
    return vals
