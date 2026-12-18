# -*- coding: utf-8 -*-
"""Kiểm thử Tax Calculation Engine. Các kết quả mong đợi được TÍNH TAY độc lập (ghi chú phép tính ngay tại từng ca), không lấy từ chính công thức."""
import dataclasses
import datetime
import gzip
import json
import os
import re
import shutil
import sqlite3
import sys
import tempfile
import unittest
from decimal import Decimal as Dc

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path[:0] = [ROOT]

from tools_service.calc_engine import formulas, registry, runner  # noqa: E402,F401
from tools_service.calc_engine.money import D, I, InputError, date_, dumps_exact, fmt_num, jsonable, pct, round_vnd, vnd  # noqa: E402
from tools_service.legal_core import migrations  # noqa: E402

REAL_GZ = os.path.join(ROOT, "vendor", "taxai", "data", "taxai.db.gz")
TODAY = datetime.date(2026, 12, 15)


class Money(unittest.TestCase):
    def test_round_half_up(self):
        self.assertEqual(round_vnd(Dc("2.5")), 3)
        self.assertEqual(round_vnd(Dc("0.5")), 1)
        self.assertEqual(round_vnd(Dc("2.4999")), 2)
        self.assertEqual(round_vnd(Dc("1234567.5")), 1234568)

    def test_decimal_exact_not_float(self):
        self.assertEqual(D("0.1", "x") + D("0.2", "x"), D("0.3", "x"))
        self.assertEqual(D(0.1 * 1000000, "x"), Dc(100000))           # 0,1 triệu từ trình duyệt = 100000.00000000001 trong số thực

    def test_rejects_bad_numbers(self):
        for bad in (True, False, "abc", "NaN", "Infinity", "-Infinity", float("nan"), float("inf"), [], {}, "-1", -5, "1e99", 10 ** 16):
            with self.assertRaises(InputError, msg=repr(bad)):
                D(bad, "x")
        with self.assertRaises(InputError):
            D(None, "x")
        with self.assertRaises(InputError):
            D("", "x")
        self.assertEqual(D(None, "x", required=False), 0)
        self.assertEqual(D("1,000,000", "x"), 1000000)

    def test_int_and_date(self):
        self.assertEqual(I("3", "n"), 3)
        for bad in ("2.5", -1, 10 ** 7):
            with self.assertRaises(InputError):
                I(bad, "n")
        self.assertEqual(date_("2026-07-20", "d"), datetime.date(2026, 7, 20))
        for bad in ("20/07/2026", "2026-02-30", "2026-7-2", 20260720, "2026-07-20T00:00"):
            with self.assertRaises(InputError):
                date_(bad, "d")

    def test_format(self):
        self.assertEqual(vnd(Dc("1234567")), "1.234.567 đồng")
        self.assertEqual(pct(Dc("0.05")), "5%")
        self.assertEqual(pct(Dc("0.0003")), "0,03%")
        self.assertEqual(jsonable({"a": Dc("5"), "b": [Dc("0.5")]}), {"a": 5, "b": [0.5]})
        self.assertEqual(json.loads(dumps_exact({"a": Dc("0.10")}))["a"], "0.10")


