# -*- coding: utf-8 -*-
"""Sao lưu / kiểm chứng khôi phục cơ sở dữ liệu TaxAI (Đợt 5).
- create(): sao lưu nóng (sqlite backup API) + kiểm tra toàn vẹn + đối chiếu số bản ghi + ghi sha256 vào nhật ký.
- verify(): kiểm tra lại một bản đã có (tệp còn nguyên? sha256 khớp nhật ký? integrity_check ok?).
- restore_test(): khôi phục THỬ ra tệp tạm (không đụng CSDL đang chạy) và đối chiếu với CSDL hiện tại.
- Khôi phục thật vào CSDL đang chạy chỉ làm bằng dòng lệnh (legal_core.cli --restore) khi dịch vụ đã dừng."""
import datetime
import hashlib
import os
import re
import shutil
import sqlite3
import tempfile
import threading
import time

from ..legal_core import migrations as M
from ..legal_core.constants import now_iso

NAME_RE = re.compile(r"^taxai-[a-z0-9-]+-\d{8}-\d{6}\.db$")
_LOCK = threading.Lock()


def _sha(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def safe_path(backup_dir, name):
    """Chỉ chấp nhận đúng tên tệp sao lưu do hệ thống tạo (chống đọc tệp tùy ý)."""
    if not isinstance(name, str) or not NAME_RE.match(name):
        raise ValueError("Tên bản sao lưu không hợp lệ")
    p = os.path.join(backup_dir, name)
    if not os.path.isfile(p):
        raise FileNotFoundError("Không thấy bản sao lưu này")
    return p


def create(db_path, backup_dir, kind="manual", by="system"):
    with _LOCK:
        t0 = time.time()
        path = M.backup(db_path, backup_dir, kind)         # đã kiểm tra integrity_check + số bản ghi; lỗi → không để lại tệp
        name = os.path.basename(path)
        info = {"name": name, "size": os.path.getsize(path), "sha256": _sha(path), "kind": kind, "ms": int((time.time() - t0) * 1000)}
        with sqlite3.connect(db_path, timeout=30) as c:
            c.execute("INSERT INTO backup_log(at,kind,name,size,sha256,ok,detail,by_user) VALUES(?,?,?,?,?,?,?,?)",
                      (now_iso(), kind, name, info["size"], info["sha256"], 1, None, by))
        return info


def prune(db_path, backup_dir, keep):
    """Chỉ xóa bản TỰ ĐỘNG cũ vượt quá `keep`; không bao giờ xóa bản thủ công hoặc bản trước migration."""
    if keep <= 0 or not os.path.isdir(backup_dir):
        return []
    autos = sorted(f for f in os.listdir(backup_dir) if NAME_RE.match(f) and f.startswith("taxai-auto-"))
    gone = []
    for f in autos[:-keep]:
        try:
            os.remove(os.path.join(backup_dir, f))
            gone.append(f)
        except OSError:
            pass
    return gone


def listing(db_path, backup_dir):
    log = {}
    with sqlite3.connect(db_path, timeout=30) as c:
        c.row_factory = sqlite3.Row
        for r in c.execute("SELECT name, at, by_user, sha256, size FROM backup_log ORDER BY id"):
            log[r["name"]] = dict(r)
    out = []
    if os.path.isdir(backup_dir):
        for f in sorted(os.listdir(backup_dir), reverse=True):
            if not NAME_RE.match(f):
                continue
            p = os.path.join(backup_dir, f)
            st = os.stat(p)
            kind = f.split("-")[1] if f.count("-") >= 3 else "?"
            e = log.get(f, {})
            out.append({"name": f, "kind": kind, "size": st.st_size, "mtime": datetime.datetime.fromtimestamp(st.st_mtime, datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                        "logged": bool(e), "by": e.get("by_user")})
    return out


def verify(db_path, backup_dir, name):
    p = safe_path(backup_dir, name)
    res = {"name": name, "checks": [], "ok": True}

    def chk(label, ok, detail=""):
        res["checks"].append({"check": label, "ok": bool(ok), "detail": detail})
        res["ok"] = res["ok"] and bool(ok)
    sha = _sha(p)
    with sqlite3.connect(db_path, timeout=30) as c:
        row = c.execute("SELECT sha256 FROM backup_log WHERE name=? ORDER BY id DESC LIMIT 1", (name,)).fetchone()
    if row:
        chk("sha256 khớp nhật ký lúc tạo", row[0] == sha, "" if row[0] == sha else "tệp đã bị thay đổi sau khi sao lưu")
    else:
        chk("có trong nhật ký sao lưu", False, "bản này không do hệ thống ghi nhận (không thể đối chiếu sha256)")
    try:
        con = sqlite3.connect(f"file:{p}?mode=ro", uri=True)
        try:
            ic = con.execute("PRAGMA integrity_check").fetchone()[0]
            chk("PRAGMA integrity_check", ic == "ok", ic)
            chk("đọc được bảng văn bản", con.execute("SELECT count(*) FROM documents").fetchone()[0] >= 0)
        finally:
            con.close()
    except sqlite3.Error as e:
        chk("mở được tệp SQLite", False, str(e))
    res["sha256"] = sha
    return res


def restore_test(db_path, backup_dir, name):
    """Khôi phục thử ra thư mục tạm: nếu làm được và số liệu khớp thì bản sao lưu dùng được. Không ghi gì vào CSDL đang chạy."""
    p = safe_path(backup_dir, name)
    res = {"name": name, "ok": True, "checks": [], "tables": {}}

    def chk(label, ok, detail=""):
        res["checks"].append({"check": label, "ok": bool(ok), "detail": detail})
        res["ok"] = res["ok"] and bool(ok)
    tmp = tempfile.mkdtemp(prefix="taxai-restore-test-")
    try:
        target = os.path.join(tmp, "restored.db")
        try:
            M.restore(p, target)
            chk("khôi phục ra tệp tạm", True)
        except Exception as e:
            chk("khôi phục ra tệp tạm", False, str(e))
            return res
        r = sqlite3.connect(target)
        live = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
        try:
            chk("integrity_check bản khôi phục", r.execute("PRAGMA integrity_check").fetchone()[0] == "ok")
            def _ver(c):          # bản sao lưu trước lần nâng cấp đầu tiên chưa có bảng schema_migrations → coi là v0
                try:
                    return c.execute("SELECT max(version) FROM schema_migrations").fetchone()[0] or 0
                except sqlite3.Error:
                    return 0
            ver_r, ver_l = _ver(r), _ver(live)
            chk("phiên bản cấu trúc CSDL", ver_r <= ver_l, f"bản sao lưu v{ver_r} · hiện tại v{ver_l}")
            for t in M.CORE_TABLES + ("users", "ai_messages", "calc_runs", "form_filings"):
                try:
                    a = r.execute(f"SELECT count(*) FROM {t}").fetchone()[0]
                except sqlite3.Error:
                    a = None
                try:
                    b = live.execute(f"SELECT count(*) FROM {t}").fetchone()[0]
                except sqlite3.Error:
                    b = None
                res["tables"][t] = {"backup": a, "live": b}
            # dữ liệu pháp luật lõi không được ít hơn trong bản sao lưu so với hiện tại (nếu khác chỉ báo, không coi là lỗi)
            for t in M.CORE_TABLES:
                x = res["tables"][t]
                if x["backup"] is None:
                    chk(f"có bảng {t}", False)
            diff = {t: v for t, v in res["tables"].items() if v["backup"] != v["live"]}
            res["differs_from_live"] = diff
            res["note"] = ("Bản sao lưu khác CSDL hiện tại ở: " + ", ".join(diff) + " (bình thường nếu có dữ liệu mới sau khi sao lưu).") if diff else "Khớp hoàn toàn với CSDL hiện tại."
        finally:
            r.close()
            live.close()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    return res


def latest(backup_dir):
    items = [f for f in (os.listdir(backup_dir) if os.path.isdir(backup_dir) else []) if NAME_RE.match(f)]
    if not items:
        return None
    best = max(items, key=lambda f: os.path.getmtime(os.path.join(backup_dir, f)))
    return {"name": best, "age_hours": (time.time() - os.path.getmtime(os.path.join(backup_dir, best))) / 3600}


STATE = {"running": False, "last_error": None, "last_run": None}


def start_scheduler(db_path, backup_dir, hours=None, keep=None):
    """Sao lưu tự động theo chu kỳ (mặc định 24 giờ; TAXAI_BACKUP_HOURS=0 để tắt). Nhiều tiến trình chạy cùng lúc vẫn an toàn:
    chỉ sao lưu khi bản gần nhất đã cũ hơn chu kỳ."""
    hours = float(os.environ.get("TAXAI_BACKUP_HOURS", "24")) if hours is None else hours
    keep = int(os.environ.get("TAXAI_BACKUP_KEEP", "7")) if keep is None else keep
    if hours <= 0 or STATE["running"]:
        return False

    def loop():
        while True:
            try:
                autos = [f for f in os.listdir(backup_dir)] if os.path.isdir(backup_dir) else []
                last_auto = max((os.path.getmtime(os.path.join(backup_dir, f)) for f in autos if f.startswith("taxai-auto-") and NAME_RE.match(f)), default=0)
                if time.time() - last_auto >= hours * 3600 - 60:
                    create(db_path, backup_dir, "auto", "scheduler")
                    prune(db_path, backup_dir, keep)
                    STATE["last_run"] = now_iso()
                STATE["last_error"] = None
            except Exception as e:          # không để luồng chết im lặng
                STATE["last_error"] = f"{type(e).__name__}: {e}"
            time.sleep(min(3600, max(60, hours * 3600 / 4)))
    STATE["running"] = True
    threading.Thread(target=loop, name="taxai-backup", daemon=True).start()
    return True
