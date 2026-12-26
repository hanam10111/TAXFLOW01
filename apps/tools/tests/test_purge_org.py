# -*- coding: utf-8 -*-
"""Xóa dữ liệu TaxAI theo tổ chức: chỉ cần thư viện chuẩn (dùng đúng lược đồ thật của TaxAI + migration)."""
import json
import os
import sqlite3
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [ROOT]

from tools_service.legal_core import migrations  # noqa: E402
from tools_service.platform_ops import purge_org  # noqa: E402

A = "11111111-1111-4111-8111-111111111111"
B = "22222222-2222-4222-8222-222222222222"


class PurgeOrg(unittest.TestCase):
    def setUp(self):
        self.data = tempfile.mkdtemp(prefix="purge_")
        os.makedirs(os.path.join(self.data, "taxai"))
        os.makedirs(os.path.join(self.data, "purge"))
        self.db = os.path.join(self.data, "taxai", "taxai.db")
        con = sqlite3.connect(self.db)
        with open(os.path.join(ROOT, "vendor", "taxai", "schema.sql"), encoding="utf-8") as f:
            for stmt in f.read().split(";"):
                try:
                    con.execute(stmt)
                except sqlite3.OperationalError:
                    pass                       # bảng FTS phụ thuộc tùy chọn biên dịch
        con.execute("ALTER TABLE users ADD COLUMN ext_key TEXT")
        for name in dir(migrations):
            if name.startswith("m00") and name != "m001_legal_core":
                getattr(migrations, name)(con)
        for uid, org in ((1, A), (2, B)):
            con.execute("INSERT INTO users(id, email, ext_key) VALUES(?,?,?)", (uid, "u%d@x.vn" % uid, org + ":u"))
            con.execute("INSERT INTO ai_conversations(id, user_id, title) VALUES(?,?,'t')", (uid, uid))
            con.execute("INSERT INTO ai_messages(id, conv_id, content) VALUES(?,?,'m')", (uid, uid))
            con.execute("INSERT INTO ai_citations(message_id) VALUES(?)", (uid,))
            con.execute("INSERT INTO form_filings(id, template_id, user_id, values_json, created_at, updated_at) VALUES(?,1,?,'{}','n','n')", (uid, uid))
            con.execute("INSERT INTO form_exports(filing_id, fmt, sha256, size, created_at) VALUES(?,'x','h',1,'n')", (uid,))
            con.execute("INSERT INTO ac_exams(user_id, qids_json, created_at) VALUES(?,'[]','n')", (uid,))
            con.execute("INSERT INTO learning_progress(user_id) VALUES(?)", (uid,))
        con.commit()
        con.close()

    def counts(self, table):
        con = sqlite3.connect(self.db)
        try:
            return con.execute("SELECT COUNT(*) FROM %s" % table).fetchone()[0]
        finally:
            con.close()

    def test_only_that_org(self):
        with open(os.path.join(self.data, "purge", A + ".json"), "w") as f:
            json.dump({"orgId": A}, f)
        purge_org.process_requests(self.data)
        self.assertEqual(os.listdir(os.path.join(self.data, "purge")), [])
        for table in ("users", "ai_conversations", "ai_messages", "ai_citations", "form_filings", "form_exports", "ac_exams", "learning_progress"):
            self.assertEqual(self.counts(table), 1, table)
        con = sqlite3.connect(self.db)
        self.assertEqual(con.execute("SELECT ext_key FROM users").fetchone()[0], B + ":u")
        con.close()

    def test_rejects_bad_id(self):
        for bad in ("", "%", "../x", A + "%"):
            self.assertRaises(ValueError, purge_org.purge_org, self.db, bad)
        self.assertEqual(self.counts("users"), 2)


if __name__ == "__main__":
    unittest.main()
