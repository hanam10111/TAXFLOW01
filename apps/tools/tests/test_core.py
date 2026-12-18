# -*- coding: utf-8 -*-
"""Kiểm thử tự động. Chạy:  python -m unittest discover -s tests -v"""
import os
import sys
import tempfile
import unittest
import zipfile
from datetime import date

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import openpyxl  # noqa: E402

import common  # noqa: E402
import to_khai  # noqa: E402


def make_hq7x(path, so_tk="308592745330", loai="E62  2", usd="14.686,2", tygia=" - 26.089",
              ghichu="HĐ số: MP/HFT/VN-01H/2026 ngày 05/12/2025"):
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.cell(4, 5, so_tk)
    ws.cell(6, 12, loai)
    ws.cell(8, 6, "05/01/2026")
    ws.cell(30, 6, "HARBOR FREIGHT TOOLS")
    ws.cell(35, 6, "US")
    ws.cell(39, 8, "VAN123")
    ws.cell(49, 18, "INV-001")
    ws.cell(51, 19, "04/01/2026")
    ws.cell(52, 19, "TTR")
    ws.cell(53, 21, usd)
    ws.cell(55, 19, tygia)
    ws.cell(64, 6, ghichu)
    wb.save(path)


class NumberParsing(unittest.TestCase):
    def test_vietnamese_formats(self):
        cases = {"14.686,2": 14686.2, "1.234.567": 1234567, "26.089": 26089, "0,5": 0.5,
                 "1,234.56": 1234.56, "1.234,5": 1234.5, "12,5": 12.5, "1.500": 1500}
        for s, want in cases.items():
            self.assertAlmostEqual(to_khai._vn_num(s), want, msg=s)

    def test_real_excel_numbers_untouched(self):
        self.assertEqual(to_khai._vn_num(14686.2), 14686.2)   # lỗi cũ: biến thành 146862
        self.assertEqual(to_khai._vn_num(26089), 26089.0)

    def test_empty_and_garbage(self):
        for s in (None, "", "abc", "-", True):
            self.assertIsNone(to_khai._vn_num(s))

    def test_tygia(self):
        self.assertEqual(to_khai._parse_tygia(" - 26.089"), 26089.0)
        self.assertEqual(to_khai._parse_tygia(26089), 26089.0)
        self.assertIsNone(to_khai._parse_tygia("abc"))

    def test_dates_loaihinh_hd(self):
        self.assertEqual(to_khai._parse_date("5/1/2026"), date(2026, 1, 5))
        self.assertIsNone(to_khai._parse_date("31/02/2026"))
        self.assertEqual(to_khai._parse_loaihinh("E62  2"), "E62")
        self.assertEqual(to_khai._parse_loaihinh("Mã loại hình"), "")
        so, ng = to_khai._parse_hd_from_ghichu("HĐ số: MP/HFT/VN-01H/2026 ngày 05/12/2025")
        self.assertEqual((so, ng), ("MP/HFT/VN-01H/2026", date(2025, 12, 5)))


class Extraction(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.d = self.tmp.name

    def tearDown(self):
        self.tmp.cleanup()

    def test_parse_hq7x(self):
        p = os.path.join(self.d, "ToKhaiHQ7X_1.xlsx")
        make_hq7x(p)
        r = to_khai.read_one_tk(p)
        self.assertEqual(r["so_tk"], "308592745330")
        self.assertEqual(r["loai_hinh"], "E62")
        self.assertEqual(r["tri_gia_usd"], 14686.2)
        self.assertEqual(r["tygia"], 26089.0)
        self.assertEqual(r["tri_gia_vnd"], round(14686.2 * 26089))
        self.assertEqual(r["ngay_tk"], date(2026, 1, 5))
        self.assertEqual(r["so_hd"], "MP/HFT/VN-01H/2026")

    def test_not_a_customs_file(self):
        p = os.path.join(self.d, "random.xlsx")
        wb = openpyxl.Workbook()
        wb.active["A1"] = "xin chào"
        wb.save(p)
        with self.assertRaises(ValueError):
            to_khai.read_one_tk(p)

    def test_full_run_dedup_errors_and_sheets(self):
        src = os.path.join(self.d, "src")
        os.makedirs(src)
        make_hq7x(os.path.join(src, "a.xlsx"), so_tk="308000000001", usd="1.000,50")
        make_hq7x(os.path.join(src, "b.xlsx"), so_tk="308000000002", loai="B11", usd="2.000,00")
        make_hq7x(os.path.join(src, "dup.xlsx"), so_tk="308000000001")             # trùng a.xlsx
        make_hq7x(os.path.join(src, "~$temp.xlsx"), so_tk="308000000009")          # file tạm Excel -> bỏ qua
        wb = openpyxl.Workbook()
        wb.save(os.path.join(src, "rac.xlsx"))                                      # không phải tờ khai
        with zipfile.ZipFile(os.path.join(self.d, "more.zip"), "w") as z:
            make_hq7x(os.path.join(self.d, "c.xlsx"), so_tk="308000000003", loai="E31")
            z.write(os.path.join(self.d, "c.xlsx"), "inner/c.xlsx")
        out = os.path.join(self.d, "out.xlsx")
        res = to_khai.run_to_khai([src, os.path.join(self.d, "more.zip")], out, log=lambda m: None)
        self.assertEqual((res["ok"], res["duplicates"], res["errors"]), (3, 1, 1))
        wb = openpyxl.load_workbook(out)
        self.assertEqual(wb.sheetnames, ["THEO DÕI HỒ SƠ", "TỔNG HỢP", "KIỂM TRA"])
        ws = wb["THEO DÕI HỒ SƠ"]
        self.assertEqual(ws.cell(5, 13).value, "308000000001")
        self.assertEqual(ws.cell(5, 14).value.date(), date(2026, 1, 5))           # ngày thật, không phải chữ
        self.assertEqual(ws.cell(5, 17).value, 1000.5)
        self.assertEqual(ws.cell(8, 2).value, "TỔNG CỘNG")
        self.assertTrue(str(ws.cell(8, 17).value).startswith("=SUBTOTAL"))

    def test_cancel(self):
        src = os.path.join(self.d, "src")
        os.makedirs(src)
        make_hq7x(os.path.join(src, "a.xlsx"))
        with self.assertRaises(common.Cancelled):
            to_khai.run_to_khai([src], os.path.join(self.d, "o.xlsx"), log=lambda m: None, cancel=lambda: True)
        self.assertFalse(os.path.exists(os.path.join(self.d, "o.xlsx")))

    def test_no_files(self):
        with self.assertRaises(RuntimeError):
            to_khai.run_to_khai([self.d], os.path.join(self.d, "o.xlsx"), log=lambda m: None)


class Archives(unittest.TestCase):
    def test_zip_slip_blocked(self):
        with tempfile.TemporaryDirectory() as d:
            zp = os.path.join(d, "evil.zip")
            with zipfile.ZipFile(zp, "w") as z:
                z.writestr("../../escaped.txt", "x")
                z.writestr("ok/good.txt", "y")
            dest = os.path.join(d, "dest")
            logs = []
            self.assertTrue(common.extract_archive(zp, dest, logs.append))
            self.assertTrue(os.path.exists(os.path.join(dest, "ok", "good.txt")))
            self.assertFalse(os.path.exists(os.path.join(d, "escaped.txt")))
            self.assertFalse(os.path.exists(os.path.join(os.path.dirname(d), "escaped.txt")))
            self.assertTrue(any("không an toàn" in m for m in logs))


if __name__ == "__main__":
    unittest.main()
