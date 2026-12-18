# -*- coding: utf-8 -*-
"""API Đợt 5: dashboard, sức khỏe hệ thống, sự kiện lỗi, sao lưu, ma trận phân quyền."""
import os
import shutil
import sqlite3

from flask import Response, jsonify, request, send_file

from ..legal_core import migrations as M
from . import backups, dashboard, security

VERSION = "2.0.0-dot5"


def register(app, vendor, db_path, backup_dir):
    me, need, audit, db = vendor.me, vendor.need, vendor.audit, vendor.db

    def _role_idx(u):
        return vendor.ROLES.index(u["role"])

    security.install(app, db_path)
    backups.start_scheduler(db_path, backup_dir)

    @app.get("/api/platform/dashboard")
    def p_dash():
        u = me()
        if not u:
            return jsonify(error="Cần đăng nhập"), 401
        con = db()
        return jsonify(dashboard.compute(con, is_admin=_role_idx(u) >= vendor.ROLES.index("data_admin"), uid=u["id"]))

    @app.get("/api/platform/health")
    @need("data_admin")
    def p_health():
        con = db()
        con.row_factory = sqlite3.Row
        checks = []

        def add(name, ok, detail, level=None):
            checks.append({"check": name, "ok": bool(ok), "detail": detail, "level": level or ("ok" if ok else "bad")})
        qc = con.execute("PRAGMA quick_check").fetchone()[0]
        add("Cơ sở dữ liệu toàn vẹn", qc == "ok", qc)
        cur = con.execute("SELECT max(version) FROM schema_migrations").fetchone()[0]
        want = max(m[0] for m in M.MIGRATIONS)
        add("Cấu trúc CSDL cập nhật", cur == want, f"v{cur} / v{want}")
        du = shutil.disk_usage(os.path.dirname(db_path))
        free_gb = du.free / 2**30
        add("Dung lượng ổ đĩa", free_gb >= 1, f"còn trống {free_gb:.1f} GB", None if free_gb >= 1 else ("warn" if free_gb >= 0.3 else "bad"))
        lt = backups.latest(backup_dir)
        if not lt:
            add("Có bản sao lưu", False, "chưa có bản sao lưu nào", "warn")
        else:
            add("Bản sao lưu gần nhất", lt["age_hours"] <= 48, f"{lt['name']} · {lt['age_hours']:.1f} giờ trước", None if lt["age_hours"] <= 48 else "warn")
        add("Sao lưu tự động", backups.STATE["running"] and not backups.STATE["last_error"],
            "đang chạy" if backups.STATE["running"] else "đang tắt (TAXAI_BACKUP_HOURS=0)", None if backups.STATE["running"] else "warn")
        if backups.STATE["last_error"]:
            add("Lỗi sao lưu tự động", False, backups.STATE["last_error"])
        llm = bool(os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY") or os.environ.get("ANTHROPIC_API_KEY"))
        add("Khóa AI (tùy chọn)", llm, "đã cấu hình" if llm else "chưa cấu hình → trả lời bằng trích dẫn nguyên văn, không có phần diễn giải AI", None if llm else "info")
        drift = con.execute("SELECT count(*) FROM calc_formula_versions WHERE drift=1").fetchone()[0]
        add("Công thức không bị sửa lặng lẽ", drift == 0, f"{drift} phiên bản bị lệch")
        err = con.execute("SELECT count(*) FROM system_events WHERE level='error' AND at>=datetime('now','-1 day')").fetchone()[0]
        add("Lỗi hệ thống 24 giờ", err == 0, f"{err} lỗi", None if err == 0 else "warn")
        worst = "bad" if any(c["level"] == "bad" for c in checks) else ("warn" if any(c["level"] == "warn" for c in checks) else "ok")
        return jsonify(status=worst, version=VERSION, checks=checks, db_size=os.path.getsize(db_path), migrations=cur)

    @app.get("/api/platform/events")
    @need("data_admin")
    def p_events():
        lim = min(200, int(request.args.get("limit", 50) or 50))
        return jsonify(events=db_rows("SELECT id,at,level,kind,message,user_id FROM system_events ORDER BY id DESC LIMIT ?", (lim,)))

    @app.get("/api/platform/events/<int:i>")
    @need("super_admin")
    def p_event(i):
        r = db_rows("SELECT * FROM system_events WHERE id=?", (i,))
        return (jsonify(r[0]) if r else (jsonify(error="Không tìm thấy"), 404))

    def db_rows(sql, a=()):
        c = db()
        c.row_factory = sqlite3.Row
        return [dict(r) for r in c.execute(sql, a).fetchall()]

    # ---------- sao lưu (chỉ super_admin) ----------
    def _err(e, code=400):
        return jsonify(error=str(e)), code

    @app.get("/api/admin/backups")
    @need("super_admin")
    def b_list():
        return jsonify(backups=backups.listing(db_path, backup_dir), auto={"running": backups.STATE["running"], "last_run": backups.STATE["last_run"],
                       "last_error": backups.STATE["last_error"], "hours": os.environ.get("TAXAI_BACKUP_HOURS", "24"), "keep": os.environ.get("TAXAI_BACKUP_KEEP", "7")})

    @app.post("/api/admin/backups")
    @need("super_admin")
    def b_create():
        u = me()
        try:
            info = backups.create(db_path, backup_dir, "manual", u["email"])
        except Exception as e:
            return _err(f"Sao lưu thất bại: {e}", 500)
        audit("backup.create", info["name"], info["sha256"])
        return jsonify(info)

    @app.post("/api/admin/backups/verify")
    @need("super_admin")
    def b_verify():
        try:
            return jsonify(backups.verify(db_path, backup_dir, (request.get_json(silent=True) or {}).get("name")))
        except (ValueError, FileNotFoundError) as e:
            return _err(e, 404 if isinstance(e, FileNotFoundError) else 400)

    @app.post("/api/admin/backups/restore-test")
    @need("super_admin")
    def b_restore_test():
        try:
            r = backups.restore_test(db_path, backup_dir, (request.get_json(silent=True) or {}).get("name"))
        except (ValueError, FileNotFoundError) as e:
            return _err(e, 404 if isinstance(e, FileNotFoundError) else 400)
        audit("backup.restore_test", r["name"], "ok" if r["ok"] else "FAIL")
        return jsonify(r)

    @app.get("/api/admin/backups/download")
    @need("super_admin")
    def b_download():
        try:
            p = backups.safe_path(backup_dir, request.args.get("name"))
        except (ValueError, FileNotFoundError) as e:
            return _err(e, 404 if isinstance(e, FileNotFoundError) else 400)
        audit("backup.download", os.path.basename(p))
        return send_file(p, as_attachment=True, download_name=os.path.basename(p), mimetype="application/octet-stream")

    # ---------- ma trận phân quyền: lấy từ chính các route đang chạy ----------
    @app.get("/api/platform/rbac")
    def p_rbac():
        u = me()
        if not u:
            return jsonify(error="Cần đăng nhập"), 401
        by_role = {r: [] for r in vendor.ROLES}
        for rule in app.url_map.iter_rules():
            fn = app.view_functions.get(rule.endpoint)
            role = getattr(fn, "required_role", None)
            if role and rule.rule.startswith("/api/"):
                for m in sorted(rule.methods - {"HEAD", "OPTIONS"}):
                    by_role[role].append(f"{m} {rule.rule}")
        for r in by_role:
            by_role[r].sort()
        return jsonify(me=u, roles=vendor.ROLES, endpoints=by_role,
                       meaning={"user": "Hỏi đáp, tra cứu, tính thuế, lập biểu của chính mình",
                                "legal_reviewer": "Duyệt/thu hồi công thức, duyệt mẫu, xác minh văn bản",
                                "data_admin": "Sửa dữ liệu pháp lý, xem dashboard quản trị, nhật ký, sức khỏe hệ thống",
                                "super_admin": "Sao lưu/khôi phục, đổi vai trò người dùng, xem chi tiết lỗi"})
