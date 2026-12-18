# -*- coding: utf-8 -*-
"""Kiểm thử Đợt 5: dashboard, sức khỏe, phân quyền (RBAC), sao lưu/khôi phục thử, giới hạn tần suất, ghi nhận lỗi."""
import os
import re
import sqlite3
import sys
import tempfile
import time
import unittest
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
os.environ.setdefault("TOOLS_DATA", tempfile.mkdtemp(prefix="taxai_"))
os.environ.setdefault("JWT_SECRET", "x" * 40)
sys.path[:0] = [ROOT]

from werkzeug.test import Client  # noqa: E402

from tools_service import sso, taxai_host  # noqa: E402
from tools_service.platform_ops import backups, dashboard, security  # noqa: E402

P = "/taxai/api"
DB = taxai_host.DB
BK = os.path.join(taxai_host.STATE, "backups")


def client(role="user", k="o:pl-user", em="pl@x.vn"):
    c = Client(taxai_host.application)
    c.set_cookie("taxai_sso", sso.sign({"k": k, "em": em, "r": role, "e": time.time() + 600}), domain="localhost", path="/taxai")
    return c


def super_client():
    """TaxFlow chỉ cấp 2 vai trò (user/admin → data_admin); nâng tài khoản thử lên super_admin trực tiếp trong CSDL kiểm thử."""
    c = client("admin", "o:pl-super", "plsuper@x.vn")
    c.get(f"{P}/me")
    with sqlite3.connect(DB) as con:
        con.execute("UPDATE users SET role='super_admin' WHERE email='plsuper@x.vn'")
    return c


def sql(q, a=()):
    with sqlite3.connect(DB) as con:
        return con.execute(q, a).fetchall()


def setUpModule():
    """Có sẵn một super_admin để các bài kiểm tra không phụ thuộc vào ai đăng nhập đầu tiên."""
    with sqlite3.connect(DB) as con:
        if not con.execute("SELECT 1 FROM users WHERE role='super_admin'").fetchone():
            con.execute("INSERT INTO users(email,pw_hash,role,created_at,ext_key) VALUES('seed-super@x.vn','!sso-only','super_admin','2026-01-01T00:00:00Z','o:seed-super')")


class RoleResolution(unittest.TestCase):
    def test_effective_role_rules(self):
        f = taxai_host.effective_role
        self.assertEqual(f("user", "user", True), "user")
        self.assertEqual(f("user", "legal_reviewer", True), "legal_reviewer")      # vai trò do super_admin gán được giữ
        self.assertEqual(f("user", "super_admin", True), "user")                    # hết là quản trị TaxFlow → mất quyền
        self.assertEqual(f("user", "data_admin", True), "user")
        self.assertEqual(f("data_admin", "user", True), "data_admin")
        self.assertEqual(f("data_admin", "super_admin", True), "super_admin")       # không bị hạ cấp mỗi 5 phút
        self.assertEqual(f("data_admin", "legal_reviewer", True), "data_admin")
        self.assertEqual(f("data_admin", "user", False), "super_admin")             # chưa có super_admin → người đầu tiên

    def test_elevated_role_survives_relogin(self):
        c = client("admin", "o:keep-super", "keepsuper@x.vn")
        c.get(f"{P}/me")
        with sqlite3.connect(DB) as con:
            con.execute("UPDATE users SET role='super_admin' WHERE email='keepsuper@x.vn'")
        taxai_host._cache.clear()                                                    # như khi hết 5 phút
        self.assertEqual(c.get(f"{P}/me").get_json()["role"], "super_admin")
        # TaxFlow thu quyền quản trị → mất cả quyền super_admin
        c2 = client("user", "o:keep-super", "keepsuper@x.vn")
        taxai_host._cache.clear()
        self.assertEqual(c2.get(f"{P}/me").get_json()["role"], "user")

    def test_legal_reviewer_survives_relogin(self):
        c = client("user", "o:keep-rev", "keeprev@x.vn")
        c.get(f"{P}/me")
        with sqlite3.connect(DB) as con:
            con.execute("UPDATE users SET role='legal_reviewer' WHERE email='keeprev@x.vn'")
        taxai_host._cache.clear()
        self.assertEqual(c.get(f"{P}/me").get_json()["role"], "legal_reviewer")


