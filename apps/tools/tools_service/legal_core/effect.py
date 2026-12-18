# -*- coding: utf-8 -*-
"""Hiệu lực theo thời gian (Legal Version Control). Không suy diễn: thiếu dữ liệu → KHÔNG XÁC ĐỊNH; chỉ quan hệ ĐÃ XÁC MINH mới làm đổi trạng thái."""
import sqlite3

from .constants import EFFECT_RELS, STATUSES, UNVERIFIED, is_official_url, now_iso, parse_date

LABELS = {"CON_HIEU_LUC": "Còn hiệu lực", "CHUA_CO_HIEU_LUC": "Chưa có hiệu lực", "HET_HIEU_LUC": "Hết hiệu lực",
          "DA_BI_THAY_THE": "Đã bị thay thế", "DA_BI_BAI_BO": "Đã bị bãi bỏ", "KHONG_XAC_DINH": "Không xác định được"}
STATUS_TO_STATE = {"Còn hiệu lực": "CON_HIEU_LUC", "Có hiệu lực một phần": "CON_HIEU_LUC", "Chưa có hiệu lực": "CHUA_CO_HIEU_LUC",
                   "Hết hiệu lực toàn bộ": "HET_HIEU_LUC", "Hết hiệu lực một phần": "CON_HIEU_LUC", "Đã được thay thế": "DA_BI_THAY_THE",
                   "Đã bị bãi bỏ": "DA_BI_BAI_BO", "Tạm ngưng hiệu lực": "HET_HIEU_LUC"}


class LegalError(ValueError):
    pass


def _doc(con, doc_id):
    con.row_factory = sqlite3.Row
    d = con.execute("SELECT * FROM documents WHERE id=?", (doc_id,)).fetchone()
    if not d:
        raise LegalError("Không tìm thấy văn bản")
    return d


def _by_dates(eff, exp, as_of):
    if eff is None:
        return "KHONG_XAC_DINH"
    if as_of < eff:
        return "CHUA_CO_HIEU_LUC"
    if exp is not None and as_of >= exp:
        return "HET_HIEU_LUC"
    return "CON_HIEU_LUC"


def _own_state(con, d, as_of_s, as_of):
    """Trạng thái tự thân của văn bản (chưa xét văn bản khác thay thế/bãi bỏ)."""
    warn = []
    ps = con.execute("""SELECT * FROM legal_effect_periods WHERE doc_id=? AND article_id IS NULL AND superseded_at IS NULL
                        ORDER BY valid_from""", (d["id"],)).fetchall()
    if ps:
        for p in ps:
            if p["valid_from"] <= as_of_s and (p["valid_to"] is None or as_of_s < p["valid_to"]):
                return (STATUS_TO_STATE.get(p["status"], "KHONG_XAC_DINH"), "period", bool(p["verified"]),
                        {"period_id": p["id"], "status": p["status"], "valid_from": p["valid_from"], "valid_to": p["valid_to"],
                         "basis_text": p["basis"], "source_ref": p["source_ref"]}, warn)
        if as_of_s < ps[0]["valid_from"]:
            return "CHUA_CO_HIEU_LUC", "period", bool(ps[0]["verified"]), None, warn
        warn.append("Thời điểm tra cứu rơi vào khoảng chưa được khai báo hiệu lực.")
        return "KHONG_XAC_DINH", "period", False, None, warn
    eff, exp = parse_date(d["effective_date"]), parse_date(d["expiry_date"])
    st = _by_dates(eff, exp, as_of)
    if eff is None:
        warn.append("Văn bản chưa có ngày hiệu lực nên không xác định được trạng thái.")
    verified = d["verification_state"] == "VERIFIED"
    return st, "metadata", verified, None, warn


