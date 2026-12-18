# -*- coding: utf-8 -*-
"""Kiểm thử Đợt 4: Master/Legal/Calc/Form Agent – bộ đọc dữ kiện, định tuyến, kiểm soát đầu ra AI, và API /api/ask qua cổng SSO thật."""
import os
import sqlite3
import sys
import tempfile
import time
import unittest
from decimal import Decimal as Dc

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
os.environ.setdefault("TOOLS_DATA", tempfile.mkdtemp(prefix="taxai_"))
os.environ.setdefault("JWT_SECRET", "x" * 40)
sys.path[:0] = [ROOT]

from werkzeug.test import Client  # noqa: E402

from tools_service import sso, taxai_host  # noqa: E402
from tools_service.agents import calc_agent, guard, router, text as T  # noqa: E402
from tools_service.calc_engine import formulas  # noqa: E402,F401

P = "/taxai/api"


def client(role="user", k="o:ag-user", em="ag@x.vn"):
    c = Client(taxai_host.application)
    c.set_cookie("taxai_sso", sso.sign({"k": k, "em": em, "r": role, "e": time.time() + 600}), domain="localhost", path="/taxai")
    return c


def ask(c, q, **kw):
    r = c.post(f"{P}/ask", json={"question": q, **kw})
    assert r.status_code == 200, r.get_data(as_text=True)
    return r.get_json()


class TextParsing(unittest.TestCase):
    def test_money(self):
        f = lambda s: [v for v, _, _ in T.money_list(T.norm(s))]
        self.assertEqual(f("lương 30 triệu"), [Dc(30000000)])
        self.assertEqual(f("45tr"), [Dc(45000000)])
        self.assertEqual(f("1,5 tỷ"), [Dc(1500000000)])
        self.assertEqual(f("30.000.000 đồng"), [Dc(30000000)])
        self.assertEqual(f("500 nghìn"), [Dc(500000)])
        self.assertEqual(f("thuế suất 10% và 2 người"), [])            # số trần < 1.000 và phần trăm không phải tiền

    def test_dates(self):
        d = T.dates(T.norm("hạn 20/7/2026, nộp ngày 5 tháng 8 năm 2026, sai 31/02/2026"))
        self.assertEqual([x[0].isoformat() for x in d], ["2026-07-20", "2026-08-05"])

    def test_router(self):
        cases = {
            "Lương 30 triệu, 1 người phụ thuộc, tính thuế TNCN": "calc",
            "Thuế TNCN lũy tiến từng phần là gì": "legal",
            "Cách tính thuế TNCN từ tiền lương": "legal",
            "Mẫu 01/GTGT gồm những chỉ tiêu nào": "form",
            "tờ khai 03/TNDN nộp khi nào": "form",
            "Đọc hóa đơn XML và tổng hợp bảng kê": "invoice",
            "Điều kiện khấu trừ hóa đơn đầu vào theo quy định": "legal",
            "Hạch toán tài khoản 642 chi phí quản lý": "accounting",
            "Kiểm tra hồ sơ có đầy đủ không, phân loại tài liệu": "document",
            "tính thuế tncn lương cho tôi": "calc",
            "Quy định về hóa đơn điện tử": "legal",
        }
        for q, want in cases.items():
            self.assertEqual(router.classify(q)[0], want, q)


class Extraction(unittest.TestCase):
    def test_tncn(self):
        inp, needs, notes = calc_agent.extract("tncn_luong", "Lương 30 triệu, bảo hiểm 2 triệu, 1 người phụ thuộc, thuế TNCN năm 2026")
        self.assertEqual((inp["income"], inp["insurance"], inp["dependents"], inp["tax_year"], inp["mode"], needs), ("30000000", "2000000", "1", "2026", "month", []))
        inp, needs, notes = calc_agent.extract("tncn_luong", "Thuế TNCN lương cả năm 360 triệu")
        self.assertEqual((inp["mode"], inp["income"]), ("year", "360000000"))
        inp, needs, notes = calc_agent.extract("tncn_luong", "Thuế TNCN lương 30 triệu")
        self.assertTrue(any("Số người phụ thuộc" in n for n in notes) and any("Kỳ tính thuế" in n for n in notes))
        _, needs, _ = calc_agent.extract("tncn_luong", "tính thuế tncn lương cho tôi")
        self.assertTrue(needs)

    def test_cham_nop_needs_dates(self):
        inp, needs, _ = calc_agent.extract("tien_cham_nop", "tiền chậm nộp thuế 100 triệu, hạn nộp 20/7/2026")
        self.assertEqual(inp["due_date"], "2026-07-20")
        self.assertTrue(any("thực nộp" in n for n in needs))

    def test_gtgt_never_assumes_rate(self):
        inp, needs, _ = calc_agent.extract("gtgt_khau_tru", "Doanh thu bán ra 1 tỷ, thuế GTGT khấu trừ phải nộp bao nhiêu")
        self.assertTrue(any("Thuế suất" in n for n in needs))
        self.assertNotIn("sales", inp)


