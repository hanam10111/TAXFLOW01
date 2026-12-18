# -*- coding: utf-8 -*-
"""Mẫu biểu có phiên bản + lập biểu (filing): tự điền từ kết quả tính, kiểm tra, chốt. Không tự bịa mẫu chính thức:
mẫu 'official' chỉ dùng được sau khi người thẩm định đối chiếu với mẫu chính thức và phê duyệt; mẫu 'internal' luôn mang nhãn không-phải-mẫu-chính-thức."""
import hashlib
import json
import sqlite3

from ..calc_engine.money import InputError
from ..legal_core.constants import is_official_url, now_iso, parse_date
from . import spec as S

KINDS = ("internal", "official")
LABEL_DRAFT_TPL = "BẢN NHÁP – MẪU CHƯA ĐƯỢC PHÊ DUYỆT"
LABEL_INTERNAL = "BẢNG TÍNH NỘI BỘ – KHÔNG PHẢI MẪU BIỂU CHÍNH THỨC"
LABEL_OFFICIAL = "THEO MẪU ĐÃ ĐƯỢC THẨM ĐỊNH ĐỐI CHIẾU"


class FormError(ValueError):
    pass


def _h(o):
    return hashlib.sha256(json.dumps(o, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def _row(con, sql, *a):
    con.row_factory = sqlite3.Row
    return con.execute(sql, a).fetchone()


# ---------------------------------------------------------------- mẫu
def _tpl_dict(r, full=True):
    d = dict(r)
    d["legal_basis"] = json.loads(d.pop("legal_basis_json") or "[]")
    sp = json.loads(d.pop("spec_json"))
    if full:
        d["spec"] = sp
    d["has_xsd"] = bool(d.get("xsd_text"))
    d.pop("xsd_text", None)
    return d


def get_template(con, tid, full=True):
    r = _row(con, "SELECT * FROM form_templates WHERE id=?", tid)
    if not r:
        raise FormError("Không tìm thấy mẫu")
    return _tpl_dict(r, full)


def list_templates(con, approved_only=True):
    con.row_factory = sqlite3.Row
    q = "SELECT * FROM form_templates " + ("WHERE status='approved' " if approved_only else "WHERE status!='retired' ") + "ORDER BY code, version DESC"
    return [_tpl_dict(r, False) for r in con.execute(q)]


def _check_meta(con, kind, legal_basis, official_source_url, valid_from, valid_to, code, name):
    if kind not in KINDS:
        raise FormError("kind phải là internal hoặc official")
    if not (code or "").strip() or len(code) > 60 or not (name or "").strip():
        raise FormError("Cần mã và tên mẫu")
    for d, lab in ((valid_from, "valid_from"), (valid_to, "valid_to")):
        if d and not parse_date(d):
            raise FormError(f"{lab} phải có dạng YYYY-MM-DD")
    if valid_from and valid_to and valid_to < valid_from:
        raise FormError("valid_to phải sau valid_from")
    lb = legal_basis or []
    if not isinstance(lb, list):
        raise FormError("legal_basis phải là danh sách")
    for b in lb:
        if not isinstance(b, dict) or not b.get("so_hieu"):
            raise FormError("Mỗi căn cứ cần so_hieu")
        if not con.execute("SELECT 1 FROM documents WHERE so_hieu=?", (b["so_hieu"],)).fetchone():
            raise FormError(f"Văn bản căn cứ {b['so_hieu']} chưa có trong cơ sở dữ liệu")
    if kind == "official":
        if not lb:
            raise FormError("Mẫu chính thức phải nêu căn cứ pháp lý (văn bản ban hành mẫu)")
        if not is_official_url(official_source_url or ""):
            raise FormError("Mẫu chính thức cần đường dẫn tới bản mẫu ở nguồn chính thức (vbpl.vn, *.gov.vn, chinhphu.vn, quochoi.vn)")
    return lb


def _compile_xsd(text):
    from lxml import etree
    try:
        return etree.XMLSchema(etree.fromstring(text.encode("utf-8"), parser=etree.XMLParser(resolve_entities=False, no_network=True)))
    except Exception as e:
        raise FormError("XSD không hợp lệ: " + str(e)[:200])


def create_template(con, code, name, kind, spec, by, legal_basis=None, official_source_url=None, valid_from=None, valid_to=None, xsd_text=None, builtin=False, status="draft"):
    lb = _check_meta(con, kind, legal_basis, official_source_url, valid_from, valid_to, code, name)
    try:
        norm = S.validate_spec(spec)
    except S.SpecError as e:
        raise FormError(str(e))
    if xsd_text:
        if len(xsd_text) > 2_000_000:
            raise FormError("XSD quá lớn")
        _compile_xsd(xsd_text)
    v = (_row(con, "SELECT max(version) m FROM form_templates WHERE code=?", code.strip())["m"] or 0) + 1
    now = now_iso()
    cur = con.execute("""INSERT INTO form_templates(code,version,name,kind,builtin,legal_basis_json,official_source_url,valid_from,valid_to,spec_json,spec_hash,xsd_text,xsd_sha256,status,
                         approved_by,approved_at,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                      (code.strip(), v, name.strip(), kind, 1 if builtin else 0, json.dumps(lb, ensure_ascii=False), official_source_url, valid_from, valid_to,
                       json.dumps(norm, ensure_ascii=False, sort_keys=True), _h(norm), xsd_text or None, hashlib.sha256(xsd_text.encode()).hexdigest() if xsd_text else None, status,
                       "builtin" if builtin else None, now if builtin else None, by, now, now))
    con.commit()
    return cur.lastrowid


def update_template(con, tid, by, name=None, spec=None, legal_basis=None, official_source_url=None, valid_from=None, valid_to=None, xsd_text=None):
    t = get_template(con, tid)
    if t["status"] != "draft" or t["builtin"]:
        raise FormError("Chỉ sửa được mẫu ở trạng thái nháp. Mẫu đã phê duyệt là bất biến: hãy tạo phiên bản mới.")
    nm = name or t["name"]
    lb = _check_meta(con, t["kind"], legal_basis if legal_basis is not None else t["legal_basis"], official_source_url if official_source_url is not None else t["official_source_url"],
                     valid_from if valid_from is not None else t["valid_from"], valid_to if valid_to is not None else t["valid_to"], t["code"], nm)
    try:
        norm = S.validate_spec(spec if spec is not None else t["spec"])
    except S.SpecError as e:
        raise FormError(str(e))
    xsd = xsd_text if xsd_text is not None else None
    if xsd:
        _compile_xsd(xsd)
    con.execute("""UPDATE form_templates SET name=?, legal_basis_json=?, official_source_url=?, valid_from=?, valid_to=?, spec_json=?, spec_hash=?,
                   xsd_text=COALESCE(?,xsd_text), xsd_sha256=COALESCE(?,xsd_sha256), updated_at=? WHERE id=?""",
                (nm, json.dumps(lb, ensure_ascii=False), official_source_url if official_source_url is not None else t["official_source_url"],
                 valid_from if valid_from is not None else t["valid_from"], valid_to if valid_to is not None else t["valid_to"], json.dumps(norm, ensure_ascii=False, sort_keys=True), _h(norm),
                 xsd or None, hashlib.sha256(xsd.encode()).hexdigest() if xsd else None, now_iso(), tid))
    con.commit()


def new_version(con, tid, by):
    t = get_template(con, tid)
    xsd = _row(con, "SELECT xsd_text FROM form_templates WHERE id=?", tid)["xsd_text"]
    return create_template(con, t["code"], t["name"], t["kind"], t["spec"], by, t["legal_basis"], t["official_source_url"], t["valid_from"], t["valid_to"], xsd)


def approve_template(con, tid, by, note, confirm_compared=False):
    t = get_template(con, tid)
    if t["status"] != "draft":
        raise FormError("Chỉ phê duyệt mẫu ở trạng thái nháp")
    if not (note or "").strip():
        raise FormError("Bắt buộc ghi chú phê duyệt")
    if t["kind"] == "official" and not confirm_compared:
        raise FormError("Mẫu chính thức: cần xác nhận đã đối chiếu từng chỉ tiêu với bản mẫu chính thức (confirm_compared)")
    con.execute("UPDATE form_templates SET status='approved', approved_by=?, approved_at=?, approval_note=?, updated_at=? WHERE id=?", (by, now_iso(), note.strip(), now_iso(), tid))
    # một mã chỉ có một phiên bản đang dùng tại một thời điểm: các phiên bản đã duyệt trước đó không tự bị gỡ; người dùng chọn theo valid_from/valid_to
    con.commit()


def retire_template(con, tid, by, note):
    if not (note or "").strip():
        raise FormError("Bắt buộc nêu lý do")
    t = get_template(con, tid, False)
    if t["builtin"]:
        raise FormError("Không gỡ mẫu có sẵn của hệ thống")
    con.execute("UPDATE form_templates SET status='retired', approval_note=COALESCE(approval_note||char(10),'')||?, updated_at=? WHERE id=?", (f"Gỡ bởi {by}: {note.strip()}", now_iso(), tid))
    con.commit()


# ---------------------------------------------------------------- lập biểu
def _load_run(con, run_id, user_id, is_admin):
    r = _row(con, "SELECT * FROM calc_runs WHERE id=?", run_id)
    if not r:
        raise FormError(f"Không tìm thấy lượt tính #{run_id}")
    if not is_admin and r["user_id"] != user_id:
        raise FormError(f"Lượt tính #{run_id} không phải của bạn")
    return r


def _is_reference(flags):
    return not (flags.get("formula_approved") and flags.get("legal_docs_verified") and not flags.get("ref_defaulted"))


def materialize(con, tpl, values, run_ids, user_id, is_admin):
    """Gộp giá trị nhập tay + giá trị lấy từ lượt tính. Trả (values, links, errors). Trường nguồn calc KHÔNG cho nhập tay (không ghi đè âm thầm)."""
    spec = tpl["spec"]
    byk = {f["key"]: f for f in spec["fields"]}
    errors, links, out = [], {}, {}
    runs = {}
    for rid in run_ids or []:
        try:
            r = _load_run(con, int(rid), user_id, is_admin)
        except (FormError, ValueError, TypeError) as e:
            errors.append({"key": None, "message": str(e)})
            continue
        runs.setdefault(r["formula_id"], []).append(r)
    for k, raw in (values or {}).items():
        if k not in byk:
            errors.append({"key": k, "message": "Trường không có trong mẫu"})
            continue
        f = byk[k]
        if f["source"]["kind"] != "manual":
            if raw not in (None, ""):
                errors.append({"key": k, "label": f["label"], "message": "Trường này được điền tự động; không nhập tay"})
            continue
        try:
            out[k] = S.parse_value(f, raw)
        except InputError as e:
            errors.append({"key": k, "label": f["label"], "message": str(e)})
            out[k] = "" if raw is None else str(raw)
    for f in spec["fields"]:
        if f["source"]["kind"] != "calc":
            continue
        src = f["source"]
        cands = runs.get(src["formula_id"], [])
        if len(cands) > 1:
            errors.append({"key": f["key"], "label": f["label"], "message": f"Có nhiều lượt tính của {src['formula_id']}; chỉ chọn một"})
            continue
        if not cands:
            continue
        r = cands[0]
        root, name = src["path"].split(".", 1)
        data = json.loads(r["result_json"]).get("values", {}) if root == "values" else json.loads(r["inputs_json"])
        if name not in data or isinstance(data[name], (dict, list)):
            errors.append({"key": f["key"], "label": f["label"], "message": f"Lượt tính #{r['id']} không có giá trị '{src['path']}'"})
            continue
        try:
            out[f["key"]] = S.parse_value(f, data[name])
        except InputError as e:
            errors.append({"key": f["key"], "label": f["label"], "message": f"Giá trị từ lượt tính #{r['id']}: {e}"})
            continue
        flags = json.loads(r["flags_json"])
        links[f["key"]] = {"run_id": r["id"], "formula_id": r["formula_id"], "version": r["version"], "path": src["path"], "reference": _is_reference(flags), "ref_period": r["ref_period"]}
    return out, links, errors


def validate(tpl, values):
    spec = tpl["spec"]
    vals = S.compute(spec, values)
    errors, warnings = [], []
    for f in spec["fields"]:
        v = vals.get(f["key"], "")
        if f["required"] and v == "":
            errors.append({"key": f["key"], "label": f["label"], "message": "Bắt buộc nhập"})
            continue
        if v != "":
            try:
                S.parse_value({**f, "allow_negative": True} if f["source"]["kind"] == "computed" else f, v)
            except InputError as e:
                errors.append({"key": f["key"], "label": f["label"], "message": str(e)})
    byk = {f["key"]: f for f in spec["fields"]}
    for r in spec["rules"]:
        names = S.expr_names(r["expr"])
        if any(vals.get(n, "") == "" for n in names):
            warnings.append({"key": None, "message": f"Chưa kiểm tra quy tắc (thiếu dữ liệu): {r['message']}"})
            continue
        try:
            ok = S.evaluate(r["expr"], {n: S.to_num(vals[n]) for n in names})
        except InputError as e:
            errors.append({"key": None, "message": str(e)})
            continue
        if not ok:
            errors.append({"key": None, "message": r["message"]})
    return vals, errors, warnings


def label_for(tpl, links):
    lab = LABEL_INTERNAL if tpl["kind"] == "internal" else LABEL_OFFICIAL
    if tpl["status"] != "approved":
        lab = LABEL_DRAFT_TPL
    notes = []
    refs = sorted({v["run_id"] for v in links.values() if v["reference"]})
    if refs:
        notes.append("Có số liệu lấy từ kết quả tính ở mức THAM KHẢO (lượt tính " + ", ".join(f"#{x}" for x in refs) + ")")
    return lab, notes


def _filing_dict(con, r, with_tpl=False):
    d = dict(r)
    d["values"] = json.loads(d.pop("values_json"))
    d["links"] = json.loads(d.pop("links_json") or "{}")
    tpl = get_template(con, d["template_id"])
    vals, errors, warnings = validate(tpl, d["values"])
    d["values"] = vals
    d["errors"], d["warnings"] = errors, warnings
    d["label"], d["label_notes"] = label_for(tpl, d["links"])
    d["template"] = {k: tpl[k] for k in ("id", "code", "version", "name", "kind", "status")}
    if with_tpl:
        d["template"]["spec"] = tpl["spec"]
    return d


def get_filing(con, fid, user_id, is_admin, with_tpl=False):
    r = _row(con, "SELECT * FROM form_filings WHERE id=?", fid)
    if not r or (not is_admin and r["user_id"] != user_id):
        raise FormError("Không tìm thấy hồ sơ")
    return _filing_dict(con, r, with_tpl)


def list_filings(con, user_id, is_admin, all_=False, limit=100):
    con.row_factory = sqlite3.Row
    sql = "SELECT f.id, f.title, f.period, f.status, f.created_at, f.updated_at, f.user_id, t.code, t.version, t.name FROM form_filings f JOIN form_templates t ON t.id=f.template_id "
    if is_admin and all_:
        rows = con.execute(sql + "ORDER BY f.id DESC LIMIT ?", (limit,))
    else:
        rows = con.execute(sql + "WHERE f.user_id=? ORDER BY f.id DESC LIMIT ?", (user_id, limit))
    return [dict(r) for r in rows]


def create_filing(con, tid, user_id, is_admin, title, period, values, run_ids, allow_draft_template=False):
    tpl = get_template(con, tid)
    if tpl["status"] == "retired":
        raise FormError("Mẫu đã bị gỡ")
    if tpl["status"] != "approved" and not allow_draft_template:
        raise FormError("Mẫu chưa được phê duyệt")
    vals, links, errs = materialize(con, tpl, values, run_ids, user_id, is_admin)
    if any(e["key"] is None for e in errs):
        raise FormError(errs[0]["message"])
    now = now_iso()
    cur = con.execute("INSERT INTO form_filings(template_id,user_id,title,period,values_json,links_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
                      (tid, user_id, (title or "").strip()[:200] or None, (period or "").strip()[:60] or None, json.dumps(vals, ensure_ascii=False), json.dumps(links), now, now))
    con.commit()
    return get_filing(con, cur.lastrowid, user_id, is_admin), errs


def update_filing(con, fid, user_id, is_admin, title=None, period=None, values=None, run_ids=None):
    r = _row(con, "SELECT * FROM form_filings WHERE id=?", fid)
    if not r or (not is_admin and r["user_id"] != user_id):
        raise FormError("Không tìm thấy hồ sơ")
    if r["status"] != "draft":
        raise FormError("Hồ sơ đã chốt, không sửa được. Hãy tạo bản sao để chỉnh.")
    tpl = get_template(con, r["template_id"])
    cur_vals = json.loads(r["values_json"])
    kinds = {f["key"]: f["source"]["kind"] for f in tpl["spec"]["fields"]}
    manual = {k: v for k, v in cur_vals.items() if kinds.get(k) == "manual"}
    manual.update(values or {})
    old_links = json.loads(r["links_json"] or "{}")
    if run_ids is None:
        run_ids = sorted({v["run_id"] for v in old_links.values()})
    vals, links, errs = materialize(con, tpl, manual, run_ids, user_id, is_admin)
    if any(e["key"] is None for e in errs):
        raise FormError(errs[0]["message"])
    con.execute("UPDATE form_filings SET title=COALESCE(?,title), period=COALESCE(?,period), values_json=?, links_json=?, updated_at=? WHERE id=?",
                ((title or "").strip()[:200] or None if title is not None else None, (period or "").strip()[:60] or None if period is not None else None,
                 json.dumps(vals, ensure_ascii=False), json.dumps(links), now_iso(), fid))
    con.commit()
    return get_filing(con, fid, user_id, is_admin), errs


def finalize(con, fid, user_id, is_admin, by):
    f = get_filing(con, fid, user_id, is_admin)
    if f["status"] != "draft":
        raise FormError("Hồ sơ đã được chốt")
    if f["template"]["status"] != "approved":
        raise FormError("Chỉ chốt hồ sơ lập trên mẫu đã được phê duyệt")
    if f["errors"]:
        raise FormError("Còn lỗi cần sửa trước khi chốt: " + "; ".join(e["message"] for e in f["errors"][:3]))
    h = _h({"t": f["template"]["id"], "v": f["values"]})
    con.execute("UPDATE form_filings SET status='final', values_hash=?, finalized_by=?, finalized_at=?, values_json=?, updated_at=? WHERE id=?",
                (h, by, now_iso(), json.dumps(f["values"], ensure_ascii=False), now_iso(), fid))
    con.commit()
    return get_filing(con, fid, user_id, is_admin)


def clone_filing(con, fid, user_id, is_admin):
    f = get_filing(con, fid, user_id, is_admin)
    now = now_iso()
    cur = con.execute("INSERT INTO form_filings(template_id,user_id,title,period,values_json,links_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
                      (f["template"]["id"], user_id, (f["title"] or "") + " (bản sao)", f["period"], json.dumps(f["values"], ensure_ascii=False), json.dumps(f["links"]), now, now))
    con.commit()
    return get_filing(con, cur.lastrowid, user_id, is_admin)
