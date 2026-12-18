# -*- coding: utf-8 -*-
"""API Tax Calculation Engine, gắn vào ứng dụng Flask của TaxAI.
- Chặn (trước route cũ) POST /api/calc/<tên> và GET /api/calc/tncn cho các công thức đã có phiên bản; công thức chưa chuyển vẫn chạy bằng bộ cũ (float), được ghi rõ.
- Endpoint mới: /api/calc/registry, /api/calc/runs, /api/admin/calc/{approve,revoke}."""
import datetime
import json
import sqlite3

from flask import jsonify, request

from . import registry, runner
from .money import InputError, fmt_num, jsonable

ALIASES = {"cham_nop": "tien_cham_nop"}
LEGACY_NOTE = "Công thức này chưa được chuyển sang bộ tính Decimal có phiên bản (đang dùng bộ cũ, số thực): chỉ mang tính tham khảo."


def register(app, vendor):
    me, need, audit, db = vendor.me, vendor.need, vendor.audit, vendor.db

    def _user_id():
        u = me()
        return u["id"] if u else None

    def _out(res):
        return jsonable(res)

    def _refuse(e):
        return jsonify(error=str(e)), e.code

    def _intercept():
        path = request.path
        if request.method == "POST" and path.startswith("/api/calc/"):
            name = ALIASES.get(path[len("/api/calc/"):], path[len("/api/calc/"):])
            if name not in registry.FORMULAS:
                return None
            if not me():
                return jsonify(error="Cần đăng nhập"), 401
            try:
                res = runner.run(db(), name, request.get_json(silent=True) or {}, _user_id())
            except runner.CalcRefused as e:
                return _refuse(e)
            except (InputError, ValueError, TypeError) as e:
                return jsonify(error="Dữ liệu nhập không hợp lệ: " + str(e)), 400
            return jsonify(_out(res))
        if request.method == "GET" and path == "/api/calc/tncn":
            return _tncn_get()
        return None

    def _tncn_get():
        """Giữ nguyên hình dạng trả về mà giao diện cũ cần (đơn vị nhập: triệu đồng/tháng), nhưng tính bằng bộ Decimal có phiên bản."""
        if not me():
            return jsonify(error="Cần đăng nhập"), 401
        try:
            inc = request.args.get("income", "0")
            ins = request.args.get("insurance", "0") or "0"
            inputs = {"mode": "month", "income": runner_millions(inc), "insurance": runner_millions(ins), "dependents": request.args.get("dependents", "0") or "0"}
            if request.args.get("tax_year"):
                inputs["tax_year"] = request.args["tax_year"]
            if inputs["income"] <= 0:
                return jsonify(error="Thu nhập phải > 0"), 400
            res = runner.run(db(), "tncn_luong", {k: (str(v) if not isinstance(v, str) else v) for k, v in inputs.items()}, _user_id())
        except runner.CalcRefused as e:
            return _refuse(e)
        except (InputError, ValueError) as e:
            return jsonify(error="Tham số không hợp lệ: " + str(e)), 400
        v = res["values"]
        out = {"income": v["income"], "insurance": v["insurance"], "dependents": v["dependents"], "self_deduction": v["self_deduction"], "dep_deduction": v["dep_deduction"],
               "taxable": v["taxable"], "steps": [{"from_": p["from"], "to": p["to"], "amount": p["amount"], "rate": p["rate"], "tax": p["tax"]} for p in v["brackets"]],
               "tax": v["tax"], "net": v["net"], "basis": "Luật Thuế TNCN theo phiên bản công thức " + res["version_title"] + " (căn cứ: " + "; ".join(res["basis"]) + ")",
               "assumptions": res["assumptions"], "version": res["version"], "valid_from": res["valid_from"], "valid_to": res["valid_to"], "flags": res["flags"], "label": res["label"],
               "label_reasons": res["label_reasons"], "run_id": res.get("run_id")}
        return jsonify(_out(out))

    def runner_millions(s):
        from decimal import Decimal, InvalidOperation
        try:
            x = Decimal(str(s).strip())
        except InvalidOperation:
            raise InputError("Tham số không phải số")
        if not x.is_finite() or x < 0:
            raise InputError("Tham số không hợp lệ")
        return x * 1000000

    # chạy SAU lớp bảo vệ SSO (lớp đó đã thiết lập phiên đăng nhập)
    app.before_request_funcs.setdefault(None, []).append(_intercept)

    @app.get("/api/calc/registry")
    def calc_registry():
        if not me():
            return jsonify(error="Cần đăng nhập"), 401
        c = db()
        registry.sync(c)
        items = registry.listing(c)
        legacy = sorted(set(vendor.CALC.REGISTRY) - set(ALIASES) - set(registry.FORMULAS)) if hasattr(vendor, "CALC") else []
        return jsonify(items=_out(items), legacy_float=legacy, legacy_note=LEGACY_NOTE)

    @app.get("/api/calc/runs")
    def calc_runs():
        u = me()
        if not u:
            return jsonify(error="Cần đăng nhập"), 401
        c = db()
        c.row_factory = sqlite3.Row
        admin = vendor.ROLES.index(u["role"]) >= vendor.ROLES.index("data_admin")
        scope_all = admin and request.args.get("all") == "1"
        try:
            lim = max(1, min(200, int(request.args.get("limit", 50))))
        except ValueError:
            lim = 50
        rows = c.execute(f"SELECT id,user_id,formula_id,version,ref_period,inputs_json,result_json,flags_json,created_at FROM calc_runs {'' if scope_all else 'WHERE user_id=?'} ORDER BY id DESC LIMIT ?",
                         ((lim,) if scope_all else (u["id"], lim))).fetchall()
        return jsonify(items=[{**dict(r), "inputs": json.loads(r["inputs_json"]), "result": json.loads(r["result_json"]), "flags": json.loads(r["flags_json"])} for r in rows])

    @app.post("/api/admin/calc/approve")
    @need("legal_reviewer")
    def calc_approve():
        j = request.get_json(silent=True) or {}
        u = me()
        try:
            note = (j.get("note") or "").strip()
            if not note:
                return jsonify(error="Bắt buộc ghi chú: đã kiểm tra công thức với văn bản nào, bằng phép tính độc lập nào"), 400
            if j.get("confirm_tested") is not True:
                return jsonify(error="Cần xác nhận đã đối chiếu kết quả với phép tính độc lập (confirm_tested)"), 400
            c = db()
            registry.sync(c)
            registry.approve(c, j.get("formula_id"), int(j.get("version", 0)), u["email"], note)
        except (ValueError, TypeError) as e:
            return jsonify(error=str(e)), 400
        audit("calc.approve", f"{j.get('formula_id')} v{j.get('version')}", note)
        return jsonify(ok=True)

    @app.post("/api/admin/calc/revoke")
    @need("legal_reviewer")
    def calc_revoke():
        j = request.get_json(silent=True) or {}
        try:
            registry.revoke(db(), j.get("formula_id"), int(j.get("version", 0)), me()["email"], j.get("note"))
        except (ValueError, TypeError) as e:
            return jsonify(error=str(e)), 400
        audit("calc.revoke", f"{j.get('formula_id')} v{j.get('version')}", j.get("note") or "")
        return jsonify(ok=True)
