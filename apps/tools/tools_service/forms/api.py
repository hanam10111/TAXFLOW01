# -*- coding: utf-8 -*-
"""API biểu mẫu (Đợt 3), gắn vào ứng dụng Flask của TaxAI."""
import hashlib
import json
import sqlite3

from flask import Response, jsonify, request

from ..calc_engine.money import InputError
from . import catalog, engine, export


def register(app, vendor):
    me, need, audit, db = vendor.me, vendor.need, vendor.audit, vendor.db

    def _u():
        u = me()
        return u, (vendor.ROLES.index(u["role"]) >= vendor.ROLES.index("data_admin")) if u else False

    def err(e, code=400):
        return jsonify(error=str(e)), code

    def login():
        return (None if me() else (jsonify(error="Cần đăng nhập"), 401))

    # ---------- danh mục (từ văn bản pháp luật) ----------
    @app.get("/api/forms2/catalog")
    def f_catalog():
        if login():
            return login()
        return jsonify(items=catalog.listing(db(), request.args.get("q")), note="Danh mục suy ra từ nguyên văn văn bản trong cơ sở dữ liệu. Chỉ là danh mục viện dẫn: chưa phải cấu trúc mẫu biểu và chưa được đối chiếu với mẫu chính thức.")

    @app.get("/api/forms2/catalog/<path:code>")
    def f_catalog_detail(code):
        if login():
            return login()
        return jsonify(catalog.detail(db(), code))

    @app.post("/api/admin/forms2/catalog/scan")
    @need("legal_reviewer")
    def f_catalog_scan():
        n = catalog.scan(db())
        audit("forms.catalog_scan", "form_catalog", f"rows={n}")
        return jsonify(rows=n)

    # ---------- mẫu ----------
    @app.get("/api/forms2/templates")
    def f_templates():
        if login():
            return login()
        u, adm = _u()
        reviewer = vendor.ROLES.index(u["role"]) >= vendor.ROLES.index("legal_reviewer")
        return jsonify(items=engine.list_templates(db(), approved_only=not (reviewer and request.args.get("all") == "1")))

    @app.get("/api/forms2/templates/<int:i>")
    def f_template(i):
        if login():
            return login()
        u, adm = _u()
        try:
            t = engine.get_template(db(), i)
        except engine.FormError as e:
            return err(e, 404)
        if t["status"] != "approved" and vendor.ROLES.index(u["role"]) < vendor.ROLES.index("legal_reviewer"):
            return err("Không tìm thấy mẫu", 404)
        return jsonify(t)

    def _tpl_args(j):
        return dict(legal_basis=j.get("legal_basis"), official_source_url=j.get("official_source_url"), valid_from=j.get("valid_from"), valid_to=j.get("valid_to"), xsd_text=j.get("xsd_text"))

    @app.post("/api/admin/forms2/templates")
    @need("legal_reviewer")
    def f_tpl_create():
        j = request.get_json(silent=True) or {}
        try:
            tid = engine.create_template(db(), j.get("code"), j.get("name"), j.get("kind", "internal"), j.get("spec"), me()["email"], **_tpl_args(j))
        except engine.FormError as e:
            return err(e)
        audit("forms.template_create", f"templates/{tid}", f"{j.get('code')} {j.get('kind')}")
        return jsonify(id=tid)

    @app.put("/api/admin/forms2/templates/<int:i>")
    @need("legal_reviewer")
    def f_tpl_update(i):
        j = request.get_json(silent=True) or {}
        try:
            engine.update_template(db(), i, me()["email"], j.get("name"), j.get("spec"), **_tpl_args(j))
        except engine.FormError as e:
            return err(e)
        audit("forms.template_update", f"templates/{i}")
        return jsonify(ok=1)

    @app.post("/api/admin/forms2/templates/<int:i>/new-version")
    @need("legal_reviewer")
    def f_tpl_newver(i):
        try:
            tid = engine.new_version(db(), i, me()["email"])
        except engine.FormError as e:
            return err(e)
        audit("forms.template_new_version", f"templates/{tid}", f"from {i}")
        return jsonify(id=tid)

    @app.post("/api/admin/forms2/templates/<int:i>/approve")
    @need("legal_reviewer")
    def f_tpl_approve(i):
        j = request.get_json(silent=True) or {}
        try:
            engine.approve_template(db(), i, me()["email"], j.get("note"), j.get("confirm_compared") is True)
        except engine.FormError as e:
            return err(e)
        audit("forms.template_approve", f"templates/{i}", j.get("note") or "")
        return jsonify(ok=1)

    @app.post("/api/admin/forms2/templates/<int:i>/retire")
    @need("legal_reviewer")
    def f_tpl_retire(i):
        j = request.get_json(silent=True) or {}
        try:
            engine.retire_template(db(), i, me()["email"], j.get("note"))
        except engine.FormError as e:
            return err(e)
        audit("forms.template_retire", f"templates/{i}", j.get("note") or "")
        return jsonify(ok=1)

    # ---------- hồ sơ lập biểu ----------
    @app.get("/api/forms2/filings")
    def f_filings():
        if login():
            return login()
        u, adm = _u()
        return jsonify(items=engine.list_filings(db(), u["id"], adm, request.args.get("all") == "1"))

    @app.post("/api/forms2/filings")
    def f_filing_create():
        if login():
            return login()
        u, adm = _u()
        j = request.get_json(silent=True) or {}
        reviewer = vendor.ROLES.index(u["role"]) >= vendor.ROLES.index("legal_reviewer")
        try:
            f, errs = engine.create_filing(db(), int(j.get("template_id", 0)), u["id"], adm, j.get("title"), j.get("period"), j.get("values") or {}, j.get("calc_run_ids") or [],
                                           allow_draft_template=reviewer and j.get("preview") is True)
        except (engine.FormError, ValueError, TypeError) as e:
            return err(e)
        audit("forms.filing_create", f"filings/{f['id']}", f"template={j.get('template_id')}")
        return jsonify(filing=f, input_errors=errs)

    @app.get("/api/forms2/filings/<int:i>")
    def f_filing(i):
        if login():
            return login()
        u, adm = _u()
        try:
            return jsonify(engine.get_filing(db(), i, u["id"], adm, with_tpl=True))
        except engine.FormError as e:
            return err(e, 404)

    @app.put("/api/forms2/filings/<int:i>")
    def f_filing_update(i):
        if login():
            return login()
        u, adm = _u()
        j = request.get_json(silent=True) or {}
        try:
            f, errs = engine.update_filing(db(), i, u["id"], adm, j.get("title"), j.get("period"), j.get("values"), j.get("calc_run_ids"))
        except (engine.FormError, ValueError, TypeError) as e:
            return err(e)
        return jsonify(filing=f, input_errors=errs)

    @app.post("/api/forms2/filings/<int:i>/finalize")
    def f_filing_final(i):
        if login():
            return login()
        u, adm = _u()
        try:
            f = engine.finalize(db(), i, u["id"], adm, u["email"])
        except engine.FormError as e:
            return err(e, 409)
        audit("forms.filing_finalize", f"filings/{i}", f["values_hash"])
        return jsonify(filing=f)

    @app.post("/api/forms2/filings/<int:i>/clone")
    def f_filing_clone(i):
        if login():
            return login()
        u, adm = _u()
        try:
            return jsonify(filing=engine.clone_filing(db(), i, u["id"], adm))
        except engine.FormError as e:
            return err(e, 404)

    @app.get("/api/forms2/filings/<int:i>/export.<fmt>")
    def f_filing_export(i, fmt):
        if login():
            return login()
        u, adm = _u()
        try:
            f = engine.get_filing(db(), i, u["id"], adm, with_tpl=True)
            tpl = engine.get_template(db(), f["template"]["id"])
            xsd = db().execute("SELECT xsd_text FROM form_templates WHERE id=?", (tpl["id"],)).fetchone()[0]
            if fmt == "xml" and xsd and f["errors"]:
                return err("Còn lỗi trong hồ sơ; không xuất XML theo XSD khi dữ liệu chưa hợp lệ: " + "; ".join(e["message"] for e in f["errors"][:3]), 409)
            data, ext, mime = export.export(db(), f, xsd, tpl, fmt)
        except engine.FormError as e:
            return err(e, 404)
        except export.ExportError as e:
            return err(e, 422)
        c = db()
        c.execute("INSERT INTO form_exports(filing_id,fmt,sha256,size,label,by_user,created_at) VALUES(?,?,?,?,?,?,?)", (i, ext, hashlib.sha256(data).hexdigest(), len(data), f["label"], u["email"], engine.now_iso()))
        c.commit()
        audit("forms.export", f"filings/{i}", ext)
        name = f"{tpl['code']}-{i}.{ext}".replace("/", "-")
        return Response(data, mimetype=mime, headers={"Content-Disposition": f'attachment; filename="{name}"', "X-Form-Label": "see-file", "Cache-Control": "no-store"})