def resolve(con, doc_id, as_of, _depth=0):
    """Trạng thái hiệu lực của văn bản tại ngày as_of (YYYY-MM-DD)."""
    as_of_d = parse_date(as_of)
    if not as_of_d:
        raise LegalError("Ngày tra cứu phải có dạng YYYY-MM-DD")
    d = _doc(con, doc_id)
    state, basis, verified, period, warn = _own_state(con, d, as_of, as_of_d)
    replaced_by, amended_by, suggestions = [], [], []
    rels = con.execute("""SELECT r.*, f.so_hieu f_so, f.title f_title, f.effective_date f_eff, f.expiry_date f_exp
                          FROM document_relationships r JOIN documents f ON f.id=r.from_doc WHERE r.to_doc=?""", (doc_id,)).fetchall()
    for r in rels:
        item = {"rel_id": r["id"], "doc_id": r["from_doc"], "so_hieu": r["f_so"], "rel_type": r["rel_type"], "article_ref": r["article_ref"],
                "verified": bool(r["verified"]), "basis": r["basis"], "evidence": r["evidence"], "effective_date": r["f_eff"]}
        if not r["verified"]:
            if r["rel_type"] in ("Sửa đổi", "Bổ sung", "Thay thế", "Bãi bỏ"):
                suggestions.append(item)
            continue
        f_eff = parse_date(r["f_eff"])
        in_force = f_eff is not None and f_eff <= as_of_d
        if not in_force:
            continue
        if r["rel_type"] in EFFECT_RELS and not (r["article_ref"] or "").strip():
            replaced_by.append(item)
        elif r["rel_type"] in ("Sửa đổi", "Bổ sung", "Thay thế", "Bãi bỏ"):
            amended_by.append(item)
    if replaced_by and state in ("CON_HIEU_LUC", "KHONG_XAC_DINH"):
        state = "DA_BI_BAI_BO" if replaced_by[0]["rel_type"] == "Bãi bỏ" else "DA_BI_THAY_THE"
        basis, verified = "relationship", True
    if suggestions:
        warn.append(f"Có {len(suggestions)} quan hệ sửa đổi/thay thế do hệ thống gợi ý từ tiêu đề nhưng CHƯA được người có thẩm quyền xác nhận; "
                    "chúng chưa được tính vào kết quả.")
    label = LABELS[state]
    if state != "KHONG_XAC_DINH" and not verified:
        label += " (chưa xác minh)"
        warn.append("Hiệu lực chưa được đối chiếu với nguồn chính thức; chỉ dùng để tham khảo.")
    return {"doc_id": d["id"], "so_hieu": d["so_hieu"], "title": d["title"], "as_of": as_of, "state": state, "label": label, "basis": basis,
            "verified": bool(verified), "period": period, "effective_date": d["effective_date"], "expiry_date": d["expiry_date"],
            "replaced_by": replaced_by, "amended_by": amended_by, "unconfirmed_relations": suggestions, "warnings": warn}


def as_of_list(con, as_of, kind=None, field=None, q=None, state=None):
    import json
    con.row_factory = sqlite3.Row
    sql, args = "SELECT id, kind, fields, so_hieu, title FROM documents WHERE 1=1", []
    if kind:
        sql += " AND kind=?"; args.append(kind)
    if q:
        sql += " AND (lower(so_hieu) LIKE ? OR lower(title) LIKE ?)"; args += [f"%{q.lower()}%"] * 2
    out = []
    for r in con.execute(sql + " ORDER BY seq", args).fetchall():
        if field and field not in json.loads(r["fields"] or "[]"):
            continue
        e = resolve(con, r["id"], as_of)
        if state and e["state"] != state:
            continue
        out.append({"id": r["id"], "so_hieu": r["so_hieu"], "title": r["title"][:160], "kind": r["kind"], "state": e["state"], "label": e["label"],
                    "verified": e["verified"], "basis": e["basis"], "n_warnings": len(e["warnings"])})
    return out


def timeline(con, doc_id):
    """Dòng thời gian hợp nhất: ngày ban hành/hiệu lực/hết hiệu lực, các giai đoạn khai báo, quan hệ, lịch sử trạng thái."""
    d = _doc(con, doc_id)
    ev = []
    for key, lab in (("issued_date", "Ban hành"), ("effective_date", "Có hiệu lực"), ("expiry_date", "Hết hiệu lực")):
        if d[key]:
            ev.append({"date": d[key], "type": key, "text": lab, "verified": d["verification_state"] == "VERIFIED"})
    for p in con.execute("SELECT * FROM legal_effect_periods WHERE doc_id=? ORDER BY valid_from, id", (doc_id,)):
        ev.append({"date": p["valid_from"], "type": "period", "text": f"{p['status']} (đến {p['valid_to'] or 'nay'}) — căn cứ: {p['basis']}",
                   "verified": bool(p["verified"]), "superseded": bool(p["superseded_at"]), "period_id": p["id"]})
    for r in con.execute("""SELECT r.*, o.so_hieu o_so, o.effective_date o_eff, o.issued_date o_iss, (r.from_doc=?) outgoing
                            FROM document_relationships r JOIN documents o ON o.id=CASE WHEN r.from_doc=? THEN r.to_doc ELSE r.from_doc END
                            WHERE r.from_doc=? OR r.to_doc=?""", (doc_id, doc_id, doc_id, doc_id)):
        when = r["o_eff"] or r["o_iss"] if not r["outgoing"] else (d["effective_date"] or d["issued_date"])
        txt = (f"{r['rel_type']} {r['o_so']}" if r["outgoing"] else f"Bị {r['rel_type'].lower()} bởi {r['o_so']}") + (f" ({r['article_ref']})" if r["article_ref"] else "")
        ev.append({"date": when, "type": "relationship", "text": txt, "verified": bool(r["verified"]), "basis": r["basis"], "rel_id": r["id"]})
    for v in con.execute("SELECT * FROM document_versions WHERE doc_id=? ORDER BY id", (doc_id,)):
        ev.append({"date": (v["changed_at"] or "")[:10] or None, "type": "status_change", "text": f"Đổi trạng thái → {v['status']} bởi {v['changed_by']}", "verified": True})
    ev.sort(key=lambda e: (e["date"] is None, e["date"] or "", e["type"]))
    return ev