class Dashboard(unittest.TestCase):
    def test_numbers_match_database(self):
        j = client().get(f"{P}/platform/dashboard").get_json()
        self.assertEqual(j["legal"]["total"], sql("SELECT count(*) FROM documents")[0][0])
        self.assertEqual(j["legal"]["verified"] + j["legal"]["unverified"], j["legal"]["total"])
        self.assertEqual(j["formulas"]["versions"], sql("SELECT count(*) FROM calc_formula_versions")[0][0])
        self.assertEqual(j["formulas"]["approved"] + j["formulas"]["unapproved"], j["formulas"]["versions"])
        self.assertEqual(j["forms"]["templates"], sql("SELECT count(*) FROM form_templates")[0][0])
        self.assertEqual(sum(j["legal"]["by_status"].values()), j["legal"]["total"])

    def test_alerts_are_real(self):
        j = client().get(f"{P}/platform/dashboard").get_json()
        if j["formulas"]["unapproved"]:
            self.assertTrue(any(a["area"] == "formula" and "THAM KHẢO" in a["text"] for a in j["alerts"]))
        if j["legal"]["verified"] == 0 and j["legal"]["total"]:
            self.assertTrue(any("Chưa có văn bản nào được người xác minh" in a["text"] for a in j["alerts"]))

    def test_user_does_not_see_admin_data(self):
        u = client().get(f"{P}/platform/dashboard").get_json()
        a = client("admin", "o:pl-adm", "pladm@x.vn").get(f"{P}/platform/dashboard").get_json()
        self.assertNotIn("users", u)
        self.assertIn("users", a)
        self.assertTrue(all("email" not in x for x in u["activity"]))

    def test_requires_login(self):
        self.assertEqual(Client(taxai_host.application).get(f"{P}/platform/dashboard").status_code, 401)

    def test_ai_stats_follow_data(self):
        c = client(k="o:pl-ai", em="plai@x.vn")
        before = c.get(f"{P}/platform/dashboard").get_json()["ai"]["questions"]
        c.post(f"{P}/ask", json={"question": "Thuế suất thuế GTGT phổ thông là bao nhiêu"})
        self.assertEqual(c.get(f"{P}/platform/dashboard").get_json()["ai"]["questions"], before + 1)


class Health(unittest.TestCase):
    def test_permissions(self):
        self.assertEqual(client().get(f"{P}/platform/health").status_code, 403)
        self.assertEqual(client().get(f"{P}/platform/events").status_code, 403)

    def test_health_content(self):
        j = client("admin", "o:pl-adm", "pladm@x.vn").get(f"{P}/platform/health").get_json()
        names = {c["check"] for c in j["checks"]}
        self.assertIn("Cơ sở dữ liệu toàn vẹn", names)
        self.assertIn("Cấu trúc CSDL cập nhật", names)
        self.assertEqual(next(c for c in j["checks"] if c["check"] == "Cơ sở dữ liệu toàn vẹn")["ok"], True)
        self.assertEqual(next(c for c in j["checks"] if c["check"] == "Sao lưu tự động")["detail"], "đang chạy")
        self.assertIn(j["status"], ("ok", "warn", "bad"))

    def test_health_flags_formula_drift(self):
        with sqlite3.connect(DB) as con:
            con.execute("UPDATE calc_formula_versions SET drift=1 WHERE id=(SELECT min(id) FROM calc_formula_versions)")
        try:
            j = client("admin", "o:pl-adm", "pladm@x.vn").get(f"{P}/platform/health").get_json()
            d = next(c for c in j["checks"] if c["check"].startswith("Công thức không bị sửa"))
            self.assertFalse(d["ok"])
            self.assertEqual(j["status"], "bad")
        finally:
            with sqlite3.connect(DB) as con:
                con.execute("UPDATE calc_formula_versions SET drift=0")


class Rbac(unittest.TestCase):
    ROLES = ["user", "legal_reviewer", "data_admin", "super_admin"]

    def rules(self):
        out = []
        for rule in taxai_host.flask_app.url_map.iter_rules():
            if not rule.rule.startswith("/api/"):
                continue
            fn = taxai_host.flask_app.view_functions[rule.endpoint]
            out.append((rule, getattr(fn, "required_role", None)))
        return out

    def test_every_admin_endpoint_is_protected(self):
        for rule, role in self.rules():
            if rule.rule.startswith("/api/admin/"):
                self.assertIsNotNone(role, f"{rule.rule} thiếu kiểm tra quyền")

    def test_lower_roles_are_refused_and_anonymous_gets_401(self):
        anon = Client(taxai_host.application)
        checked = 0
        for rule, role in self.rules():
            if not role:
                continue
            path = P + re.sub(r"<[^>]+>", "1", rule.rule[4:])
            path = "/taxai" + re.sub(r"<[^>]+>", "1", rule.rule)
            for m in sorted(rule.methods - {"HEAD", "OPTIONS"}):
                self.assertEqual(anon.open(path, method=m, json={}).status_code, 401, f"{m} {path}")
                for r in self.ROLES[:self.ROLES.index(role)]:
                    # TaxFlow chỉ cấp user/admin; hai vai trò giữa đặt thẳng trong CSDL
                    em = f"rb-{r}@x.vn"
                    c = client("user", f"o:rb-{r}", em)
                    c.get(f"{P}/me")
                    with sqlite3.connect(DB) as con:
                        con.execute("UPDATE users SET role=? WHERE email=?", (r, em))
                    resp = c.open(path, method=m, json={})
                    self.assertEqual(resp.status_code, 403, f"{r} không được gọi {m} {path} (nhận {resp.status_code})")
                    checked += 1
        self.assertGreater(checked, 30)

    def test_matrix_endpoint_lists_real_routes(self):
        j = client().get(f"{P}/platform/rbac").get_json()
        self.assertIn("POST /api/admin/backups", j["endpoints"]["super_admin"])
        self.assertIn("POST /api/admin/calc/approve", j["endpoints"]["legal_reviewer"])
        self.assertEqual(j["me"]["role"], "user")


