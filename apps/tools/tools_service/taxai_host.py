# -*- coding: utf-8 -*-
"""Chạy TaxAI (Flask + SQLite, mã gốc để nguyên trong vendor/taxai) dưới đường dẫn /taxai, sau cổng đăng nhập của TaxFlow.

  * Chỉ ai có cookie `taxai_sso` hợp lệ (do API TaxFlow cấp, cần quyền tool:use) mới vào được.
  * Mỗi người dùng TaxFlow ↔ một tài khoản TaxAI riêng (khóa ngoài `ext_key`); đăng ký/đăng nhập nội bộ của TaxAI bị khóa.
  * Cơ sở dữ liệu pháp luật (taxai.db.gz) được giải nén vào volume ở lần chạy đầu và KHÔNG bị ghi đè khi cập nhật.

Chạy:  gunicorn -b 0.0.0.0:5000 --workers 1 --threads 4 tools_service.taxai_host:application"""
import gzip
import importlib.util
import os
import re
import secrets
import shutil
import sqlite3
import sys
import time

from flask import Response, jsonify, request, session

from . import sso
from .agents import api as agents_api
from .platform_ops import api as platform_api
from .academy import api as academy_api
from .forms import api as forms_api, builtin as forms_builtin, catalog as forms_catalog
from .calc_engine import api as calc_api, formulas as _calc_formulas, registry as calc_registry  # noqa: F401  (formulas: đăng ký công thức khi nạp)
from .legal_core import reconcile as legal_reconcile
from .legal_core import api as legal_api, migrations as legal_migrations, quality as legal_quality, relations as legal_relations

HERE = os.path.dirname(os.path.abspath(__file__))
HOME = os.path.join(os.path.dirname(HERE), "vendor", "taxai")
DATA = os.environ.get("TOOLS_DATA", "/data/tools")
STATE = os.path.join(DATA, "taxai")
DB = os.path.join(STATE, "taxai.db")
PREFIX = "/taxai"
ROLE_MAP = {"admin": "data_admin", "user": "user"}      # data_admin: sửa hiệu lực văn bản; KHÔNG đọc hội thoại của người khác (chặn bên dưới)


def ensure_db():
    os.makedirs(STATE, exist_ok=True)
    if os.path.exists(DB):
        return
    tmp = DB + ".part"
    with gzip.open(os.path.join(HOME, "data", "taxai.db.gz"), "rb") as src, open(tmp, "wb") as out:
        shutil.copyfileobj(src, out)
    os.replace(tmp, DB)


def _migrate_legal():
    """Áp dụng migration Legal Core (có sao lưu kiểm chứng trước khi sửa cấu trúc). Lần đầu: gợi ý quan hệ từ tiêu đề + chạy kiểm tra chất lượng."""
    rep = legal_migrations.migrate(DB, os.path.join(STATE, "backups"))
    with sqlite3.connect(DB, timeout=30) as c:
        c.row_factory = sqlite3.Row
        if 1 in rep["applied"] or not c.execute("SELECT 1 FROM legal_dq_runs LIMIT 1").fetchone():
            legal_relations.derive(c, "system")
            legal_quality.run(c, "system")
        if 3 in rep["applied"]:
            legal_reconcile.suggest_dates(c)                 # gợi ý ngày hiệu lực còn thiếu từ nguyên văn (chờ người duyệt)
        if 4 in rep["applied"]:
            forms_catalog.scan(c)
        fdrift = forms_builtin.sync(c)
        if fdrift:
            print("CẢNH BÁO: bảng tính nội bộ bị thay đổi so với bản đã nạp:", fdrift, flush=True)
        drift = calc_registry.sync(c)                       # ghi các phiên bản công thức; phiên bản bị sửa lặng lẽ sẽ bị đánh dấu và từ chối chạy
        if drift:
            print("CẢNH BÁO: công thức bị thay đổi mà không tăng phiên bản:", drift, flush=True)
    return rep


def _load_vendor():
    ensure_db()
    _migrate_legal()
    os.environ.update(TAXAI_HOME=HOME, TAXAI_DB=DB, TAXAI_STATE=STATE)
    os.environ["ADMIN_PASSWORD"] = secrets.token_urlsafe(24)          # tài khoản admin@local mặc định bị xóa ngay bên dưới
    spec = importlib.util.spec_from_file_location("taxai_vendor_app", os.path.join(HOME, "app.py"))
    mod = importlib.util.module_from_spec(spec)
    sys.path.insert(0, HOME)                                            # app.py import calc, qgen
    spec.loader.exec_module(mod)                                        # chạy bootstrap() + build_tfidf()
    return mod


vendor = _load_vendor()
flask_app = vendor.app
_https = (os.environ.get("APP_URL") or "").startswith("https://")
flask_app.config.update(SESSION_COOKIE_NAME="taxai_session", SESSION_COOKIE_PATH=PREFIX, SESSION_COOKIE_SECURE=_https)

with sqlite3.connect(DB) as _c:
    cols = [r[1] for r in _c.execute("PRAGMA table_info(users)")]
    if "ext_key" not in cols:
        _c.execute("ALTER TABLE users ADD COLUMN ext_key TEXT")
    _c.execute("CREATE UNIQUE INDEX IF NOT EXISTS users_ext_key ON users(ext_key)")
    _c.execute("DELETE FROM users WHERE email='admin@local' AND ext_key IS NULL")


_cache = {}


