# -*- coding: utf-8 -*-
"""Formula Registry: mỗi công thức có nhiều PHIÊN BẢN, mỗi phiên bản có thời gian áp dụng, căn cứ (kèm đoạn nguyên văn để đối chiếu), giả định, ngoại lệ.
Phiên bản đã ghi vào CSDL là BẤT BIẾN: sửa mã/tham số mà không tăng số phiên bản → bị phát hiện (drift) và công thức từ chối chạy."""
import hashlib
import json
import sqlite3
from dataclasses import dataclass, field
from typing import Callable

from ..legal_core.constants import now_iso, parse_date


@dataclass(frozen=True)
class Version:
    formula_id: str
    version: int
    title: str
    valid_from: str                 # YYYY-MM-DD
    valid_to: str | None            # None = đang áp dụng
    ref_kind: str                   # 'tax_year' (kỳ tính thuế năm) | 'date'
    ref_field: str                  # tên trường đầu vào cho kỳ/ngày tham chiếu
    conditions: str                 # điều kiện áp dụng
    inputs: tuple                   # ((tên, mô tả, bắt buộc), ...)
    params: dict                    # tham số pháp lý (đối chiếu qua citations)
    citations: tuple                # ((so_hieu, số điều, đoạn nguyên văn bắt buộc có trong CSDL), ...)
    assumptions: tuple
    exceptions: tuple
    formula_text: str
    fn: Callable = field(compare=False, repr=False, default=None)
    fn_rev: str = "1"               # đổi khi logic hàm đổi (bắt buộc tăng version)

    def spec(self):
        return {"formula_id": self.formula_id, "version": self.version, "title": self.title, "valid_from": self.valid_from, "valid_to": self.valid_to,
                "ref_kind": self.ref_kind, "ref_field": self.ref_field, "conditions": self.conditions, "inputs": [list(i) for i in self.inputs],
                "params": json.loads(json.dumps(self.params, default=str)), "citations": [list(c) for c in self.citations],
                "assumptions": list(self.assumptions), "exceptions": list(self.exceptions), "formula_text": self.formula_text, "fn_rev": self.fn_rev}

    def spec_hash(self):
        return hashlib.sha256(json.dumps(self.spec(), sort_keys=True, ensure_ascii=False).encode()).hexdigest()


FORMULAS: dict[str, list[Version]] = {}


def register(v: Version):
    lst = FORMULAS.setdefault(v.formula_id, [])
    assert v.version not in [x.version for x in lst], f"trùng phiên bản {v.formula_id} v{v.version}"
    assert parse_date(v.valid_from) and (v.valid_to is None or parse_date(v.valid_to)), "ngày áp dụng không hợp lệ"
    lst.append(v)
    lst.sort(key=lambda x: x.version)
    # các phiên bản của cùng một công thức không được chồng thời gian
    spans = sorted((x.valid_from, x.valid_to or "9999-12-31") for x in lst)
    for (a1, b1), (a2, b2) in zip(spans, spans[1:]):
        assert b1 < a2, f"{v.formula_id}: các phiên bản chồng thời gian"
    return v


def sync(con: sqlite3.Connection):
    """Ghi các phiên bản trong mã vào CSDL; phát hiện phiên bản bị sửa mà không tăng số phiên bản."""
    con.row_factory = sqlite3.Row
    drift = []
    for fid, lst in FORMULAS.items():
        for v in lst:
            row = con.execute("SELECT id, spec_hash FROM calc_formula_versions WHERE formula_id=? AND version=?", (fid, v.version)).fetchone()
            h = v.spec_hash()
            if row is None:
                con.execute("""INSERT INTO calc_formula_versions(formula_id,version,spec_hash,spec_json,valid_from,valid_to,created_at) VALUES(?,?,?,?,?,?,?)""",
                            (fid, v.version, h, json.dumps(v.spec(), ensure_ascii=False, sort_keys=True), v.valid_from, v.valid_to, now_iso()))
                con.execute("INSERT INTO calc_formula_events(formula_id,version,event,by_user,at) VALUES(?,?,?,?,?)", (fid, v.version, "created", "system", now_iso()))
            elif row["spec_hash"] != h:
                con.execute("UPDATE calc_formula_versions SET drift=1 WHERE id=?", (row["id"],))
                con.execute("INSERT INTO calc_formula_events(formula_id,version,event,by_user,note,at) VALUES(?,?,?,?,?,?)",
                            (fid, v.version, "drift", "system", "Nội dung phiên bản trong mã khác bản đã lưu", now_iso()))
                drift.append((fid, v.version))
    con.commit()
    return drift


def select(formula_id, ref_date_start, ref_date_end):
    """Chọn phiên bản áp dụng cho khoảng [start, end]. Trả về (Version|None, danh sách phiên bản hiện có)."""
    lst = FORMULAS.get(formula_id, [])
    for v in lst:
        if v.valid_from <= ref_date_start.isoformat() and (v.valid_to is None or ref_date_end.isoformat() <= v.valid_to):
            return v, lst
    return None, lst


def approve(con, formula_id, version, by, note=None):
    con.row_factory = sqlite3.Row
    r = con.execute("SELECT * FROM calc_formula_versions WHERE formula_id=? AND version=?", (formula_id, version)).fetchone()
    if not r:
        raise ValueError("Không tìm thấy phiên bản công thức")
    if r["drift"]:
        raise ValueError("Phiên bản bị thay đổi so với bản đã lưu; không thể phê duyệt")
    con.execute("UPDATE calc_formula_versions SET approved_by=?, approved_at=?, approval_note=? WHERE id=?", (by, now_iso(), note, r["id"]))
    con.execute("INSERT INTO calc_formula_events(formula_id,version,event,by_user,note,at) VALUES(?,?,?,?,?,?)", (formula_id, version, "approved", by, note, now_iso()))
    con.commit()


def revoke(con, formula_id, version, by, note):
    if not (note or "").strip():
        raise ValueError("Bắt buộc nêu lý do thu hồi phê duyệt")
    con.execute("UPDATE calc_formula_versions SET approved_by=NULL, approved_at=NULL, approval_note=NULL WHERE formula_id=? AND version=?", (formula_id, version))
    con.execute("INSERT INTO calc_formula_events(formula_id,version,event,by_user,note,at) VALUES(?,?,?,?,?,?)", (formula_id, version, "revoked", by, note, now_iso()))
    con.commit()


def listing(con):
    con.row_factory = sqlite3.Row
    out = []
    for fid, lst in FORMULAS.items():
        for v in lst:
            r = con.execute("SELECT approved_by, approved_at, drift FROM calc_formula_versions WHERE formula_id=? AND version=?", (fid, v.version)).fetchone()
            out.append({"formula_id": fid, "version": v.version, "title": v.title, "valid_from": v.valid_from, "valid_to": v.valid_to, "ref_kind": v.ref_kind,
                        "approved_by": r["approved_by"] if r else None, "approved_at": r["approved_at"] if r else None, "drift": bool(r["drift"]) if r else False,
                        "citations": [{"so_hieu": c[0], "art_no": c[1]} for c in v.citations], "conditions": v.conditions, "assumptions": list(v.assumptions),
                        "exceptions": list(v.exceptions), "formula_text": v.formula_text,
                        "history": [dict(e) for e in con.execute("SELECT event, by_user, note, at FROM calc_formula_events WHERE formula_id=? AND version=? ORDER BY id", (fid, v.version))]})
    return out