class Backups(unittest.TestCase):
    def test_permissions(self):
        c = client("admin", "o:pl-adm", "pladm@x.vn")                 # data_admin: không đủ quyền sao lưu
        self.assertEqual(c.get(f"{P}/admin/backups").status_code, 403)
        self.assertEqual(c.post(f"{P}/admin/backups", json={}).status_code, 403)

    def test_create_verify_restore_test_and_tamper(self):
        c = super_client()
        r = c.post(f"{P}/admin/backups", json={})
        self.assertEqual(r.status_code, 200, r.get_data(as_text=True))
        info = r.get_json()
        name = info["name"]
        self.assertIn(name, [b["name"] for b in c.get(f"{P}/admin/backups").get_json()["backups"]])
        v = c.post(f"{P}/admin/backups/verify", json={"name": name}).get_json()
        self.assertTrue(v["ok"], v)
        t = c.post(f"{P}/admin/backups/restore-test", json={"name": name}).get_json()
        self.assertTrue(t["ok"], t)
        self.assertEqual(t["tables"]["documents"]["backup"], sql("SELECT count(*) FROM documents")[0][0])
        # sao lưu có khôi phục thật ra tệp riêng và đọc được dữ liệu
        dl = c.get(f"{P}/admin/backups/download?name={name}")
        self.assertTrue(dl.get_data()[:15] == b"SQLite format 3")
        # làm hỏng bản sao lưu → kiểm tra phải báo lỗi (không im lặng)
        with open(os.path.join(BK, name), "r+b") as f:
            f.seek(4096 * 3)
            f.write(b"\x00" * 64)
        bad = c.post(f"{P}/admin/backups/verify", json={"name": name}).get_json()
        self.assertFalse(bad["ok"])
        self.assertTrue(any(not x["ok"] and "sha256" in x["check"] for x in bad["checks"]))

    def test_path_traversal_refused(self):
        c = super_client()
        for bad in ("../taxai.db", "taxai-manual-20200101-000000.db/../../x", "/etc/passwd", "taxai-manual-x.db"):
            self.assertIn(c.post(f"{P}/admin/backups/verify", json={"name": bad}).status_code, (400, 404))
            self.assertIn(c.get(f"{P}/admin/backups/download", query_string={"name": bad}).status_code, (400, 404))

    def test_prune_only_removes_old_auto_backups(self):
        d = tempfile.mkdtemp()
        for n in ("taxai-auto-20240101-000001.db", "taxai-auto-20240101-000002.db", "taxai-auto-20240101-000003.db",
                  "taxai-manual-20240101-000001.db", "taxai-pre-migrate-v6-20240101-000001.db"):
            open(os.path.join(d, n), "w").write("x")
        gone = backups.prune(DB, d, 2)
        self.assertEqual(gone, ["taxai-auto-20240101-000001.db"])
        self.assertEqual(len(os.listdir(d)), 4)

    def test_restore_test_never_touches_live_db(self):
        c = super_client()
        name = c.post(f"{P}/admin/backups", json={}).get_json()["name"]
        before = sql("SELECT count(*) FROM audit_logs")[0][0]
        mt = os.path.getmtime(DB)
        c.post(f"{P}/admin/backups/restore-test", json={"name": name})
        # chỉ được ghi thêm nhật ký thao tác; CSDL không bị thay bằng bản sao lưu
        self.assertEqual(sql("SELECT count(*) FROM audit_logs")[0][0], before + 1)
        self.assertFalse(os.path.exists(DB + ".before-restore"))

    def test_restore_test_accepts_backup_made_before_first_migration(self):
        """Bản sao lưu tự động trước lần nâng cấp đầu tiên chưa có bảng schema_migrations: vẫn phải khôi phục thử được (lỗi thật bắt được qua giao diện)."""
        from tools_service.legal_core import migrations as M
        d = tempfile.mkdtemp()
        live, bdir = os.path.join(d, "live.db"), os.path.join(d, "bk")
        os.makedirs(bdir)
        old = os.path.join(bdir, "taxai-pre-migrate-v1-20240101-000000.db")
        for path, with_mig in ((live, True), (old, False)):
            con = sqlite3.connect(path)
            for t in M.CORE_TABLES + ("users", "ai_messages", "calc_runs", "form_filings"):
                con.execute(f"CREATE TABLE {t}(id INTEGER)")
            con.execute("INSERT INTO documents VALUES(1)")
            if with_mig:
                con.execute("CREATE TABLE schema_migrations(version INTEGER, name TEXT, applied_at TEXT)")
                con.execute("INSERT INTO schema_migrations VALUES(6,'x','y')")
            con.commit()
            con.close()
        r = backups.restore_test(live, bdir, os.path.basename(old))
        self.assertTrue(r["ok"], r)

    def test_restore_test_fails_when_core_table_missing(self):
        from tools_service.legal_core import migrations as M
        d = tempfile.mkdtemp()
        live, bdir = os.path.join(d, "live.db"), os.path.join(d, "bk")
        os.makedirs(bdir)
        bad = os.path.join(bdir, "taxai-manual-20240101-000000.db")
        for path in (live, bad):
            con = sqlite3.connect(path)
            for t in M.CORE_TABLES:
                if path == bad and t == "articles":
                    continue
                con.execute(f"CREATE TABLE {t}(id INTEGER)")
            con.execute("CREATE TABLE schema_migrations(version INTEGER, name TEXT, applied_at TEXT)")
            con.commit()
            con.close()
        r = backups.restore_test(live, bdir, os.path.basename(bad))
        self.assertFalse(r["ok"])

    def test_migration_backup_exists_and_scheduler_ran(self):
        self.assertTrue(any(f.startswith("taxai-auto-") for f in os.listdir(BK)))