def effective_role(claimed, stored, has_super):
    """Vai trò thực tế trong TaxAI.
    - TaxFlow là nguồn quyết định quản trị: người dùng thường (claimed='user') KHÔNG được giữ quyền data_admin/super_admin.
    - Hai vai trò do super_admin gán riêng trong TaxAI (legal_reviewer, super_admin) được GIỮ NGUYÊN qua các lần đăng nhập
      (trước đây bị đặt lại về user/data_admin sau tối đa 5 phút → không ai dùng được chức năng duyệt/sao lưu).
    - Quản trị TaxFlow (claimed='data_admin') luôn tối thiểu là data_admin.
    - Chưa có super_admin nào → quản trị TaxFlow đầu tiên đăng nhập trở thành super_admin (nếu muốn khác, đổi vai trò trong mục Quản trị)."""
    order = ["user", "legal_reviewer", "data_admin", "super_admin"]
    stored = stored if stored in order else "user"
    if claimed == "data_admin":
        if stored == "super_admin":
            return "super_admin"
        return "super_admin" if not has_super else "data_admin"
    return stored if stored == "legal_reviewer" else "user"


def ensure_user(claims):
    """Tìm/tạo tài khoản TaxAI ứng với người dùng TaxFlow; trả về id."""
    k = str(claims["k"])
    claimed = ROLE_MAP.get(claims.get("r"), "user")
    hit = _cache.get(k)
    if hit and hit[1] == claimed and time.time() - hit[2] < 300:
        return hit[0]
    with sqlite3.connect(DB, timeout=15) as c:
        row = c.execute("SELECT id, role FROM users WHERE ext_key=?", (k,)).fetchone()
        has_super = bool(c.execute("SELECT 1 FROM users WHERE role='super_admin'").fetchone())
        if row:
            uid = row[0]
            role = effective_role(claimed, row[1], has_super)
            if row[1] != role:
                c.execute("UPDATE users SET role=? WHERE id=?", (role, uid))
        else:
            role = effective_role(claimed, "user", has_super)
            email = (claims.get("em") or f"{k}@taxflow.local").strip().lower()
            if c.execute("SELECT 1 FROM users WHERE email=?", (email,)).fetchone():
                local, _, dom = email.partition("@")
                email = f"{local}+{re.sub(r'[^a-z0-9]', '', k.lower())[:8]}@{dom or 'taxflow.local'}"
            now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
            uid = c.execute("INSERT INTO users(email, pw_hash, role, created_at, ext_key) VALUES(?,?,?,?,?)",
                            (email, "!sso-only", role, now, k)).lastrowid
    _cache[k] = (uid, claimed, time.time())
    return uid


_EXPIRED = ("<!doctype html><meta charset=utf-8><title>TaxAI</title><body style='font-family:sans-serif;padding:2rem'>"
            "<h3>Phiên làm việc TaxAI đã hết hạn</h3><p>Hãy mở lại từ mục <b>Công cụ → TaxAI</b> trong TaxFlow.</p>")


def _guard():
    claims = sso.verify(request.cookies.get("taxai_sso"))
    if not claims:
        if request.path.startswith(PREFIX + "/api/") or request.path.startswith("/api/"):
            return jsonify(error="Phiên TaxAI đã hết hạn. Mở lại từ mục Công cụ trong TaxFlow."), 401
        return Response(_EXPIRED, 401, mimetype="text/html")
    p = request.path
    if p in ("/api/register", "/api/login") and request.method == "POST":
        return jsonify(error="Tài khoản do TaxFlow quản lý."), 403
    if p == "/api/logout":
        return jsonify(ok=1)
    if p == "/__launch":
        return Response("Not found", 404)
    uid = ensure_user(claims)
    session["uid"] = uid
    m = re.fullmatch(r"/api/conversations/(\d+)", p)
    if m:                                       # luôn chỉ cho đọc hội thoại của chính mình (kể cả quản trị)
        c = vendor.q1("SELECT user_id FROM ai_conversations WHERE id=?", (int(m.group(1)),))
        if not c or c["user_id"] != uid:
            return jsonify(error="Không tìm thấy"), 404
    return None


flask_app.before_request_funcs.setdefault(None, []).insert(0, _guard)
legal_api.register(flask_app, vendor)
calc_api.register(flask_app, vendor)
forms_api.register(flask_app, vendor)
agents_api.register(flask_app, vendor)
platform_api.register(flask_app, vendor, DB, os.path.join(STATE, "backups"))
academy_api.register(flask_app, vendor, DB, os.path.join(HOME, "data", "questions.json"))

_ABS = re.compile(r"""(["'`])/(api|templates|static)/""")


def _index():
    with open(os.path.join(HOME, "static", "index.html"), encoding="utf-8") as f:
        html = f.read()
    html = _ABS.sub(lambda m: f"{m.group(1)}{PREFIX}/{m.group(2)}/", html)      # giao diện gốc dùng đường dẫn tuyệt đối
    return Response(html, mimetype="text/html", headers={"Cache-Control": "no-store"})


flask_app.view_functions["index"] = _index


def _root(environ, start_response):
    if environ.get("PATH_INFO") == "/healthz":
        start_response("200 OK", [("Content-Type", "text/plain")])
        return [b"ok"]
    start_response("404 Not Found", [("Content-Type", "text/plain")])
    return [b"not found"]


from werkzeug.middleware.dispatcher import DispatcherMiddleware  # noqa: E402

_dispatch = DispatcherMiddleware(_root, {PREFIX: flask_app})


def application(environ, start_response):
    # Next.js bỏ dấu "/" cuối URL (/taxai/ → /taxai); chuyển lại thành /taxai/ ở đây để Flask không tự chuyển hướng
    # (nếu chuyển hướng, trình duyệt bị đưa tới địa chỉ nội bộ của dịch vụ).
    if environ.get("PATH_INFO") == PREFIX:
        environ["PATH_INFO"] = PREFIX + "/"
    return _dispatch(environ, start_response)
