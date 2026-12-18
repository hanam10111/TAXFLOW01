# -*- coding: utf-8 -*-
"""Kiểm thử API biểu mẫu (Đợt 3) qua cổng SSO thật: phân quyền, riêng tư giữa người dùng, xuất tệp, nhật ký."""
import io
import json
import os
import sqlite3
import sys
import tempfile
import time
import unittest
import xml.etree.ElementTree as ET

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
os.environ.setdefault("TOOLS_DATA", tempfile.mkdtemp(prefix="taxai_"))
os.environ.setdefault("JWT_SECRET", "x" * 40)
sys.path[:0] = [ROOT]

from werkzeug.test import Client  # noqa: E402

from tools_service import sso, taxai_host  # noqa: E402

P = "/taxai/api"


def client(role, k, em):
    c = Client(taxai_host.application)
    c.set_cookie("taxai_sso", sso.sign({"k": k, "em": em, "r": role, "e": time.time() + 600}), domain="localhost", path="/taxai")
    return c


def user(n=1):
    return client("user", f"o:forms-user{n}", f"fu{n}@x.vn")


def admin():
    return client("admin", "o:forms-admin", "fa@x.vn")


def tid(c, code):
    items = c.get(f"{P}/forms2/templates").get_json()["items"]
    return next(t["id"] for t in items if t["code"] == code)