class Limits(unittest.TestCase):
    def test_limiter_window(self):
        L = security.Limiter()
        res = [L.check("k", 3, 60, now=100.0 + i) for i in range(4)]
        self.assertEqual([r[0] for r in res], [True, True, True, False])
        self.assertGreater(res[3][1], 0)
        self.assertTrue(L.check("k", 3, 60, now=170.0)[0])            # hết cửa sổ → cho qua lại

    def test_ask_rate_limited_with_friendly_message(self):
        c = client(k="o:pl-rate", em="plrate@x.vn")
        with mock.patch.dict(os.environ, {"TAXAI_RATE_SCALE": "0.1"}):        # 30 → 3 lượt/phút
            codes = [c.post(f"{P}/ask", json={"question": "thuế suất GTGT"}).status_code for _ in range(5)]
        self.assertEqual(codes[:3], [200, 200, 200])
        self.assertEqual(codes[3:], [429, 429])
        r = c.post(f"{P}/ask", json={"question": "x"})
        self.assertEqual(r.status_code, 200)                                   # tắt giới hạn tạm thời → lại bình thường, không bị khóa vĩnh viễn

    def test_other_users_not_affected(self):
        a = client(k="o:pl-ra", em="plra@x.vn")
        b = client(k="o:pl-rb", em="plrb@x.vn")
        with mock.patch.dict(os.environ, {"TAXAI_RATE_SCALE": "0.1"}):
            for _ in range(4):
                a.post(f"{P}/ask", json={"question": "thuế suất GTGT"})
            self.assertEqual(b.post(f"{P}/ask", json={"question": "thuế suất GTGT"}).status_code, 200)

    def test_security_headers(self):
        r = client().get(f"{P}/me")
        self.assertEqual(r.headers["X-Content-Type-Options"], "nosniff")
        self.assertEqual(r.headers["X-Frame-Options"], "SAMEORIGIN")
        self.assertEqual(r.headers["Cache-Control"], "no-store")