class Engine(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.d = tempfile.mkdtemp(prefix="calc_")
        cls.p = os.path.join(cls.d, "taxai.db")
        with gzip.open(REAL_GZ, "rb") as s, open(cls.p, "wb") as o:
            shutil.copyfileobj(s, o)
        migrations.migrate(cls.p, os.path.join(cls.d, "bk"))
        cls.con = sqlite3.connect(cls.p)
        cls.con.row_factory = sqlite3.Row
        registry.sync(cls.con)

    @classmethod
    def tearDownClass(cls):
        cls.con.close()
        shutil.rmtree(cls.d, ignore_errors=True)

    def run_(self, fid, inp, **kw):
        return runner.run(self.con, fid, inp, today=TODAY, **kw)

    def v(self, fid, inp):
        return self.run_(fid, inp)["values"]

    def refused(self, fid, inp, code):
        with self.assertRaises(runner.CalcRefused) as cm:
            self.run_(fid, inp)
        self.assertEqual(cm.exception.code, code)
        return str(cm.exception)

    # ---------------- TNCN lương ----------------
    def test_tncn_2026_month(self):
        # 30.000.000 − 2.000.000 − 15.500.000 − 6.200.000 = 6.300.000 → ≤ 10 triệu: ×5% = 315.000
        v = self.v("tncn_luong", {"tax_year": 2026, "income": 30000000, "insurance": 2000000, "dependents": 1})
        self.assertEqual((v["taxable"], v["tax"]), (6300000, 315000))
        # 150.000.000, không trừ gì: 134.500.000 → 10M×5% + 20M×10% + 30M×20% + 40M×30% + 34,5M×35% = 0,5+2+6+12+12,075 = 32,575 triệu
        self.assertEqual(self.v("tncn_luong", {"tax_year": 2026, "income": 150000000})["tax"], 32575000)
        # 20.000.000 → 4.500.000 × 5% = 225.000
        self.assertEqual(self.v("tncn_luong", {"tax_year": 2026, "income": 20000000})["tax"], 225000)

    def test_tncn_2026_bracket_edges(self):
        # thu nhập tính thuế = thu nhập − 15,5 triệu. 25.500.000 → đúng 10 triệu → 500.000 ; 25.500.001 → +0,1 đồng ×10% = 500.000,1 → làm tròn 500.000
        self.assertEqual(self.v("tncn_luong", {"tax_year": 2026, "income": 25500000})["tax"], 500000)
        self.assertEqual(self.v("tncn_luong", {"tax_year": 2026, "income": 25500001})["tax"], 500000)
        # 45.500.000 → đúng 30 triệu → 0,5 + 2 = 2,5 triệu ; 45.500.010 → +10 đồng × 20% = 2 đồng
        self.assertEqual(self.v("tncn_luong", {"tax_year": 2026, "income": 45500000})["tax"], 2500000)
        self.assertEqual(self.v("tncn_luong", {"tax_year": 2026, "income": 45500010})["tax"], 2500002)
        # thu nhập thấp hơn giảm trừ → 0, không âm
        r = self.v("tncn_luong", {"tax_year": 2026, "income": 10000000, "dependents": 2})
        self.assertEqual((r["taxable"], r["tax"]), (0, 0))

    def test_tncn_2025_month_old_law(self):
        # 30.000.000 − 2.000.000 − 11.000.000 − 4.400.000 = 12.600.000 → 5M×5% + 5M×10% + 2,6M×15% = 0,25+0,5+0,39 = 1,14 triệu
        v = self.v("tncn_luong", {"tax_year": 2025, "income": 30000000, "insurance": 2000000, "dependents": 1})
        self.assertEqual((v["taxable"], v["tax"]), (12600000, 1140000))
        # 20.000.000 → 9.000.000: 5M×5% + 4M×10% = 650.000
        self.assertEqual(self.v("tncn_luong", {"tax_year": 2025, "income": 20000000})["tax"], 650000)
        # cùng một khoản thu nhập, hai kỳ khác nhau cho hai kết quả khác nhau
        a = self.v("tncn_luong", {"tax_year": 2025, "income": 30000000, "insurance": 2000000, "dependents": 1})["tax"]
        b = self.v("tncn_luong", {"tax_year": 2026, "income": 30000000, "insurance": 2000000, "dependents": 1})["tax"]
        self.assertNotEqual(a, b)

    def test_tncn_year_mode(self):
        # 2026: 600M − 40M − 186M − 6,2M×2×12 (148,8M) = 225,2M → 120M×5% + 105,2M×10% = 6 + 10,52 = 16,52 triệu
        v = self.v("tncn_luong", {"mode": "year", "tax_year": 2026, "income": 600000000, "insurance": 40000000, "dependents": 2})
        self.assertEqual((v["taxable"], v["tax"]), (225200000, 16520000))
        # 2025: 600M − 40M − 132M − 4,4M×2×12 (105,6M) = 322,4M → 60M×5% + 60M×10% + 96M×15% + 106,4M×20% = 3+6+14,4+21,28 = 44,68 triệu
        v = self.v("tncn_luong", {"mode": "year", "tax_year": 2025, "income": 600000000, "insurance": 40000000, "dependents": 2})
        self.assertEqual((v["taxable"], v["tax"]), (322400000, 44680000))
        # người phụ thuộc chỉ 6 tháng (2026): 600M − 40M − 186M − 6,2M×2×6 (74,4M) = 299,6M → 6 + 179,6M×10% = 6 + 17,96 = 23,96 triệu
        v = self.v("tncn_luong", {"mode": "year", "tax_year": 2026, "income": 600000000, "insurance": 40000000, "dependents": 2, "dependent_months": 6})
        self.assertEqual((v["taxable"], v["tax"]), (299600000, 23960000))

    def test_tncn_version_selection_by_period(self):
        self.assertEqual(self.run_("tncn_luong", {"tax_year": 2020, "income": 20000000})["version"], 1)
        self.assertEqual(self.run_("tncn_luong", {"tax_year": 2025, "income": 20000000})["version"], 1)
        self.assertEqual(self.run_("tncn_luong", {"tax_year": 2026, "income": 20000000})["version"], 2)
        self.assertEqual(self.run_("tncn_luong", {"tax_year": 2040, "income": 20000000})["version"], 2)
        msg = self.refused("tncn_luong", {"tax_year": 2019, "income": 20000000}, 422)
        self.assertIn("2020-01-01", msg)

    def test_default_period_is_flagged_not_silent(self):
        r = self.run_("tncn_luong", {"income": 20000000})            # không nhập kỳ: dùng năm của "hôm nay" (TODAY = 2026)
        self.assertEqual(r["version"], 2)
        self.assertTrue(r["flags"]["ref_defaulted"])
        self.assertIn("không nhập tax_year", r["assumptions"][0])
        self.assertEqual(r["label"], runner.LABEL_REF)

    def test_tncn_invalid_inputs(self):
        base = {"tax_year": 2026, "income": 20000000}
        for patch in ({"income": -1}, {"income": "abc"}, {"income": None}, {"insurance": -5}, {"dependents": 1.5}, {"dependents": -1}, {"dependents": 51}, {"mode": "week"},
                      {"tax_year": "abc"}, {"tax_year": 1800}, {"mode": "year", "dependent_months": 13}, {"income": 10 ** 16}):
            with self.assertRaises(InputError, msg=str(patch)):
                self.run_("tncn_luong", {**base, **patch})

    # ---------------- GTGT khấu trừ ----------------
    def test_gtgt_khau_tru(self):
        # đầu ra: 1 tỷ×10% + 500 triệu×5% = 100M + 25M = 125M; đầu vào: 60M + 20M×(750M/1000M = 0,75) = 75M; kỳ trước 10M → 125 − 75 − 10 = 40M
        v = self.v("gtgt_khau_tru", {"period_end": "2026-03-31", "sales": [{"base": 1000000000, "rate": 10}, {"base": 500000000, "rate": 5}], "input_direct": 60000000,
                                      "input_shared": 20000000, "rev_taxable": 750000000, "rev_total": 1000000000, "carry_in": 10000000})
        self.assertEqual((v["output_tax"], v["deductible"], v["net"], v["ratio"]), (125000000, 75000000, 40000000, Dc("0.75")))

    def test_gtgt_negative_net_is_not_payable(self):
        r = self.run_("gtgt_khau_tru", {"period_end": "2026-03-31", "sales": [{"base": 100000000, "rate": 10}], "input_direct": 30000000})
        self.assertEqual(r["values"]["net"], -20000000)                # 10M − 30M
        self.assertEqual(r["rows"][-1][0].startswith("Số thuế đầu vào chưa khấu trừ hết"), True)

    def test_gtgt_zero_rate_row_and_rounding(self):
        # 3.333.333 × 10% = 333.333,3 → làm tròn 333.333 ; + 0% dòng 5.000.000 = 0
        v = self.v("gtgt_khau_tru", {"period_end": "2026-03-31", "sales": [{"base": 3333333, "rate": 10}, {"base": 5000000, "rate": 0}]})
        self.assertEqual(v["net"], 333333)

    def test_gtgt_invalid(self):
        ok = {"period_end": "2026-03-31", "sales": [{"base": 1, "rate": 10}]}
        for patch in ({"sales": []}, {"sales": None}, {"sales": [{"base": 100, "rate": 8}]}, {"sales": [{"base": -1, "rate": 10}]}, {"sales": [{"base": "x", "rate": 10}]},
                      {"sales": ["a"]}, {"input_shared": 10, "rev_total": 0}, {"input_shared": 10, "rev_taxable": 20, "rev_total": 10}, {"carry_in": -1}, {"sales": [{"rate": 10}]}):
            with self.assertRaises(InputError, msg=str(patch)):
                self.run_("gtgt_khau_tru", {**ok, **patch})

    def test_gtgt_not_before_effective_date(self):
        self.refused("gtgt_khau_tru", {"period_end": "2025-06-30", "sales": [{"base": 1, "rate": 10}]}, 422)
        self.assertEqual(self.run_("gtgt_khau_tru", {"period_end": "2025-07-01", "sales": [{"base": 1, "rate": 10}]})["version"], 1)

    def test_gtgt_lists_unmodelled_amendments(self):
        r = self.run_("gtgt_khau_tru", {"period_end": "2026-03-31", "sales": [{"base": 1, "rate": 10}]})
        self.assertTrue(any("149/2025" in a and "CHƯA" in a for a in r["assumptions"]))

    # ---------------- GTGT trực tiếp ----------------
    def test_gtgt_truc_tiep(self):
        # 100M×1% + 50M×5% + 10M×2% = 1M + 2,5M + 0,2M = 3,7M
        self.assertEqual(self.v("gtgt_truc_tiep", {"period_end": "2026-03-31", "kind": "doanh_thu", "b1": 100000000, "b2": 50000000, "b4": 10000000})["tax"], 3700000)
        # 100M × 3% = 3M
        self.assertEqual(self.v("gtgt_truc_tiep", {"period_end": "2026-03-31", "kind": "doanh_thu", "b3": 100000000})["tax"], 3000000)
        # vàng: (200M − 150M) × 10% = 5M ; âm → 0
        self.assertEqual(self.v("gtgt_truc_tiep", {"period_end": "2026-03-31", "kind": "vang_bac", "sell": 200000000, "buy": 150000000, "rate": 10})["tax"], 5000000)
        self.assertEqual(self.v("gtgt_truc_tiep", {"period_end": "2026-03-31", "kind": "vang_bac", "sell": 100, "buy": 150, "rate": 10})["tax"], 0)

    def test_gtgt_truc_tiep_invalid(self):
        for inp in ({"kind": "doanh_thu"}, {"kind": "khac"}, {"kind": None}, {"kind": "vang_bac", "sell": 1}, {"kind": "vang_bac", "sell": 1, "buy": 1, "rate": 101}, {"kind": "doanh_thu", "b1": -1}):
            with self.assertRaises(InputError, msg=str(inp)):
                self.run_("gtgt_truc_tiep", {"period_end": "2026-03-31", **inp})

    # ---------------- Tiền chậm nộp ----------------
    def test_cham_nop(self):
        # hạn 20/07/2026, nộp 20/08/2026: tính từ 21/07 đến 19/08 = 30 ngày; 100M × 0,03% × 30 = 900.000
        v = self.v("tien_cham_nop", {"amount": 100000000, "due_date": "2026-07-20", "pay_date": "2026-08-20"})
        self.assertEqual((v["days"], v["fee"]), (30, 900000))
        # nộp đúng hạn, hoặc ngày liền sau hạn, hoặc nộp sớm: 0 ngày
        for pay in ("2026-07-20", "2026-07-21", "2026-07-10"):
            self.assertEqual(self.v("tien_cham_nop", {"amount": 100000000, "due_date": "2026-07-20", "pay_date": pay})["days"], 0)
        # năm nhuận: hạn 28/02/2028, nộp 02/03/2028: tính 29/02 và 01/03 = 2 ngày → 100M × 0,0003 × 2 = 60.000 (pay_date ≥ 01/07/2026 nên có phiên bản)
        self.assertEqual(self.v("tien_cham_nop", {"amount": 100000000, "due_date": "2028-02-28", "pay_date": "2028-03-02"})["fee"], 60000)
        # làm tròn: 1.234 × 0,0003 × 1 ngày... dùng số có phần lẻ: 12.345 đồng × 0,0003 × 10 = 37,035 → 37
        self.assertEqual(self.v("tien_cham_nop", {"amount": 12345, "due_date": "2026-07-20", "pay_date": "2026-07-31"})["fee"], 37)

    def test_cham_nop_invalid_and_period(self):
        for inp in ({"due_date": "2026-07-20", "pay_date": "2026-08-20"}, {"amount": 1, "due_date": "2026-02-30", "pay_date": "2026-08-20"},
                    {"amount": 1, "due_date": "20/07/2026", "pay_date": "2026-08-20"}, {"amount": -1, "due_date": "2026-07-20", "pay_date": "2026-08-20"}, {"amount": 1, "due_date": "2026-07-20"}):
            with self.assertRaises((InputError, runner.CalcRefused), msg=str(inp)):
                self.run_("tien_cham_nop", inp)
        self.refused("tien_cham_nop", {"amount": 1, "due_date": "2026-05-20", "pay_date": "2026-06-30"}, 422)

    # ---------------- TNCN các loại khác ----------------
    def test_khong_cu_tru(self):
        self.assertEqual(self.v("tncn_khong_cu_tru", {"ref_date": "2026-08-01", "income": 50000000})["tax"], 10000000)
        self.assertEqual(self.v("tncn_khong_cu_tru", {"ref_date": "2026-08-01", "income": 0})["tax"], 0)
        self.refused("tncn_khong_cu_tru", {"ref_date": "2026-06-30", "income": 1}, 422)

    def test_bds(self):
        self.assertEqual(self.v("tncn_bds", {"ref_date": "2026-08-01", "price": 2000000000})["tax"], 40000000)              # 2 tỷ × 2%
        self.assertEqual(self.v("tncn_bds", {"ref_date": "2026-08-01", "price": 2000000000, "land_table_price": 2500000000})["tax"], 50000000)   # lấy bảng giá đất 2,5 tỷ
        self.assertEqual(self.v("tncn_bds", {"ref_date": "2026-08-01", "price": 3000000000, "land_table_price": 2500000000})["tax"], 60000000)   # hợp đồng cao hơn: lấy hợp đồng
        self.assertEqual(self.v("tncn_bds", {"ref_date": "2026-08-01", "kind": "khac", "price": 2000000000, "land_table_price": 2500000000})["tax"], 40000000)
        with self.assertRaises(InputError):
            self.run_("tncn_bds", {"ref_date": "2026-08-01", "kind": "xe", "price": 1})

    def test_khau_tru_10(self):
        f = lambda **k: self.v("tncn_khau_tru_10", {"ref_date": "2026-08-01", **k})["withheld"]
        self.assertEqual(f(amount=5000000), 500000)                       # đúng ngưỡng 5 triệu
        self.assertEqual(f(amount=4999999), 0)
        self.assertEqual(f(amount=4999999, requested=True), 500000)       # 499.999,9 → 500.000
        self.assertEqual(f(amount=12000000, contract="duoi3"), 1200000)
        self.assertEqual(f(amount=4000000, requested="khong-phai-true"), 0)
        for inp in ({"amount": 6000000, "contract": "tu3"}, {"amount": 6000000, "contract": "x"}, {"amount": -1}):
            with self.assertRaises(InputError):
                self.run_("tncn_khau_tru_10", {"ref_date": "2026-08-01", **inp})

    # ---------------- Căn cứ pháp lý ----------------
    def test_every_citation_verifies_against_real_db(self):
        for fid, lst in registry.FORMULAS.items():
            for v in lst:
                missing, bad, _ = runner.check_citations(self.con, v.citations)
                self.assertEqual((missing, bad), ([], []), f"{fid} v{v.version}")

    def test_params_match_statute_tables_in_db(self):
        """Đọc bảng thuế suất từ NGUYÊN VĂN trong CSDL, so với tham số trong phiên bản (độc lập với citations)."""
        def table(so, art):
            body = re.sub(r"\s+", " ", self.con.execute("SELECT a.body FROM articles a JOIN documents d ON d.id=a.doc_id WHERE d.so_hieu=? AND a.art_no=?", (so, art)).fetchone()[0])
            rows = re.findall(r"(?<!\d)(\d) (Đến [\d.]+|Trên [\d.]+ đến [\d.]+|Trên [\d.]+) (Đến [\d.]+|Trên [\d.]+ đến [\d.]+|Trên [\d.]+) (\d+)(?= \d |$)", body)
            last = lambda s: s.split()[-1].replace(".", "") if s.startswith("Đến") or "đến" in s else None
            return [(last(y), last(m), r) for _, y, m, r in rows]
        for ver_no, so, art in ((1, "04/2007/QH12", "22"), (2, "109/2025/QH15", "9")):
            ver = registry.FORMULAS["tncn_luong"][ver_no - 1]
            t = table(so, art)
            self.assertEqual([[c, Dc(r) / 100] for _, c, r in t], [[a, Dc(b)] for a, b in ver.params["brackets_month"]], so)
            self.assertEqual([[c, Dc(r) / 100] for c, _, r in t], [[a, Dc(b)] for a, b in ver.params["brackets_year"]], so)

    def test_effective_dates_in_specs_match_statute_text(self):
        def body(so, art):
            return re.sub(r"\s+", " ", self.con.execute("SELECT a.body FROM articles a JOIN documents d ON d.id=a.doc_id WHERE d.so_hieu=? AND a.art_no=?", (so, art)).fetchone()[0])
        self.assertIn("01 tháng 7 năm 2026", body("109/2025/QH15", "29"))
        self.assertIn("01 tháng 7 năm 2025", body("48/2024/QH15", "18"))
        self.assertIn("áp dụng từ kỳ tính thuế năm 2026", body("110/2025/UBTVQH15", "2"))
        self.assertIn("áp dụng từ kỳ tính thuế năm 2020", body("954/2020/UBTVQH14", "2"))
        starts = {fid: [v.valid_from for v in lst] for fid, lst in registry.FORMULAS.items()}
        self.assertEqual(starts["tncn_luong"], ["2020-01-01", "2026-01-01"])
        self.assertEqual(starts["gtgt_khau_tru"], ["2025-07-01"])
        for fid in ("tien_cham_nop", "tncn_khong_cu_tru", "tncn_bds", "tncn_khau_tru_10"):
            self.assertEqual(starts[fid], ["2026-07-01"])

    def test_refuses_when_statute_text_changed(self):
        c2 = sqlite3.connect(self.p)
        c2.row_factory = sqlite3.Row
        old = c2.execute("SELECT a.id, a.body FROM articles a JOIN documents d ON d.id=a.doc_id WHERE d.so_hieu='109/2025/QH15' AND a.art_no='21'").fetchone()
        c2.execute("UPDATE articles SET body=replace(body,'thuế suất 20%','thuế suất 25%') WHERE id=?", (old["id"],))
        c2.commit()
        try:
            msg = self.refused("tncn_khong_cu_tru", {"ref_date": "2026-08-01", "income": 1000}, 409)
            self.assertIn("không khớp", msg)
        finally:
            c2.execute("UPDATE articles SET body=? WHERE id=?", (old["body"], old["id"]))
            c2.commit()
            c2.close()
        self.assertEqual(self.v("tncn_khong_cu_tru", {"ref_date": "2026-08-01", "income": 1000})["tax"], 200)

    def test_refuses_when_document_missing(self):
        c2 = sqlite3.connect(self.p)
        c2.execute("UPDATE documents SET so_hieu='ZZZ-TAM' WHERE so_hieu='253/2026/NĐ-CP'")
        c2.commit()
        try:
            msg = self.refused("tncn_bds", {"ref_date": "2026-08-01", "price": 1}, 409)
            self.assertIn("253/2026/NĐ-CP", msg)
        finally:
            c2.execute("UPDATE documents SET so_hieu='253/2026/NĐ-CP' WHERE so_hieu='ZZZ-TAM'")
            c2.commit()
            c2.close()

    # ---------------- Phiên bản, bất biến, phê duyệt ----------------
    def test_versions_do_not_overlap_and_are_hashed(self):
        for fid, lst in registry.FORMULAS.items():
            spans = sorted((v.valid_from, v.valid_to or "9999-12-31") for v in lst)
            for (a1, b1), (a2, b2) in zip(spans, spans[1:]):
                self.assertLess(b1, a2)
            self.assertEqual(len({v.spec_hash() for v in lst}), len(lst))

    def test_overlap_rejected(self):
        v1 = registry.FORMULAS["tncn_bds"][0]
        try:
            with self.assertRaises(AssertionError):
                registry.register(dataclasses.replace(v1, version=2, valid_from="2027-01-01"))
        finally:
            registry.FORMULAS["tncn_bds"][:] = [v for v in registry.FORMULAS["tncn_bds"] if v.version == 1]

    def test_param_change_changes_hash_and_is_detected_as_drift(self):
        orig = registry.FORMULAS["tncn_khong_cu_tru"][0]
        self.assertNotEqual(orig.spec_hash(), dataclasses.replace(orig, params={"rate": "0.25"}).spec_hash())
        self.assertNotEqual(orig.spec_hash(), dataclasses.replace(orig, fn_rev="2").spec_hash())
        tampered = dataclasses.replace(orig, params={"rate": "0.25"})
        registry.FORMULAS["tncn_khong_cu_tru"][0] = tampered
        try:
            self.assertEqual(registry.sync(self.con), [("tncn_khong_cu_tru", 1)])
            msg = self.refused("tncn_khong_cu_tru", {"ref_date": "2026-08-01", "income": 1000}, 409)
            self.assertIn("thay đổi", msg)
            with self.assertRaises(ValueError):
                registry.approve(self.con, "tncn_khong_cu_tru", 1, "a@x", "ghi chú")
        finally:
            registry.FORMULAS["tncn_khong_cu_tru"][0] = orig
            self.con.execute("UPDATE calc_formula_versions SET drift=0 WHERE formula_id='tncn_khong_cu_tru'")
            self.con.commit()
        self.assertEqual(self.v("tncn_khong_cu_tru", {"ref_date": "2026-08-01", "income": 1000})["tax"], 200)

    def test_label_requires_approval_verified_docs_and_explicit_period(self):
        inp = {"ref_date": "2026-08-01", "income": 1000}
        r = self.run_("tncn_khong_cu_tru", inp)
        self.assertEqual((r["label"], r["flags"]["formula_approved"], r["flags"]["legal_docs_verified"]), (runner.LABEL_REF, False, False))
        self.assertEqual(len(r["label_reasons"]), 2)
        registry.approve(self.con, "tncn_khong_cu_tru", 1, "qa@x.vn", "Đã đối chiếu Điều 21 và tính tay 1.000 × 20% = 200")
        r = self.run_("tncn_khong_cu_tru", inp)
        self.assertEqual((r["flags"]["formula_approved"], r["label"]), (True, runner.LABEL_REF))     # văn bản vẫn chưa xác minh
        self.con.execute("UPDATE documents SET verification_state='VERIFIED' WHERE so_hieu='109/2025/QH15'")
        self.con.commit()
        r = self.run_("tncn_khong_cu_tru", inp)
        self.assertEqual((r["label"], r["label_reasons"]), (runner.LABEL_OK, []))
        r2 = self.run_("tncn_khong_cu_tru", {"income": 1000})                                      # kỳ mặc định (hôm nay=2026-12-15) → vẫn chỉ tham khảo
        self.assertEqual((r2["label"], r2["flags"]["ref_defaulted"]), (runner.LABEL_REF, True))
        with self.assertRaises(ValueError):
            registry.revoke(self.con, "tncn_khong_cu_tru", 1, "qa@x.vn", "  ")
        registry.revoke(self.con, "tncn_khong_cu_tru", 1, "qa@x.vn", "Phát hiện sai")
        self.assertEqual(self.run_("tncn_khong_cu_tru", inp)["label"], runner.LABEL_REF)
        self.con.execute("UPDATE documents SET verification_state='UNVERIFIED' WHERE so_hieu='109/2025/QH15'")
        self.con.commit()
        hist = [x["event"] for x in [e for e in registry.listing(self.con) if e["formula_id"] == "tncn_khong_cu_tru"][0]["history"]]
        self.assertEqual(hist, ["created", "approved", "revoked"])

    def test_runs_are_stored_exactly(self):
        r = self.run_("tien_cham_nop", {"amount": "100000000.50", "due_date": "2026-07-20", "pay_date": "2026-08-20"}, user_id=7)
        row = self.con.execute("SELECT * FROM calc_runs WHERE id=?", (r["run_id"],)).fetchone()
        self.assertEqual((row["user_id"], row["formula_id"], row["version"]), (7, "tien_cham_nop", 1))
        self.assertEqual(json.loads(row["inputs_json"])["amount"], "100000000.50")
        self.assertEqual(json.loads(row["result_json"])["values"]["fee"], "900000")        # 100.000.000,50 × 0,0003 × 30 = 900.000,0045 → 900.000
        self.assertEqual(len(row["inputs_hash"]), 64)

    def test_refused_runs_are_not_stored(self):
        n = self.con.execute("SELECT count(*) FROM calc_runs").fetchone()[0]
        self.refused("tncn_luong", {"tax_year": 2010, "income": 1}, 422)
        with self.assertRaises(InputError):
            self.run_("tncn_luong", {"tax_year": 2026, "income": -1})
        self.assertEqual(self.con.execute("SELECT count(*) FROM calc_runs").fetchone()[0], n)

    def test_result_shape_for_ui(self):
        r = self.run_("tien_cham_nop", {"amount": 1, "due_date": "2026-07-20", "pay_date": "2026-08-20"})
        for k in ("rows", "steps", "formula", "basis", "assumptions", "version", "flags", "label", "values", "exceptions", "disclaimer"):
            self.assertIn(k, r)
        self.assertTrue(all(isinstance(x, list) and len(x) == 2 for x in r["rows"]))
        self.assertTrue(r["basis"] and all(isinstance(b, str) for b in r["basis"]))

    def test_non_dict_input(self):
        for bad in (None, [], "x", 5):
            with self.assertRaises(InputError):
                self.run_("tncn_luong", bad)


if __name__ == "__main__":
    unittest.main()
