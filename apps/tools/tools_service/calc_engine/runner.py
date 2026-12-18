# -*- coding: utf-8 -*-
"""Chạy một công thức có phiên bản: chọn phiên bản theo kỳ/ngày → kiểm tra căn cứ trong CSDL → tính bằng Decimal → lưu lịch sử.
Quy tắc: thiếu văn bản căn cứ / nguyên văn không khớp / phiên bản bị sửa so với bản đã lưu → TỪ CHỐI (không trả số)."""
import datetime
import hashlib
import json
import re
import sqlite3

from ..legal_core.constants import now_iso
from . import registry
from .money import InputError, dumps_exact, jsonable

LABEL_OK = "KẾT QUẢ ĐÃ ĐỐI CHIẾU"
LABEL_REF = "KẾT QUẢ THAM KHẢO"


class CalcRefused(Exception):
    def __init__(self, msg, code):
        super().__init__(msg)
        self.code = code


def _norm(s):
    return re.sub(r"\s+", " ", s or "").strip().lower()


def check_citations(con, citations):
    """Trả (thiếu_văn_bản, không_khớp_nguyên_văn, văn_bản_đã_xác_minh_hết)."""
    con.row_factory = sqlite3.Row
    docs = {r["so_hieu"]: r["verification_state"] for r in con.execute("SELECT so_hieu, verification_state FROM documents")}
    missing = sorted({c[0] for c in citations if c[0] not in docs})
    bad, cache = [], {}
    for so, art, ev in citations:
        if so in missing:
            continue
        if (so, art) not in cache:
            r = con.execute("SELECT a.body FROM articles a JOIN documents d ON d.id=a.doc_id WHERE d.so_hieu=? AND a.art_no=?", (so, art)).fetchone()
            cache[(so, art)] = _norm(r["body"]) if r else None
        if cache[(so, art)] is None or _norm(ev) not in cache[(so, art)]:
            bad.append(f"{so}, Điều {art}: {ev[:70]}")
    all_verified = bool(citations) and not missing and all(docs[c[0]] == "VERIFIED" for c in citations)
    return missing, bad, all_verified


def resolve_ref(ver_list_owner, formula_id, inputs, today=None):
    """Xác định khoảng thời gian tham chiếu từ đầu vào. Trả (start, end, defaulted, mô tả)."""
    today = today or datetime.date.today()
    lst = registry.FORMULAS[formula_id]
    kind, field = lst[0].ref_kind, lst[0].ref_field
    raw = inputs.get(field)
    if kind == "tax_year":
        if raw in (None, ""):
            y, defaulted = today.year, True
        else:
            try:
                y = int(str(raw).strip())
            except ValueError:
                raise InputError("Kỳ tính thuế (tax_year) phải là năm, ví dụ 2026")
            if not 1990 <= y <= 2100:
                raise InputError("Kỳ tính thuế (tax_year) không hợp lệ")
            defaulted = False
        return datetime.date(y, 1, 1), datetime.date(y, 12, 31), defaulted, f"kỳ tính thuế {y}"
    if raw in (None, ""):
        return today, today, True, f"ngày {today:%d/%m/%Y}"
    try:
        d = datetime.date.fromisoformat(str(raw))
    except ValueError:
        raise InputError(f"{field} phải có dạng YYYY-MM-DD")
    return d, d, False, f"ngày {d:%d/%m/%Y}"


def run(con, formula_id, inputs, user_id=None, today=None, persist=True):
    if formula_id not in registry.FORMULAS:
        raise CalcRefused("Công cụ không có phiên bản công thức", 404)
    if not isinstance(inputs, dict):
        raise InputError("Dữ liệu nhập phải là một đối tượng JSON")
    start, end, defaulted, ref_txt = resolve_ref(None, formula_id, inputs, today)
    ver, lst = registry.select(formula_id, start, end)
    if ver is None:
        have = "; ".join(f"v{v.version}: {v.valid_from} → {v.valid_to or 'nay'}" for v in lst)
        raise CalcRefused(f"Chưa có phiên bản công thức nào cho {ref_txt}. Các phiên bản hiện có: {have}. Hệ thống không tự suy đoán cho kỳ ngoài phạm vi.", 422)
    con.row_factory = sqlite3.Row
    registry.sync(con)
    row = con.execute("SELECT * FROM calc_formula_versions WHERE formula_id=? AND version=?", (formula_id, ver.version)).fetchone()
    if row["drift"]:
        raise CalcRefused(f"Phiên bản {formula_id} v{ver.version} đã bị thay đổi so với bản đã lưu mà không tăng số phiên bản; công cụ từ chối tính. Cần quản trị viên xử lý.", 409)
    missing, bad, all_verified = check_citations(con, ver.citations)
    if missing:
        raise CalcRefused("Công cụ tạm dừng: cơ sở dữ liệu chưa có văn bản căn cứ " + ", ".join(missing) + ". Cần bổ sung văn bản này rồi nạp lại để đối chiếu nguyên văn trước khi tính.", 409)
    if bad:
        raise CalcRefused("Tham số không khớp văn bản trong cơ sở dữ liệu; công cụ từ chối tính. Cần quản trị viên kiểm tra: " + "; ".join(bad[:3]), 409)
    res = ver.fn(inputs, ver)
    assumptions = list(ver.assumptions) + list(res.pop("extra_assumptions", []))
    if defaulted:
        assumptions.insert(0, f"Bạn không nhập {ver.ref_field}: hệ thống dùng {ref_txt} (hôm nay) để chọn phiên bản công thức. Hãy nhập để tính đúng kỳ.")
    approved = bool(row["approved_by"])
    flags = {"formula_approved": approved, "citations_text_verified": True, "legal_docs_verified": all_verified, "ref_defaulted": defaulted}
    official = approved and all_verified and not defaulted
    basis = [f"{c[0]}, Điều {c[1]}" for c in dict.fromkeys((c[0], c[1]) for c in ver.citations)]
    reasons = []
    if not approved:
        reasons.append("công thức chưa được quản trị viên phê duyệt")
    if not all_verified:
        reasons.append("văn bản căn cứ chưa được xác minh với nguồn chính thức")
    if defaulted:
        reasons.append("kỳ/ngày áp dụng là mặc định")
    out = {"rows": res["rows"], "steps": res["steps"], "formula": ver.formula_text, "basis": basis, "assumptions": assumptions, "exceptions": list(ver.exceptions),
           "formula_id": formula_id, "version": ver.version, "version_title": ver.title, "valid_from": ver.valid_from, "valid_to": ver.valid_to,
           "conditions": ver.conditions, "flags": flags, "label": LABEL_OK if official else LABEL_REF,
           "label_reasons": reasons, "values": res["values"],
           "disclaimer": "Công cụ tính theo công thức xác định, không phải ý kiến tư vấn thuế. " + ("" if official else "Chưa đủ điều kiện dùng làm kết quả chính thức: " + "; ".join(reasons) + ".")}
    if persist:
        inputs_json = json.dumps(inputs, sort_keys=True, ensure_ascii=False, default=str)
        cur = con.execute("""INSERT INTO calc_runs(user_id,formula_id,version,ref_period,inputs_json,inputs_hash,result_json,flags_json,created_at) VALUES(?,?,?,?,?,?,?,?,?)""",
                          (user_id, formula_id, ver.version, ref_txt, inputs_json, hashlib.sha256(inputs_json.encode()).hexdigest(), dumps_exact({"rows": out["rows"], "values": out["values"]}),
                           json.dumps(flags), now_iso()))
        con.commit()
        out["run_id"] = cur.lastrowid
    return out