def add_period(con, doc_id, valid_from, valid_to, status, basis, source_ref=None, article_id=None, verified=False, by=None):
    """Thêm giai đoạn hiệu lực (chỉ thêm, không sửa đè). Giai đoạn đã xác minh phải có nguồn chính thức của văn bản."""
    d = _doc(con, doc_id)
    vf, vt = parse_date(valid_from), (parse_date(valid_to) if valid_to else None)
    if not vf:
        raise LegalError("Ngày bắt đầu hiệu lực phải có dạng YYYY-MM-DD")
    if valid_to and not vt:
        raise LegalError("Ngày kết thúc phải có dạng YYYY-MM-DD")
    if vt and vt <= vf:
        raise LegalError("Ngày kết thúc phải sau ngày bắt đầu")
    if status not in STATUSES or status == UNVERIFIED:
        raise LegalError("Trạng thái không hợp lệ")
    if not (basis or "").strip():
        raise LegalError("Bắt buộc ghi căn cứ pháp lý của giai đoạn hiệu lực")
    if article_id is not None and not con.execute("SELECT 1 FROM articles WHERE id=? AND doc_id=?", (article_id, doc_id)).fetchone():
        raise LegalError("Điều không thuộc văn bản này")
    if verified and not is_official_url(d["official_source_url"]):
        raise LegalError("Chỉ được đánh dấu ĐÃ XÁC MINH khi văn bản có nguồn chính thức (vbpl.vn, *.gov.vn, chinhphu.vn, quochoi.vn)")
    for p in con.execute("SELECT * FROM legal_effect_periods WHERE doc_id=? AND article_id IS ? AND superseded_at IS NULL", (doc_id, article_id)):
        a_to = p["valid_to"] or "9999-12-31"
        if valid_from < a_to and (valid_to or "9999-12-31") > p["valid_from"]:
            raise LegalError(f"Trùng với giai đoạn #{p['id']} ({p['valid_from']} → {p['valid_to'] or 'nay'}). Hãy ngừng áp dụng giai đoạn cũ (kèm lý do) rồi thêm giai đoạn mới.")
    cur = con.execute("""INSERT INTO legal_effect_periods(doc_id,article_id,valid_from,valid_to,status,basis,source_ref,verified,created_by,created_at)
                         VALUES(?,?,?,?,?,?,?,?,?,?)""", (doc_id, article_id, valid_from, valid_to or None, status, basis.strip(), source_ref, 1 if verified else 0, by, now_iso()))
    con.commit()
    return cur.lastrowid


def supersede_period(con, period_id, by, reason):
    if not (reason or "").strip():
        raise LegalError("Bắt buộc nêu lý do")
    p = con.execute("SELECT * FROM legal_effect_periods WHERE id=?", (period_id,)).fetchone()
    if not p:
        raise LegalError("Không tìm thấy giai đoạn")
    if p["superseded_at"]:
        raise LegalError("Giai đoạn đã được ngừng áp dụng trước đó")
    con.execute("UPDATE legal_effect_periods SET superseded_at=?, superseded_by=?, superseded_reason=? WHERE id=?", (now_iso(), by, reason.strip(), period_id))
    con.commit()


def verify_document(con, doc_id, status, official_source_url, official_source_name, by, note=None):
    """Người có thẩm quyền xác nhận đã đối chiếu nguồn chính thức. Hệ thống KHÔNG tự đối chiếu được: chỉ ghi nhận cam kết + nguồn."""
    d = _doc(con, doc_id)
    if status not in STATUSES or status == UNVERIFIED:
        raise LegalError("Trạng thái không hợp lệ")
    if not is_official_url(official_source_url):
        raise LegalError("Cần đường dẫn tới nguồn chính thức (vbpl.vn, *.gov.vn, chinhphu.vn, quochoi.vn)")
    ver = (con.execute("SELECT max(version) FROM document_versions WHERE doc_id=?", (doc_id,)).fetchone()[0] or d["data_version"] or 1) + 1
    con.execute("""UPDATE documents SET status=?, verification_state='VERIFIED', official_source_url=?, official_source_name=?, verified_by=?, verified_at=?,
                   data_version=? WHERE id=?""", (status, official_source_url.strip(), (official_source_name or "").strip() or None, by, now_iso(), ver, doc_id))
    con.execute("INSERT INTO document_versions(doc_id,version,status,effective_from,effective_to,note,changed_by,changed_at) VALUES(?,?,?,?,?,?,?,?)",
                (doc_id, ver, status, d["effective_date"], d["expiry_date"], note, by, now_iso()))
    con.commit()
