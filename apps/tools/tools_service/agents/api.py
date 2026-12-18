# -*- coding: utf-8 -*-
"""API hệ thống Agent: thay /api/ask bằng quy trình Master Agent; thêm /api/agents/registry và /api/agents/tasks."""
from flask import jsonify, request

from . import master


def register(app, vendor):
    me, need, db = vendor.me, vendor.need, vendor.db

    def _intercept():
        if request.method == "POST" and request.path == "/api/ask":
            j = request.get_json(silent=True) or {}
            out, code = master.ask(vendor, j, me())
            return jsonify(out), code
        return None

    # chạy SAU lớp bảo vệ SSO
    app.before_request_funcs.setdefault(None, []).append(_intercept)

    @app.get("/api/agents/registry")
    def agents_registry():
        if not me():
            return jsonify(error="Cần đăng nhập"), 401
        return jsonify(agents=master.AGENTS, llm_configured=master.llm_configured(),
                       note="Không có khóa AI thì trợ lý vẫn tra cứu, tính toán và tra mẫu bằng quy trình xác định; chỉ thiếu phần diễn giải bằng AI.")

    @app.get("/api/agents/tasks")
    def agents_tasks():
        u = me()
        if not u:
            return jsonify(error="Cần đăng nhập"), 401
        c = db()
        import sqlite3
        c.row_factory = sqlite3.Row
        admin = vendor.ROLES.index(u["role"]) >= vendor.ROLES.index("data_admin")
        mid = request.args.get("message_id", type=int)
        where, a = [], []
        if not (admin and request.args.get("all") == "1"):
            where.append("user_id=?"); a.append(u["id"])
        if mid:
            where.append("message_id=?"); a.append(mid)
        rows = c.execute("SELECT id,conv_id,message_id,user_id,agent,action,status,summary,ms,created_at FROM agent_tasks" + (" WHERE " + " AND ".join(where) if where else "") + " ORDER BY id DESC LIMIT 200", a).fetchall()
        return jsonify(items=[dict(r) for r in rows])
