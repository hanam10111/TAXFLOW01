# -*- coding: utf-8 -*-
"""API đối chiếu nguyên văn + gợi ý ngày hiệu lực trong ứng dụng TaxAI thật (qua SSO)."""
import os
import re
import sqlite3
import sys
import tempfile
import time
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
os.environ.setdefault("TOOLS_DATA", tempfile.mkdtemp(prefix="taxai_"))
os.environ.setdefault("JWT_SECRET", "x" * 40)
sys.path[:0] = [ROOT]

from werkzeug.test import Client  # noqa: E402

from tools_service import sso, taxai_host  # noqa: E402
from tools_service.legal_core import reconcile  # noqa: E402

P = "/taxai/api"
URL = "https://vbpl.vn/van-ban/x"


def client(role="admin", k="o:rc-admin", em="rc@x.vn"):
    c = Client(taxai_host.application)
    c.set_cookie("taxai_sso", sso.sign({"k": k, "em": em, "r": role, "e": time.time() + 600}), domain="localhost", path="/taxai")
    return c


def own_text(doc_id):
    con = sqlite3.connect(taxai_host.DB)
    con.row_factory = sqlite3.Row
    arts = [a for a in con.execute("SELECT art_no, title, body FROM articles WHERE doc_id=? ORDER BY id", (doc_id,)) if re.fullmatch(r"\d+[a-zA-Z]?", a["art_no"] or "")]
    con.close()
    return "\n".join(f"Điều {a['art_no']}. {a['title'] or 'x'}\n" + "\n".join(x for x in reconcile.strip_trailing_headings(a["body"] or "") if x) for a in arts)


class ReconcileApi(unittest.TestCase):
    def test_migration3_and_startup_suggestions(self):
        con = sqlite3.connect(taxai_host.DB)
        self.assertEqual([r[0] for r in con.execute("SELECT version FROM schema_migrations ORDER BY version")], [1, 2, 3, 4, 5, 6, 7])
        self.assertGreater(con.execute("SELECT count(*) FROM legal_date_suggestions").fetchone()[0], 0)
        con.close()

    def test_roles(self):
        u = client("user", "o:rc-user", "ru@x.vn")
        for method, path in (("post", "/admin/legal/reconcile/1"), ("get", "/admin/legal/reconcile/runs"), ("get", "/admin/legal/reconcile/coverage"),
                             ("post", "/admin/legal/dates/suggest"), ("get", "/admin/legal/dates"), ("post", "/admin/legal/dates/1")):
            r = u.post(P + path, json={}) if method == "post" else u.get(P + path)
            self.assertEqual(r.status_code, 403, path)

    def test_reconcile_flow_does_not_verify(self):
        a = client()
        con = sqlite3.connect(taxai_host.DB)
        did = con.execute("SELECT d.id FROM documents d WHERE d.verification_state='UNVERIFIED' AND (SELECT count(*) FROM articles x WHERE x.doc_id=d.id)>=3 ORDER BY d.id DESC LIMIT 1").fetchone()[0]
        con.close()
        txt = own_text(did)
        r = a.post(f"{P}/admin/legal/reconcile/{did}", json={"official_text": txt, "source_url": URL, "source_name": "Cổng test"})
        self.assertEqual(r.status_code, 200, r.get_data(as_text=True))
        j = r.get_json()
        self.assertEqual(j["verdict"], "KHOP_HOAN_TOAN")
        con = sqlite3.connect(taxai_host.DB)
        self.assertEqual(con.execute("SELECT verification_state FROM documents WHERE id=?", (did,)).fetchone()[0], "UNVERIFIED")
        con.close()
        # bản 'chính thức' có thêm nội dung lạ → phát hiện khác biệt
        j2 = a.post(f"{P}/admin/legal/reconcile/{did}", json={"official_text": txt.replace("Điều", "Điều", 1) + " BỔ SUNG LẠ", "source_url": URL}).get_json()
        self.assertEqual(j2["verdict"], "KHAC_BIET")
        self.assertEqual(a.post(f"{P}/admin/legal/reconcile/{did}", json={"official_text": txt, "source_url": "https://baocaotaichinh.vn/x"}).status_code, 400)
        runs = a.get(f"{P}/admin/legal/reconcile/runs?doc={did}").get_json()
        self.assertGreaterEqual(len(runs), 2)
        self.assertEqual(a.get(f"{P}/admin/legal/reconcile/runs/{runs[0]['id']}").status_code, 200)
        self.assertEqual(a.get(f"{P}/admin/legal/reconcile/runs/999999").status_code, 404)
        cov = a.get(f"{P}/admin/legal/reconcile/coverage").get_json()
        self.assertEqual(cov["total"], 97)
        self.assertGreater(cov["articles_with_stray_headings"], 0)
        # xác minh thủ công: phản hồi cảnh báo nếu bản đối chiếu mới nhất không "khớp hoàn toàn"
        v = a.post(f"{P}/admin/legal/verify/{did}", json={"status": "Còn hiệu lực", "official_source_url": URL, "confirm_compared": True, "note": "test"}).get_json()
        self.assertEqual(v["reconcile_verdict"], "KHAC_BIET")
        self.assertIn("chưa có biên bản", v["warning"])

    def test_date_suggestion_endpoints(self):
        a = client()
        pending = a.get(f"{P}/admin/legal/dates").get_json()
        self.assertTrue(pending)
        sid = pending[0]["id"]
        self.assertEqual(a.post(f"{P}/admin/legal/dates/{sid}", json={"decision": "accept", "note": " "}).status_code, 400)
        self.assertEqual(a.post(f"{P}/admin/legal/dates/{sid}", json={"decision": "xyz", "note": "x"}).status_code, 400)
        self.assertEqual(a.post(f"{P}/admin/legal/dates/{sid}", json={"decision": "reject", "note": "chưa chắc chắn"}).status_code, 200)
        self.assertEqual(a.post(f"{P}/admin/legal/dates/{sid}", json={"decision": "reject", "note": "lần hai"}).status_code, 400)
        self.assertEqual(a.post(f"{P}/admin/legal/dates/suggest").get_json()["new"], 0)


if __name__ == "__main__":
    unittest.main()