class Guards(unittest.TestCase):
    def test_numbers(self):
        allowed = ["Thuế phải nộp 315.000 đồng; thu nhập tính thuế 6.300.000 đồng; biểu 5%"]
        self.assertEqual(guard.foreign_numbers("Thuế 315.000 đồng, thu nhập tính thuế 6,3 triệu, biểu 5%", allowed), [])
        self.assertEqual(guard.foreign_numbers("Thuế 320.000 đồng", allowed), ["320.000"])
        self.assertEqual(guard.foreign_numbers("Thuế 315.000 đồng theo bước 1 và 2 [S3]", allowed), [])

    def test_quotes_and_labels(self):
        src = ["Thuế suất thuế giá trị gia tăng là 10%   đối với hàng hóa, dịch vụ"]
        self.assertEqual(guard.unverified_quotes('"Thuế suất thuế giá trị gia tăng là 10% đối với hàng hóa"', src), [])
        self.assertEqual(len(guard.unverified_quotes('"Thuế suất thuế giá trị gia tăng là 8% đối với hàng hóa"', src)), 1)
        self.assertEqual(guard.bad_labels("Theo [S1] và [S9] [S0]", 3), [0, 9])


class AgentsApi(unittest.TestCase):
    def setUp(self):
        self.u = client()
        self.env = os.environ.get("GEMINI_API_KEY")
        self.orig_llm = taxai_host.vendor.call_llm

    def tearDown(self):
        taxai_host.vendor.call_llm = self.orig_llm
        if self.env is None:
            os.environ.pop("GEMINI_API_KEY", None)
        else:
            os.environ["GEMINI_API_KEY"] = self.env

    def runs(self):
        con = sqlite3.connect(taxai_host.DB)
        try:
            return con.execute("SELECT count(*) FROM calc_runs").fetchone()[0]
        finally:
            con.close()

    def test_requires_login_and_registry_is_honest(self):
        self.assertEqual(Client(taxai_host.application).post(f"{P}/ask", json={"question": "x"}).status_code, 401)
        r = self.u.get(f"{P}/agents/registry").get_json()
        st = {a["id"]: a["status"] for a in r["agents"]}
        self.assertEqual((st["calc"], st["legal"], st["invoice"], st["accounting"]), ("implemented", "implemented", "referral", "limited"))

    def test_calc_ok_uses_engine_and_logs_steps(self):
        j = ask(self.u, "Lương 30 triệu, bảo hiểm 2 triệu, 1 người phụ thuộc, tính thuế TNCN năm 2026")
        self.assertEqual((j["mode"], j["agent"]["intent"]), ("agent_calc", "calc"))
        self.assertIn("315.000 đồng", j["calc"])
        self.assertEqual(j["answer"], j["calc"])
        self.assertIsInstance(j["agent"]["run_id"], int)
        self.assertTrue(any(s["so_hieu"] == "109/2025/QH15" for s in j["sources"]))
        con = sqlite3.connect(taxai_host.DB)
        row = con.execute("SELECT formula_id, version, result_json FROM calc_runs WHERE id=?", (j["agent"]["run_id"],)).fetchone()
        con.close()
        self.assertEqual((row[0], row[1]), ("tncn_luong", 2))
        self.assertIn('"tax": "315000"', row[2])
        self.assertTrue(any("THAM KHẢO" in w for w in j["warnings"]))                      # công thức chưa được phê duyệt → không gắn nhãn đối chiếu
        t = self.u.get(f"{P}/agents/tasks?message_id={j['message_id']}").get_json()["items"]
        self.assertEqual({x["agent"] for x in t}, {"master", "calc", "legal"})

    def test_missing_data_asks_and_runs_nothing(self):
        before = self.runs()
        j = ask(self.u, "tính thuế tncn lương cho tôi")
        self.assertEqual(j["mode"], "agent_calc_needs_input")
        self.assertTrue(j["agent"]["needs"])
        self.assertEqual(self.runs(), before)
        # bổ sung dữ kiện ở câu sau trong cùng hội thoại
        j2 = ask(self.u, "30 triệu, năm 2026", conv_id=j["conv_id"])
        self.assertEqual(j2["mode"], "agent_calc", j2["answer"])
        self.assertIn("THUẾ TNCN PHẢI NỘP", j2["calc"])

    def test_old_numbers_do_not_leak_into_new_question(self):
        j = ask(self.u, "Lương 30 triệu, bảo hiểm 2 triệu, 1 người phụ thuộc, tính thuế TNCN năm 2026")
        self.assertEqual(j["agent"]["intent"], "calc")
        j2 = ask(self.u, "Điều kiện khấu trừ thuế GTGT đầu vào", conv_id=j["conv_id"])
        self.assertEqual(j2["agent"]["intent"], "legal")
        self.assertFalse(j2["mode"].startswith("agent_calc"))
        before = self.runs()
        j3 = ask(self.u, "tính thuế tncn lương cho tôi", conv_id=j["conv_id"])                 # số liệu ở câu cũ KHÔNG được dùng lại
        self.assertEqual(j3["mode"], "agent_calc_needs_input")
        self.assertEqual(self.runs(), before)

    def test_engine_refusal_is_shown_not_guessed(self):
        j = ask(self.u, "Tính thuế TNCN lương 30 triệu kỳ tính thuế 2015")
        self.assertEqual(j["mode"], "agent_calc_refused")
        self.assertIn("từ chối", j["answer"])

    def test_cham_nop(self):
        j = ask(self.u, "Tính tiền chậm nộp thuế 100 triệu, hạn nộp 20/7/2026, nộp ngày 20/8/2026")
        self.assertEqual(j["mode"], "agent_calc")
        self.assertIn("900.000 đồng", j["calc"])

    def test_form_agent_never_invents_structure(self):
        j = ask(self.u, "Mẫu 01/GTGT gồm những chỉ tiêu nào")
        self.assertEqual((j["mode"], j["agent"]["intent"]), ("agent_form", "form"))
        self.assertIn("CHƯA có cấu trúc chỉ tiêu chính thức", j["answer"])
        self.assertNotRegex(j["answer"], r"\[\d{2}\]")                                      # không liệt kê chỉ tiêu [21], [22]…
        self.assertEqual(j["agent"]["forms"]["items"][0]["code"], "01/GTGT")

    def test_formula_without_auto_extraction_refers_to_form_and_does_not_guess(self):
        before = self.runs()
        j = ask(self.u, "Tính thuế TNCN cho cá nhân không cư trú nhận tiền lương 100 triệu")
        self.assertEqual(j["mode"], "agent_calc_manual")
        self.assertIn("Tiện ích", j["answer"])
        self.assertIn("không tính nhẩm", j["answer"].lower())
        self.assertEqual(self.runs(), before)

    def test_invoice_referral(self):
        j = ask(self.u, "Đọc hóa đơn XML và tổng hợp bảng kê giúp tôi")
        self.assertEqual(j["agent"]["intent"], "invoice")
        self.assertTrue(any("Công cụ" in x for x in j["agent"]["info"]))

    def test_legal_effect_per_source_and_as_of(self):
        j = ask(self.u, "Điều kiện khấu trừ thuế GTGT đầu vào")
        self.assertEqual(j["agent"]["intent"], "legal")
        self.assertTrue(j["sources"] and all("effect_state" in s for s in j["sources"]))
        old = ask(self.u, "Điều kiện khấu trừ thuế GTGT đầu vào", as_of="2001-01-01")
        self.assertTrue(any("KHÔNG dùng làm căn cứ" in w or "không xác định được hiệu lực" in w for w in old["warnings"]), old["warnings"])
        self.assertEqual(self.u.post(f"{P}/ask", json={"question": "x", "as_of": "31/12/2026"}).status_code, 400)

    def test_no_basis(self):
        j = ask(self.u, "zzqx vvkp wwjj")
        self.assertEqual(j["mode"], "no_basis")

    def test_llm_calc_explanation_blocked_when_it_invents_numbers(self):
        os.environ["GEMINI_API_KEY"] = "test"
        taxai_host.vendor.call_llm = lambda s, u: ("Thuế TNCN của bạn là 320.000 đồng.", None)
        j = ask(self.u, "Lương 30 triệu, bảo hiểm 2 triệu, 1 người phụ thuộc, tính thuế TNCN năm 2026")
        self.assertEqual(j["mode"], "agent_calc")
        self.assertNotIn("320.000", j["answer"])
        self.assertTrue(any("LOẠI" in w for w in j["warnings"]))
        taxai_host.vendor.call_llm = lambda s, u: ("Bạn phải nộp 315.000 đồng, tính trên thu nhập tính thuế 6.300.000 đồng [S1].", None)
        j = ask(self.u, "Lương 30 triệu, bảo hiểm 2 triệu, 1 người phụ thuộc, tính thuế TNCN năm 2026")
        self.assertEqual(j["mode"], "agent_calc_llm")
        self.assertTrue(j["answer"].startswith(j["calc"]))

    def test_llm_legal_flags_fake_quote_bad_label_and_foreign_number(self):
        os.environ["GEMINI_API_KEY"] = "test"
        taxai_host.vendor.call_llm = lambda s, u: ('Theo quy định "đây là một câu trích dẫn hoàn toàn bịa đặt không có trong văn bản nào" [S99], mức phạt 777.777 đồng.', None)
        j = ask(self.u, "Điều kiện khấu trừ thuế GTGT đầu vào")
        self.assertEqual(j["mode"], "llm")
        w = " ".join(j["warnings"])
        self.assertIn("không tồn tại: S99", w)
        self.assertIn("KHÔNG nằm nguyên văn", w)
        self.assertIn("777.777", w)

    def test_task_log_is_private(self):
        j = ask(self.u, "Tính tiền chậm nộp thuế 100 triệu, hạn nộp 20/7/2026, nộp ngày 20/8/2026")
        other = client(k="o:ag-other", em="other@x.vn")
        self.assertEqual(other.get(f"{P}/agents/tasks?message_id={j['message_id']}").get_json()["items"], [])
        self.assertEqual(other.get(f"{P}/conversations/{j['conv_id']}").status_code, 404)


if __name__ == "__main__":
    unittest.main()