class ErrorMonitoring(unittest.TestCase):
    def test_exception_is_logged_and_friendly(self):
        c = client("admin", "o:pl-adm", "pladm@x.vn")
        n0 = sql("SELECT count(*) FROM system_events")[0][0]
        with mock.patch.object(taxai_host.vendor, "search_chunks", side_effect=RuntimeError("boom-test")):
            r = c.get(f"{P}/search?q=thue")
        self.assertEqual(r.status_code, 500)
        self.assertIn("Hệ thống gặp lỗi", r.get_json()["error"])
        self.assertNotIn("boom-test", r.get_data(as_text=True))               # không lộ chi tiết kỹ thuật cho người dùng
        self.assertEqual(sql("SELECT count(*) FROM system_events")[0][0], n0 + 1)
        ev = c.get(f"{P}/platform/events").get_json()["events"][0]
        self.assertIn("boom-test", ev["message"])
        self.assertEqual(client().get(f"{P}/platform/events").status_code, 403)
        self.assertEqual(c.get(f"{P}/platform/events/{ev['id']}").status_code, 403)       # chi tiết (stack trace) chỉ super_admin
        self.assertIn("RuntimeError", super_client().get(f"{P}/platform/events/{ev['id']}").get_json()["detail"])

    def test_http_errors_not_swallowed(self):
        self.assertEqual(client().get(f"{P}/documents/99999999").status_code, 404)


if __name__ == "__main__":
    unittest.main()


class CliRoundTrip(unittest.TestCase):
    """Sao lưu → làm hỏng dữ liệu → khôi phục bằng dòng lệnh → dữ liệu trở lại (kiểm chứng quy trình khôi phục thật)."""

    def setUp(self):
        from tools_service.platform_ops import cli
        self.cli = cli
        self.d = tempfile.mkdtemp()
        os.makedirs(os.path.join(self.d, "taxai"))
        self.db = os.path.join(self.d, "taxai", "taxai.db")
        from tools_service.legal_core import migrations as M
        con = sqlite3.connect(self.db)
        for t in M.CORE_TABLES + ("users", "ai_messages", "calc_runs", "form_filings"):
            con.execute(f"CREATE TABLE {t}(id INTEGER, v TEXT)")
        con.execute("CREATE TABLE schema_migrations(version INTEGER, name TEXT, applied_at TEXT)")
        con.execute("INSERT INTO schema_migrations VALUES(6,'platform','x')")
        con.execute("CREATE TABLE backup_log(id INTEGER PRIMARY KEY, at TEXT, kind TEXT, name TEXT, size INTEGER, sha256 TEXT, ok INTEGER, detail TEXT, by_user TEXT)")
        for i in range(5):
            con.execute("INSERT INTO documents VALUES(?,?)", (i, "văn bản %d" % i))
        con.commit()
        con.close()
        self.env = mock.patch.dict(os.environ, {"TOOLS_DATA": self.d})
        self.env.start()
        self.lines = []

    def tearDown(self):
        self.env.stop()

    def run_cli(self, *a):
        self.lines = []
        return self.cli.main(list(a), out=self.lines.append)

    def count(self):
        with sqlite3.connect(self.db) as c:
            return c.execute("SELECT count(*) FROM documents").fetchone()[0]

    def test_backup_damage_restore(self):
        self.assertEqual(self.run_cli("backup"), 0)
        name = __import__("json").loads(self.lines[0])["name"]
        self.assertEqual(self.run_cli("verify", name), 0)
        self.assertEqual(self.run_cli("restore-test", name), 0)
        with sqlite3.connect(self.db) as c:                     # "thảm họa": mất hết văn bản
            c.execute("DELETE FROM documents")
        self.assertEqual(self.count(), 0)
        self.assertEqual(self.run_cli("restore", name), 3)       # chưa có --yes → từ chối, không đụng dữ liệu
        self.assertEqual(self.count(), 0)
        self.assertEqual(self.run_cli("restore", name, "--yes"), 0)
        self.assertEqual(self.count(), 5)
        self.assertTrue(os.path.exists(self.db + ".before-restore"))   # bản trước khi khôi phục vẫn được giữ

    def test_restore_refuses_corrupt_backup_and_keeps_live_data(self):
        self.run_cli("backup")
        name = __import__("json").loads(self.lines[0])["name"]
        bp = os.path.join(self.d, "taxai", "backups", name)
        with open(bp, "r+b") as f:
            f.write(b"NOT A SQLITE FILE" * 100)
        self.assertEqual(self.run_cli("restore", name, "--yes"), 1)
        self.assertEqual(self.count(), 5)

    def test_export_is_consistent_snapshot(self):
        out = os.path.join(self.d, "snap.db")
        self.assertEqual(self.run_cli("export", out), 0)
        with sqlite3.connect(out) as c:
            self.assertEqual(c.execute("SELECT count(*) FROM documents").fetchone()[0], 5)

    def test_path_names_outside_backup_dir_rejected_for_verify(self):
        with self.assertRaises(ValueError):
            self.run_cli("verify", "../taxai.db")
