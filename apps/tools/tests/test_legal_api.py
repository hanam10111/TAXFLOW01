# -*- coding: utf-8 -*-
"""Kiểm thử API Legal Core trong ứng dụng TaxAI thật (qua cổng SSO), trên CSDL pháp luật đang phát hành."""
import os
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

P = "/taxai/api"


def client(role="admin", k="o:legal-admin", em="legal@x.vn"):
    c = Client(taxai_host.application)
    c.set_cookie("taxai_sso", sso.sign({"k": k, "em": em, "r": role, "e": time.time() + 600}), domain="localhost", path="/taxai")
    return c


def raw():
    con = sqlite3.connect(taxai_host.DB)
    con.row_factory = sqlite3.Row
    return con


class LegalApi(unittest.TestCase):
    def test_startup_migrated_with_backup_and_seeded(self):
        con = raw()
        self.assertEqual(con.execute("SELECT version FROM schema_migrations").fetchone()[0], 1)
        self.assertGreaterEqual(con.execute("SELECT count(*) FROM legal_dq_runs").fetchone()[0], 1)
        self.assertGreaterEqual(con.execute("SELECT count(*) FROM document_relationships WHERE basis='title-derived'").fetchone()[0], 30)
        bk = os.path.join(taxai_host.STATE, "backups")
        self.assertTrue([f for f in os.listdir(bk) if f.startswith("taxai-pre-migrate")])
        con.close()

    def test_read_endpoints(self):
        u = client("user", "o:legal-user", "u@x.vn")
        r = u.get(f"{P}/legal/effect?doc=1&as_of=2026-06-01")
        self.assertEqual(r.status_code, 200)
        j = r.get_json()
        self.assertIn(j["state"], ("CON_HIEU_LUC", "CHUA_CO_HIEU_LUC", "HET_HIEU_LUC", "KHONG_XAC_DINH"))
        self.assertFalse(j["verified"])
        self.assertEqual(u.get(f"{P}/legal/effect?doc=1&as_of=2026-13-01").status_code, 400)
        self.assertEqual(u.get(f"{P}/legal/effect?doc=99999&as_of=2026-06-01").status_code, 400)
        r = u.get(f"{P}/legal/as-of?date=2026-06-01")
        self.assertEqual(r.get_json()["count"], 97)
        self.assertEqual(u.get(f"{P}/legal/as-of?date=bad").status_code, 400)
        self.assertGreater(len(u.get(f"{P}/legal/timeline/1").get_json()), 0)
        d = u.get(f"{P}/legal/dashboard").get_json()
        self.assertEqual(d["docs"], 97)
        self.assertEqual(sum(d["by_state"].values()), 97)

    def test_compare_articles(self):
        con = raw()
        a, b = [r[0] for r in con.execute("SELECT id FROM articles ORDER BY id LIMIT 2")]
        con.close()
        c = client("user", "o:legal-user", "u@x.vn")
        same = c.get(f"{P}/legal/compare?a={a}&b={a}").get_json()
        self.assertEqual(same["similarity"], 1.0)
        diff = c.get(f"{P}/legal/compare?a={a}&b={b}").get_json()
        self.assertLess(diff["similarity"], 1.0)
        self.assertEqual(c.get(f"{P}/legal/compare?a={a}&b=99999999").status_code, 404)

    def test_admin_endpoints_need_role(self):
        u = client("user", "o:legal-user", "u@x.vn")
        for method, path in (("get", "/admin/legal/quality"), ("post", "/admin/legal/quality/run"), ("post", "/admin/legal/verify/1"),
                             ("post", "/admin/legal/relationships/derive"), ("get", "/admin/legal/relationships"), ("post", "/admin/legal/periods")):
            r = getattr(u, method)(P + path, json={}) if method == "post" else u.get(P + path)
            self.assertEqual(r.status_code, 403, path)

    def test_verification_flow_requires_official_source(self):
        a = client("admin")
        con = raw()
        d1, d2 = [r[0] for r in con.execute("SELECT id FROM documents WHERE effective_date IS NOT NULL ORDER BY id LIMIT 2")]
        con.close()
        body = {"status": "Còn hiệu lực", "official_source_url": "https://vbpl.vn/van-ban/test", "official_source_name": "CSDL quốc gia", "note": "kiểm thử"}
        self.assertEqual(a.post(f"{P}/admin/legal/verify/{d1}", json=body).status_code, 400)                          # thiếu cam kết đã đối chiếu
        self.assertEqual(a.post(f"{P}/admin/legal/verify/{d1}", json={**body, "confirm_compared": True, "official_source_url": "https://baocaotaichinh.vn/x"}).status_code, 400)
        r = a.post(f"{P}/admin/legal/verify/{d1}", json={**body, "confirm_compared": True})
        self.assertEqual(r.status_code, 200, r.get_data(as_text=True))
        e = a.get(f"{P}/legal/effect?doc={d1}&as_of=2099-01-01").get_json()
        self.assertTrue(e["verified"])
        self.assertEqual(a.get(f"{P}/legal/dashboard").get_json()["verified"], 1)
        # đường tắt của giao diện cũ: đổi trạng thái khi chưa có nguồn chính thức bị chặn
        r = a.post(f"{P}/admin/documents/{d2}", json={"status": "Còn hiệu lực"})
        self.assertEqual(r.status_code, 409, r.get_data(as_text=True))
        r = a.post(f"{P}/admin/documents/{d2}", json={"status": "Còn hiệu lực", "source_url": "https://baocaotaichinh.vn/x"})
        self.assertEqual(r.status_code, 409)
        r = a.post(f"{P}/admin/documents/{d2}", json={"status": "Còn hiệu lực", "source_url": "https://vbpl.vn/van-ban/test2"})
        self.assertEqual(r.status_code, 200, r.get_data(as_text=True))
        con = raw()
        row = con.execute("SELECT verification_state, official_source_url FROM documents WHERE id=?", (d2,)).fetchone()
        self.assertEqual((row[0], row[1]), ("VERIFIED", "https://vbpl.vn/van-ban/test2"))
        con.close()
        r = a.post(f"{P}/admin/documents/{d2}", json={"status": "Chưa xác minh"})                                     # hạ về chưa xác minh luôn được phép
        self.assertEqual(r.status_code, 200)
        con = raw()
        self.assertEqual(con.execute("SELECT verification_state FROM documents WHERE id=?", (d2,)).fetchone()[0], "UNVERIFIED")
        self.assertGreaterEqual(con.execute("SELECT count(*) FROM audit_logs WHERE action='verify_document'").fetchone()[0], 1)
        con.close()

    def test_relationships_quality_and_periods(self):
        a = client("admin")
        rels = a.get(f"{P}/admin/legal/relationships").get_json()
        self.assertGreater(len(rels), 0)
        self.assertTrue(all(r["basis"] == "title-derived" and r["evidence"] for r in rels))
        rid = rels[0]["id"]
        self.assertEqual(a.post(f"{P}/admin/legal/relationships/{rid}/review", json={"decision": "xyz"}).status_code, 400)
        self.assertEqual(a.post(f"{P}/admin/legal/relationships/{rid}/review", json={"decision": "accept", "note": "đã đối chiếu"}).status_code, 200)
        self.assertEqual(len(a.get(f"{P}/admin/legal/relationships?state=confirmed").get_json()), 1)
        s = a.post(f"{P}/admin/legal/quality/run", json={}).get_json()
        self.assertEqual(s["open_by_severity"]["critical"], 0)
        q = a.get(f"{P}/admin/legal/quality?severity=warning&code=LD-DATE-MISSING-EFFECTIVE").get_json()
        self.assertGreater(len(q["issues"]), 0)
        iid = q["issues"][0]["id"]
        self.assertEqual(a.post(f"{P}/admin/legal/quality/issues/{iid}", json={"state": "waived"}).status_code, 400)
        self.assertEqual(a.post(f"{P}/admin/legal/quality/issues/{iid}", json={"state": "waived", "note": "gốc không ghi"}).status_code, 200)
        rep = a.get(f"{P}/admin/legal/quality/report.md")
        self.assertEqual(rep.status_code, 200)
        self.assertIn("Báo cáo chất lượng dữ liệu", rep.get_data(as_text=True))
        con = raw()
        doc = con.execute("SELECT id FROM documents WHERE effective_date IS NOT NULL ORDER BY id DESC LIMIT 1").fetchone()[0]
        con.close()
        r = a.post(f"{P}/admin/legal/periods", json={"doc_id": doc, "valid_from": "2020-01-01", "status": "Còn hiệu lực", "basis": "Điều 1 (kiểm thử)", "verified": True})
        self.assertEqual(r.status_code, 400)                                                                            # xác minh cần nguồn chính thức
        r = a.post(f"{P}/admin/legal/periods", json={"doc_id": doc, "valid_from": "2020-01-01", "valid_to": "2099-01-01", "status": "Còn hiệu lực", "basis": "Điều 1 (kiểm thử)"})
        self.assertEqual(r.status_code, 200)
        pid = r.get_json()["id"]
        self.assertEqual(a.get(f"{P}/legal/effect?doc={doc}&as_of=2030-01-01").get_json()["basis"], "period")
        self.assertEqual(a.post(f"{P}/admin/legal/periods/{pid}/supersede", json={"reason": ""}).status_code, 400)
        self.assertEqual(a.post(f"{P}/admin/legal/periods/{pid}/supersede", json={"reason": "nhập thử"}).status_code, 200)

    def test_requires_sso(self):
        c = Client(taxai_host.application)
        self.assertEqual(c.get(f"{P}/legal/dashboard").status_code, 401)
        self.assertEqual(c.get(f"{P}/admin/legal/quality").status_code, 401)


if __name__ == "__main__":
    unittest.main()