class FormsApi(unittest.TestCase):
    def test_requires_login(self):
        c = Client(taxai_host.application)
        for path in ("/forms2/templates", "/forms2/catalog", "/forms2/filings"):
            self.assertIn(c.get(P + path).status_code, (401, 403, 302), path)
        self.assertIn(c.post(P + "/forms2/filings", json={}).status_code, (401, 403, 302))

    def test_user_sees_only_approved_templates_and_cannot_admin(self):
        u = user()
        items = u.get(f"{P}/forms2/templates").get_json()["items"]
        self.assertTrue(items and all(t["status"] == "approved" for t in items))
        self.assertEqual(u.get(f"{P}/forms2/templates?all=1").get_json()["items"], items)       # người dùng thường không xem được mẫu nháp bằng ?all=1
        body = {"code": "API-1", "name": "x", "kind": "internal", "spec": {"fields": [{"key": "a", "label": "A", "type": "money"}]}}
        self.assertIn(u.post(f"{P}/admin/forms2/templates", json=body).status_code, (401, 403))
        self.assertIn(u.post(f"{P}/admin/forms2/catalog/scan").status_code, (401, 403))
        self.assertIn(u.post(f"{P}/admin/forms2/templates/1/approve", json={"note": "x"}).status_code, (401, 403))

    def test_designer_flow_through_api(self):
        a = admin()
        body = {"code": "API-2", "name": "Mẫu qua API", "kind": "internal",
                "spec": {"fields": [{"key": "a", "label": "A", "type": "money", "required": True}, {"key": "b", "label": "B", "type": "money"},
                                    {"key": "t", "label": "Tổng", "type": "money", "source": {"kind": "computed", "expr": "a + b"}}]}}
        r = a.post(f"{P}/admin/forms2/templates", json=body)
        self.assertEqual(r.status_code, 200, r.get_data(as_text=True))
        i = r.get_json()["id"]
        self.assertNotIn("API-2", [t["code"] for t in user().get(f"{P}/forms2/templates").get_json()["items"]])            # mẫu nháp ẩn với người dùng thường
        self.assertEqual(user().get(f"{P}/forms2/templates/{i}").status_code, 404)
        self.assertEqual(user().post(f"{P}/forms2/filings", json={"template_id": i, "values": {}}).status_code, 400)       # chưa duyệt: chưa lập được
        bad = a.post(f"{P}/admin/forms2/templates", json={**body, "code": "API-3", "spec": {"fields": [{"key": "a", "label": "A", "type": "money", "source": {"kind": "computed", "expr": "a"}}]}})
        self.assertEqual(bad.status_code, 400)                                                                               # tự tham chiếu → lỗi
        self.assertEqual(a.post(f"{P}/admin/forms2/templates/{i}/approve", json={"note": ""}).status_code, 400)
        self.assertEqual(a.post(f"{P}/admin/forms2/templates/{i}/approve", json={"note": "Đã thử"}).status_code, 200)
        self.assertEqual(a.put(f"{P}/admin/forms2/templates/{i}", json={"name": "đổi"}).status_code, 400)                    # đã duyệt: bất biến
        f = user().post(f"{P}/forms2/filings", json={"template_id": i, "title": "Hồ sơ 1", "period": "2026", "values": {"a": "1,000", "b": 500}})
        self.assertEqual(f.status_code, 200, f.get_data(as_text=True))
        fj = f.get_json()["filing"]
        self.assertEqual(fj["values"]["t"], "1500")

    def test_filing_privacy_and_autofill_and_exports(self):
        u1, u2 = user(1), user(2)
        calc = u1.post(f"{P}/calc/tncn_luong", json={"tax_year": 2026, "income": 30000000, "insurance": 2000000, "dependents": 1}).get_json()
        rid = calc["run_id"]
        t = tid(u1, "NB-TNCN-LUONG")
        # người khác không dùng được lượt tính của mình
        self.assertEqual(u2.post(f"{P}/forms2/filings", json={"template_id": t, "values": {"ho_ten": "B"}, "calc_run_ids": [rid]}).status_code, 400)
        r = u1.post(f"{P}/forms2/filings", json={"template_id": t, "title": "Tháng 1", "period": "2026-01", "values": {"ho_ten": "Nguyễn Văn A", "thue_phai_nop": "1"}, "calc_run_ids": [rid]})
        self.assertEqual(r.status_code, 200, r.get_data(as_text=True))
        j = r.get_json()
        fid = j["filing"]["id"]
        self.assertEqual(j["filing"]["values"]["thue_phai_nop"], "315000")
        self.assertTrue(j["input_errors"])                                               # cố gõ đè trường tự điền bị báo
        self.assertEqual(u2.get(f"{P}/forms2/filings/{fid}").status_code, 404)
        self.assertEqual(u2.put(f"{P}/forms2/filings/{fid}", json={"title": "x"}).status_code, 400)
        self.assertEqual(u2.get(f"{P}/forms2/filings/{fid}/export.xlsx").status_code, 404)
        self.assertEqual(u2.post(f"{P}/forms2/filings/{fid}/finalize").status_code, 409)
        self.assertNotIn(fid, [x["id"] for x in u2.get(f"{P}/forms2/filings").get_json()["items"]])
        self.assertIn(fid, [x["id"] for x in u1.get(f"{P}/forms2/filings").get_json()["items"]])
        # xuất
        x = u1.get(f"{P}/forms2/filings/{fid}/export.xlsx")
        self.assertEqual(x.status_code, 200)
        from openpyxl import load_workbook
        wb = load_workbook(io.BytesIO(x.get_data()))
        self.assertIn("Mẫu", wb.sheetnames)
        p = u1.get(f"{P}/forms2/filings/{fid}/export.pdf")
        self.assertEqual((p.status_code, p.get_data()[:5]), (200, b"%PDF-"))
        m = u1.get(f"{P}/forms2/filings/{fid}/export.xml")
        self.assertEqual(ET.fromstring(m.get_data()).find("thue_phai_nop").text, "315000")
        self.assertEqual(u1.get(f"{P}/forms2/filings/{fid}/export.docx").status_code, 422)
        # chốt, rồi bất biến
        fin = u1.post(f"{P}/forms2/filings/{fid}/finalize")
        self.assertEqual(fin.status_code, 200, fin.get_data(as_text=True))
        self.assertEqual(u1.put(f"{P}/forms2/filings/{fid}", json={"title": "sửa"}).status_code, 400)
        self.assertEqual(u1.post(f"{P}/forms2/filings/{fid}/clone").status_code, 200)
        # nhật ký
        con = sqlite3.connect(taxai_host.DB)
        acts = {r[0] for r in con.execute("SELECT action FROM audit_logs")}
        n_exp = con.execute("SELECT count(*) FROM form_exports WHERE filing_id=?", (fid,)).fetchone()[0]
        con.close()
        self.assertEqual(n_exp, 3)
        self.assertTrue({"forms.filing_create", "forms.export", "forms.filing_finalize"} <= acts, acts)

    def test_incomplete_filing_flagged_in_exports(self):
        u = user(3)
        t = tid(u, "NB-CHAM-NOP")
        r = u.post(f"{P}/forms2/filings", json={"template_id": t, "values": {}}).get_json()["filing"]
        self.assertTrue(r["errors"])
        x = u.get(f"{P}/forms2/filings/{r['id']}/export.xlsx")
        from openpyxl import load_workbook
        ws = load_workbook(io.BytesIO(x.get_data()))["Mẫu"]
        self.assertTrue(any("còn lỗi" in str(c.value) for row in ws.iter_rows() for c in row if c.value))
        self.assertEqual(u.post(f"{P}/forms2/filings/{r['id']}/finalize").status_code, 409)

    def test_catalog_endpoints(self):
        u = user()
        j = u.get(f"{P}/forms2/catalog?q=GTGT").get_json()
        self.assertTrue(j["items"] and "chưa phải cấu trúc mẫu" in j["note"])
        code = j["items"][0]["code"]
        self.assertTrue(u.get(f"{P}/forms2/catalog/{code}").get_json())
        self.assertEqual(admin().post(f"{P}/admin/forms2/catalog/scan").status_code, 200)

    def test_official_template_refused_without_basis_via_api(self):
        r = admin().post(f"{P}/admin/forms2/templates", json={"code": "API-OFF", "name": "x", "kind": "official", "spec": {"fields": [{"key": "a", "label": "A", "type": "money"}]}})
        self.assertEqual(r.status_code, 400)


if __name__ == "__main__":
    unittest.main()
