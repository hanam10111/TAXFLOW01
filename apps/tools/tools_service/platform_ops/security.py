# -*- coding: utf-8 -*-
"""Bảo vệ API TaxAI (Đợt 5): giới hạn tần suất truy cập, tiêu đề bảo mật, và ghi nhận lỗi hệ thống."""
import collections
import re
import sqlite3
import threading
import time
import traceback

from flask import jsonify, request, session
from werkzeug.exceptions import HTTPException

from ..legal_core.constants import now_iso

# (số lượt, cửa sổ giây) – chỉnh được bằng biến môi trường TAXAI_RATE_SCALE (ví dụ 0.5 = chặt gấp đôi, 0 = tắt)
LIMITS = {"ask": (30, 60), "heavy": (60, 60), "write": (120, 60), "read": (600, 60)}
HEAVY = re.compile(r"^/api/(admin/backups|forms2/.*/export|legal/reconcile|admin/calc|platform/backup)")
ASK = re.compile(r"^/api/ask$")


class Limiter:
    def __init__(self):
        self.hits = collections.defaultdict(collections.deque)
        self.lock = threading.Lock()

    def check(self, key, limit, window, now=None):
        now = time.monotonic() if now is None else now
        with self.lock:
            d = self.hits[key]
            while d and d[0] <= now - window:
                d.popleft()
            if len(d) >= limit:
                return False, max(1, int(window - (now - d[0])) + 1)
            d.append(now)
            if len(self.hits) > 20000:                         # không để bộ nhớ phình mãi
                for k in [k for k, v in self.hits.items() if not v or v[-1] < now - 3600][:5000]:
                    self.hits.pop(k, None)
            return True, 0


def classify(method, path):
    if ASK.match(path):
        return "ask"
    if HEAVY.match(path):
        return "heavy"
    return "read" if method in ("GET", "HEAD") else "write"


def _scale():
    import os
    try:
        return float(os.environ.get("TAXAI_RATE_SCALE", "1"))
    except ValueError:
        return 1.0


def install(app, db_path, guard_index=1):
    lim = Limiter()
    app.rate_limiter = lim

    def rate_limit():
        if not request.path.startswith("/api/"):
            return None
        sc = _scale()
        if sc <= 0:
            return None
        cls = classify(request.method, request.path)
        n, w = LIMITS[cls]
        who = f"u{session.get('uid')}" if session.get("uid") else "ip:" + (request.remote_addr or "?")
        ok, wait = lim.check((who, cls), max(1, int(n * sc)), w)
        if not ok:
            r = jsonify(error=f"Bạn thao tác quá nhanh. Vui lòng thử lại sau {wait} giây.", retry_after=wait)
            r.status_code = 429
            r.headers["Retry-After"] = str(wait)
            return r
        return None
    app.before_request_funcs.setdefault(None, []).insert(guard_index, rate_limit)

    @app.after_request
    def headers(resp):
        resp.headers.setdefault("X-Content-Type-Options", "nosniff")
        resp.headers.setdefault("Referrer-Policy", "same-origin")
        resp.headers.setdefault("X-Frame-Options", "SAMEORIGIN")              # chỉ cho nhúng trong cùng tên miền (iframe của TaxFlow)
        if request.path.startswith("/api/"):
            resp.headers.setdefault("Cache-Control", "no-store")
        return resp

    @app.errorhandler(Exception)
    def on_error(e):
        if isinstance(e, HTTPException):
            return e
        try:
            with sqlite3.connect(db_path, timeout=10) as c:
                c.execute("INSERT INTO system_events(at,level,kind,message,detail,user_id) VALUES(?,?,?,?,?,?)",
                          (now_iso(), "error", "exception", f"{request.method} {request.path}: {type(e).__name__}: {e}"[:500],
                           traceback.format_exc()[-3000:], session.get("uid")))
        except Exception:
            pass
        r = jsonify(error="Hệ thống gặp lỗi khi xử lý yêu cầu này. Lỗi đã được ghi lại để quản trị viên xem; bạn có thể thử lại sau.")
        r.status_code = 500
        return r
