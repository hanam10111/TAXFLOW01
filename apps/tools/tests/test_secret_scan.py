# -*- coding: utf-8 -*-
"""Kiểm thử bộ quét bí mật (scripts/kiem-tra-bi-mat.py) và quét chính gói mã nguồn."""
import gzip
import importlib.util
import os
import shutil
import sqlite3
import subprocess
import tempfile
import unittest
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
SCRIPT = os.path.join(ROOT, "scripts", "kiem-tra-bi-mat.py")
spec = importlib.util.spec_from_file_location("scan", SCRIPT)
scan = importlib.util.module_from_spec(spec)
spec.loader.exec_module(scan)


def run(*paths):
    out = []
    for p in paths:
        scan.scan_path(p, out)
    return scan.apply_allow(out, scan.load_allow())[0]


class Scanner(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp()

    def tearDown(self):
        shutil.rmtree(self.d, ignore_errors=True)

    def w(self, name, content, mode="w"):
        p = os.path.join(self.d, name)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, mode) as f:
            f.write(content)
        return p

    def test_detects_real_looking_keys(self):
        self.w("a.py", 'KEY = "AIza' + "B" * 35 + '"\n')
        self.w("b.js", "const k = 'sk-ant-" + "a1" * 20 + "'\n")
        self.w("c.txt", "-----BEGIN RSA " + "PRIVATE KEY-----\nabc\n")
        labels = {f[2] for f in run(self.d)}
        self.assertTrue({"Khóa Google/Gemini API", "Khóa Anthropic/OpenAI API", "Khóa riêng (private key)"} <= labels, labels)

    def test_detects_hardcoded_password_and_connection_string(self):
        # ghép chuỗi lúc chạy để chính tệp kiểm thử này không bị bộ quét coi là bí mật
        self.w("a.ts", "const pass" + "word = 'Sup3rSecret99';\nconst u='post" + "gres://admin:Hunter2pw@db.internal:5432/x'\n")
        labels = [f[2] for f in run(self.d)]
        self.assertIn("Mật khẩu/bí mật gán cứng", labels)
        self.assertIn("Chuỗi kết nối có mật khẩu", labels)

    def test_ignores_placeholders_and_env_references(self):
        self.w("a.yml", "JWT_SECRET: ${JWT_SECRET:?đặt}\npassword: 'change-me-please'\nDATABASE_URL=postgresql://u:${PW}@h/db\napi_key = 'your-key-here-xx'\n")
        self.assertEqual(run(self.d), [])

    def test_env_and_key_files_flagged_but_example_is_not(self):
        self.w(".env", "A=1\n")
        self.w("server.pem", "x")
        self.w(".env.example", "A=\n")
        names = sorted(os.path.basename(f[0]) for f in run(self.d))
        self.assertEqual(names, [".env", "server.pem"])

    def test_scans_inside_zip(self):
        z = os.path.join(self.d, "pkg.zip")
        with zipfile.ZipFile(z, "w") as zf:
            zf.writestr("TaxFlow/x/.env", "SECRET=1")
            zf.writestr("TaxFlow/x/app.py", 'T="AKIA' + "A" * 16 + '"')
        r = run(z)
        self.assertEqual(len(r), 2)
        self.assertTrue(all(f[0].startswith("pkg.zip!") for f in r))

    def test_bundled_database_with_users_is_flagged(self):
        db = os.path.join(self.d, "t.db")
        con = sqlite3.connect(db)
        con.execute("CREATE TABLE users(id INTEGER, email TEXT, pw_hash TEXT)")
        con.execute("INSERT INTO users VALUES(1,'a@b.c','h')")
        con.commit()
        con.close()
        with open(db, "rb") as f, gzip.open(os.path.join(self.d, "x.db.gz"), "wb") as g:
            g.write(f.read())
        os.remove(db)
        r = run(self.d)
        self.assertTrue(any("chứa tài khoản người dùng" in f[2] for f in r), r)

    def test_allowlist_never_hides_real_api_keys(self):
        p = self.w("apps/api/test/helpers.ts", 'const k="AIza' + "C" * 35 + '"\n')
        self.assertTrue(run(p))
        rules = [("helpers.ts", "x")]
        out = []
        scan.scan_path(p, out)
        self.assertTrue(scan.apply_allow(out, rules)[0])


class RepositoryIsClean(unittest.TestCase):
    def test_tracked_files_have_no_secrets(self):
        try:
            files = subprocess.run(["git", "ls-files"], cwd=ROOT, capture_output=True, text=True, check=True).stdout.split("\n")
        except Exception:
            self.skipTest("không có git (đang chạy từ gói giải nén)")
        files = [os.path.join(ROOT, f) for f in files if f]
        out = []
        for p in files:
            scan.scan_path(p, out)
        left = scan.apply_allow(out, scan.load_allow())[0]
        self.assertEqual(left, [], left)


if __name__ == "__main__":
    unittest.main()
