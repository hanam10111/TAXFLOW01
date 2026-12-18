# -*- coding: utf-8 -*-
"""Kiểm thử API Tax Calculation Engine trong ứng dụng TaxAI thật (qua cổng SSO), kèm đường tương thích với giao diện cũ."""
import json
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


def client(role="admin", k="o:calc-admin", em="calc@x.vn"):
    c = Client(taxai_host.application)
    c.set_cookie("taxai_sso", sso.sign({"k": k, "em": em, "r": role, "e": time.time() + 600}), domain="localhost", path="/taxai")
    return c


def user():
    return client("user", "o:calc-user", "cu@x.vn")


class CalcApi(unittest.TestCase):
    def test_startup_applied_migration_2_and_synced_versions(self):
        con = sqlite3.connect(taxai_host.DB)
        self.assertEqual([r[0] for r in con.execute("SELECT version FROM schema_migrations ORDER BY version")], [1, 2, 3, 4, 5, 6, 7])
        self.assertEqual(con.execute("SELECT count(*) FROM calc_formula_versions").fetchone()[0], 8)
        self.assertEqual(con.execute("SELECT count(*) FROM calc_formula_versions WHERE drift=1").fetchone()[0], 0)
        con.close()

    def test_requires_login(self):
        c = Client(taxai_host.application)
        self.assertIn(c.post(f"{P}/calc/cham_nop", json={}).status_code, (401, 403, 302))
        self.assertIn(c.get(f"{P}/calc/tncn?income=30").status_code, (401, 403, 302))

    def test_ui_shaped_post_cham_nop_alias(self):
        r = user().post(f"{P}/calc/cham_nop", json={"amount": 100000000.0, "due_date": "2026-07-20", "pay_date": "2026-08-20"})
        self.assertEqual(r.status_code, 200, r.get_data(as_text=True))
        j = r.get_json()
        self.assertEqual(j["rows"][1], ["TIỀN CHẬM NỘP", "900.000 đồng"])
        self.assertEqual(j["version"], 1)
        self.assertEqual(j["label"], "KẾT QUẢ THAM KHẢO")
        self.assertEqual(j["values"]["fee"], 900000)
        self.assertIsInstance(j["run_id"], int)

    def test_ui_shaped_post_gtgt_khau_tru(self):
        body = {"sales": [{"base": 1000000000.0, "rate": 10}, {"base": 500000000.0, "rate": 5}, {"base": 0, "rate": 0}], "input_direct": 60000000.0, "input_shared": 20000000.0,
                "rev_taxable": 750000000.0, "rev_total": 1000000000.0, "carry_in": 10000000.0, "period_end": "2026-03-31"}
        j = user().post(f"{P}/calc/gtgt_khau_tru", json=body).get_json()
        self.assertEqual(j["values"]["net"], 40000000)

    def test_tncn_get_keeps_legacy_shape(self):
        r = user().get(f"{P}/calc/tncn?income=30&insurance=2&dependents=1&tax_year=2026")
        self.assertEqual(r.status_code, 200, r.get_data(as_text=True))
        j = r.get_json()
        for k in ("income", "insurance", "dependents", "self_deduction", "dep_deduction", "taxable", "steps", "tax", "net", "basis", "assumptions"):
            self.assertIn(k, j)
        self.assertEqual((j["income"], j["insurance"], j["self_deduction"], j["dep_deduction"], j["taxable"], j["tax"], j["net"]),
                         (30000000, 2000000, 15500000, 6200000, 6300000, 315000, 27685000))
        self.assertEqual(j["steps"], [{"from_": 0, "to": 6300000, "amount": 6300000, "rate": 0.05, "tax": 315000}])
        self.assertIsInstance(j["basis"], str)
        old = user().get(f"{P}/calc/tncn?income=30&insurance=2&dependents=1&tax_year=2025").get_json()
        self.assertEqual((old["tax"], old["self_deduction"], old["version"]), (1140000, 11000000, 1))

    def test_tncn_get_rejects_bad_params(self):
        u = user()
        for q in ("income=0", "income=-5", "income=abc", "income=30&dependents=-1", "income=30&dependents=x", "income=30&insurance=-1", "income=30&tax_year=1800", "income=NaN"):
            self.assertEqual(u.get(f"{P}/calc/tncn?{q}").status_code, 400, q)
        self.assertEqual(u.get(f"{P}/calc/tncn?income=30&tax_year=2010").status_code, 422)

    def test_out_of_period_and_bad_input(self):
        u = user()
        r = u.post(f"{P}/calc/cham_nop", json={"amount": 1, "due_date": "2026-05-20", "pay_date": "2026-06-30"})
        self.assertEqual(r.status_code, 422)
        self.assertIn("Chưa có phiên bản", r.get_json()["error"])
        self.assertEqual(u.post(f"{P}/calc/cham_nop", json={"amount": "abc", "due_date": "2026-07-20", "pay_date": "2026-08-20"}).status_code, 400)
        self.assertEqual(u.post(f"{P}/calc/cham_nop", data="không phải json", content_type="application/json").status_code, 400)
        self.assertEqual(u.post(f"{P}/calc/tncn_khong_cu_tru", json={"ref_date": "2026-08-01", "income": 10 ** 20}).status_code, 400)

    def test_legacy_formulas_untouched(self):
        u = user()
        self.assertEqual(u.post(f"{P}/calc/khau_hao", json={}).status_code in (400, 409), True)      # vẫn bộ cũ; thiếu VBHN 12 trong CSDL
        self.assertEqual(u.post(f"{P}/calc/khong_ton_tai", json={}).status_code, 404)
        r = u.post(f"{P}/calc/gtgt_hoan_xk", json={"unrefunded": 400000000, "export_revenue": 3000000000})
        self.assertEqual(r.status_code, 200)

    def test_registry_listing_and_legacy_list(self):
        j = user().get(f"{P}/calc/registry").get_json()
        ids = {(x["formula_id"], x["version"]) for x in j["items"]}
        self.assertEqual(ids, {("tncn_luong", 1), ("tncn_luong", 2), ("gtgt_khau_tru", 1), ("gtgt_truc_tiep", 1), ("tien_cham_nop", 1), ("tncn_khong_cu_tru", 1), ("tncn_bds", 1), ("tncn_khau_tru_10", 1)})
        self.assertIn("tndn", j["legacy_float"])
        self.assertIn("khau_hao", j["legacy_float"])
        self.assertNotIn("tncn_bds", j["legacy_float"])
        self.assertNotIn("cham_nop", j["legacy_float"])

    def test_approval_needs_role_note_and_confirmation(self):
        u, a = user(), client()
        body = {"formula_id": "tncn_bds", "version": 1, "note": "đã tính tay", "confirm_tested": True}
        self.assertEqual(u.post(f"{P}/admin/calc/approve", json=body).status_code, 403)
        self.assertEqual(a.post(f"{P}/admin/calc/approve", json={**body, "note": " "}).status_code, 400)
        self.assertEqual(a.post(f"{P}/admin/calc/approve", json={**body, "confirm_tested": False}).status_code, 400)
        self.assertEqual(a.post(f"{P}/admin/calc/approve", json={**body, "formula_id": "khong_co"}).status_code, 400)
        self.assertEqual(a.post(f"{P}/admin/calc/approve", json={**body, "version": 9}).status_code, 400)
        self.assertEqual(a.post(f"{P}/admin/calc/revoke", json={"formula_id": "tncn_bds", "version": 1, "note": ""}).status_code, 400)
        self.assertEqual(u.post(f"{P}/admin/calc/revoke", json={"formula_id": "tncn_bds", "version": 1, "note": "x"}).status_code, 403)
        self.assertEqual(a.post(f"{P}/admin/calc/approve", json=body).status_code, 200)
        r = a.post(f"{P}/calc/tncn_bds", json={"ref_date": "2026-08-01", "price": 1000000000}).get_json()
        self.assertTrue(r["flags"]["formula_approved"])
        self.assertEqual(a.post(f"{P}/admin/calc/revoke", json={"formula_id": "tncn_bds", "version": 1, "note": "thu hồi thử"}).status_code, 200)
        self.assertFalse(a.post(f"{P}/calc/tncn_bds", json={"ref_date": "2026-08-01", "price": 1000000000}).get_json()["flags"]["formula_approved"])
        con = sqlite3.connect(taxai_host.DB)
        acts = [r[0] for r in con.execute("SELECT action FROM audit_logs WHERE action LIKE 'calc.%' ORDER BY id")]
        con.close()
        self.assertIn("calc.approve", acts)
        self.assertIn("calc.revoke", acts)

    def test_runs_visibility(self):
        u, a = user(), client()
        u.post(f"{P}/calc/tncn_khong_cu_tru", json={"ref_date": "2026-08-01", "income": 123456})
        a.post(f"{P}/calc/tncn_khong_cu_tru", json={"ref_date": "2026-08-01", "income": 654321})
        mine = u.get(f"{P}/calc/runs").get_json()["items"]
        self.assertTrue(mine and all(x["formula_id"] for x in mine))
        uid = {x["user_id"] for x in mine}
        self.assertEqual(len(uid), 1)
        self.assertEqual(json.loads(json.dumps(mine[0]["inputs"]))["income"], 123456)
        self.assertEqual({x["user_id"] for x in u.get(f"{P}/calc/runs?all=1").get_json()["items"]}, uid)      # người thường không xem được của người khác
        self.assertGreaterEqual(len({x["user_id"] for x in a.get(f"{P}/calc/runs?all=1").get_json()["items"]}), 2)


if __name__ == "__main__":
    unittest.main()
