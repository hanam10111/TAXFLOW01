import datetime
import os
import tempfile
import unittest

import fx_any
import invoice_any as ia


class FxParse(unittest.TestCase):
    def test_three_columns_vn_format(self):
        r, w = fx_any.parse_rates("USD US DOLLAR 25.880 25.910 26.270\nJPY 160,10 162,00 170,50\nLAK - 1,10 1,40")
        self.assertEqual(r["USD"], (25880.0, 25910.0, 26270.0))
        self.assertEqual(r["JPY"], (160.1, 162.0, 170.5))
        self.assertEqual(r["LAK"], (None, 1.1, 1.4))
        self.assertFalse(w)

    def test_denomination_row_ignored_numbers(self):
        r, _ = fx_any.parse_rates("USD (50,100) 25,890 25,920 26,280\nUSD (5,10,20) 25,800 25,920 26,280")
        self.assertEqual(r["USD"], (25890.0, 25920.0, 26280.0))

    def test_abnormal_flagged(self):
        _, w = fx_any.parse_rates("USD 25,000 25,500 25,100")
        self.assertTrue(w)

    def test_bank_and_date(self):
        self.assertEqual(fx_any.detect_bank("x/VCB_2026-01-15.pdf", ""), "Vietcombank")
        self.assertEqual(fx_any.detect_bank("x/a.pdf", "Bang ty gia BIDV"), "BIDV")
        self.assertEqual(fx_any.date_from_path("x/ACB_17.01.2026.csv"), datetime.date(2026, 1, 17))
        self.assertEqual(fx_any.date_from_path("x/20260116_BIDV.pdf"), datetime.date(2026, 1, 16))


class InvoiceParse(unittest.TestCase):
    def test_dates(self):
        self.assertEqual(ia.parse_date_text("Mar 31, 2025")[0], datetime.date(2025, 3, 31))
        self.assertEqual(ia.parse_date_text("12 March 2025")[0], datetime.date(2025, 3, 12))
        self.assertEqual(ia.parse_date_text("15 tháng 4, 2025")[0], datetime.date(2025, 4, 15))
        self.assertEqual(ia.parse_date_text("2025-03-05")[0], datetime.date(2025, 3, 5))
        d, amb = ia.parse_date_text("03/04/2025")
        self.assertEqual(d, datetime.date(2025, 4, 3))
        self.assertTrue(amb)

    def test_amounts(self):
        lines = ia._lines("Subtotal USD 1,250.00\nGST 9% USD 112.50\nTotal Amount Due USD 1,362.50")
        sub, tax, total, rate, _ = ia.get_amounts(lines)
        self.assertEqual((sub, tax, total, rate), (1250.0, 112.5, 1362.5, 9.0))
        lines = ia._lines("Tổng phụ 12.500.000 ₫\nTổng cộng 12.500.000 ₫")
        self.assertEqual(ia.get_amounts(lines)[2], 12500000.0)

    def test_vendor(self):
        t = "Agoda Company Pte. Ltd.\n30 Cecil Street, Singapore\nCÔNG TY TNHH ABC"
        v, c, _ = ia.get_vendor(t, ia._lines(t))
        self.assertEqual(v, "Agoda Company Pte. Ltd.")
        self.assertEqual(c, "Singapore")

    def test_excel_formulas_no_error(self):
        row = dict(vendor="X Pte. Ltd.", country="Singapore", vtax="", inv="1", date=datetime.date(2025, 1, 2),
                   cat="Quảng cáo trực tuyến", buyer="", btax="", cur="USD", sub=100.0, tax=0.0, total=100.0,
                   status="Đã thanh toán", file="a.pdf", conf="Cao", notes="", fx=25000.0, fxsrc="t")
        out = os.path.join(tempfile.mkdtemp(), "o.xlsx")
        ia.build_excel([row], out)
        import openpyxl
        self.assertIn("Tham số thuế", openpyxl.load_workbook(out).sheetnames)


if __name__ == "__main__":
    unittest.main()


class FxNotes(unittest.TestCase):
    """Dòng ghi chú (tỷ giá trung tâm/sàn/trần) in kèm bảng không được lấy làm tỷ giá của USD."""
    NOTE = ("Tỷ giá trung tâm do NHNN công bố: 1 USD = 25.283 VND (Central exchange rate by SBV: 1 USD = 25.283 VND)\n"
            "USD: Tỷ giá sàn 24.019/ Tỷ giá trần 26.547(USD: Floor rate 24.019/ Ceilling rate 26.547)\n")
    TABLE = "Mã NT  Mua tiền mặt  Mua CK  Bán\nUSD 25.880 25.910 26.270\nEUR 29.100 29.250 30.050\nJPY 160,10 162,00 170,50\n"

    def test_note_lines_are_not_rates(self):
        r, w = fx_any.parse_rates(self.NOTE + self.TABLE)
        self.assertEqual(r["USD"], (25880.0, 25910.0, 26270.0))
        self.assertEqual(r["EUR"], (29100.0, 29250.0, 30050.0))
        self.assertEqual(w, [])
        self.assertNotIn(24019.0, [x for v in r.values() for x in v if x])

    def test_note_after_table_and_ocr_without_accents(self):
        r, _ = fx_any.parse_rates(self.TABLE + "Ty gia san 24.019 Ty gia tran 26.547\nUSD: Ty gia san 24.019/ Ty gia tran 26.547\n")
        self.assertEqual(r["USD"], (25880.0, 25910.0, 26270.0))

    def test_only_notes_means_no_rates(self):
        self.assertEqual(fx_any.parse_rates(self.NOTE)[0], {})

    def test_plain_rows_still_parse_and_unrelated_text_untouched(self):
        r, _ = fx_any.parse_rates("USD 25.000 25.100 25.500\nUSD/VND tham khảo")
        self.assertEqual(r["USD"], (25000.0, 25100.0, 25500.0))

    def test_bank_detection_not_hijacked_by_central_rate_note(self):
        self.assertEqual(fx_any.detect_bank("x/a.pdf", self.NOTE + "NGAN HANG TMCP CONG THUONG VIET NAM VietinBank\n" + self.TABLE), "VietinBank")
        self.assertEqual(fx_any.detect_bank("VIETTIN/2026-01-15.pdf", self.NOTE + self.TABLE), "VietinBank")
        self.assertEqual(fx_any.detect_bank("x/a.pdf", self.NOTE + self.TABLE), "NHNN (tỷ giá trung tâm)")


class FxRunParallel(unittest.TestCase):
    """run_fx: chạy song song (tiến trình con) cho kết quả y hệt chạy tuần tự; file trùng ngày không bị đọc lại; hủy được."""

    def _mk(self, d):
        import openpyxl
        for day in ("2026-01-05", "2026-01-06", "2026-01-07"):
            with open(os.path.join(d, f"{day}_Vietcombank.csv"), "w", encoding="utf-8") as f:
                f.write("Tỷ giá trung tâm do NHNN công bố: 1 USD = 25.283 VND\nUSD: Tỷ giá sàn 24.019/ Tỷ giá trần 26.547\nMã,Mua TM,Mua CK,Bán\nUSD,25.880,25.910,26.270\nEUR,29.100,29.250,30.050\n")
        os.makedirs(os.path.join(d, "dup"))
        with open(os.path.join(d, "dup", "2026-01-05_Vietcombank.csv"), "w", encoding="utf-8") as f:
            f.write("USD,1,2,3\n")

    def _rows(self, out):
        import openpyxl
        ws = openpyxl.load_workbook(out)["Chi tiết"]
        return sorted(tuple(r) for r in ws.iter_rows(min_row=2, max_col=7, values_only=True))

    def test_parallel_equals_sequential_and_dup_skipped(self):
        with tempfile.TemporaryDirectory() as d, tempfile.TemporaryDirectory() as o:
            self._mk(d)
            logs = []
            os.environ["TOOLS_OCR_WORKERS"] = "2"
            try:
                fx_any.run_fx([d], os.path.join(o, "p.xlsx"), log=logs.append)
                os.environ["TOOLS_OCR_INPROCESS"] = "1"
                fx_any.run_fx([d], os.path.join(o, "s.xlsx"), log=lambda *_: None)
            finally:
                os.environ.pop("TOOLS_OCR_WORKERS", None)
                os.environ.pop("TOOLS_OCR_INPROCESS", None)
            a, b = self._rows(os.path.join(o, "p.xlsx")), self._rows(os.path.join(o, "s.xlsx"))
            self.assertEqual(a, b)
            self.assertEqual(len(a), 6)                                   # 3 ngày × (USD, EUR); file trùng không vào
            self.assertTrue(any("song song" in str(x) for x in logs))
            self.assertEqual([r[4:7] for r in a if r[3] == "USD"][0], (25880, 25910, 26270))

    def test_cancel(self):
        with tempfile.TemporaryDirectory() as d, tempfile.TemporaryDirectory() as o:
            self._mk(d)
            os.environ["TOOLS_OCR_WORKERS"] = "2"
            try:
                with self.assertRaises(Exception) as cm:
                    fx_any.run_fx([d], os.path.join(o, "c.xlsx"), log=lambda *_: None, cancel=lambda: True)
            finally:
                os.environ.pop("TOOLS_OCR_WORKERS", None)
            self.assertEqual(cm.exception.__class__.__name__, "Cancelled")


class RapidEngineCompat(unittest.TestCase):
    """RapidOCR mỗi phiên bản đặt InferenceSession ở một nơi khác nhau; không được vì thế mà OCR hỏng hẳn."""

    def _run(self, where):
        import sys, types, importlib
        from unittest import mock
        import engine
        calls = []

        class FakeSession:
            def __init__(self, path, sess_options=None, providers=None, **kw):
                calls.append(sess_options)

        class FakeOpts:
            intra_op_num_threads = 0
            inter_op_num_threads = 0

        pkg = types.ModuleType("rapidocr_onnxruntime")
        utils = types.ModuleType("rapidocr_onnxruntime.utils")      # bản mới: KHÔNG có InferenceSession ở đây
        other = types.ModuleType("rapidocr_onnxruntime.ch_ppocr_v3_det.utils")
        holder = {"utils": utils, "other": other}
        if where in holder:
            setattr(holder[where], "InferenceSession", FakeSession)

        class RapidOCR:
            def __init__(self):
                for m in (utils, other):
                    sess = getattr(m, "InferenceSession", None)
                    if sess:
                        sess("x", sess_options=FakeOpts(), providers=[])
        pkg.RapidOCR = RapidOCR
        mods = {"rapidocr_onnxruntime": pkg, "rapidocr_onnxruntime.utils": utils,
                "rapidocr_onnxruntime.ch_ppocr_v3_det.utils": other}
        old = engine._RAPID
        engine._RAPID = None
        try:
            with mock.patch.dict(sys.modules, mods), mock.patch.dict(os.environ, {"TOOLS_OCR_THREADS": "1"}):
                eng = engine._rapid_engine()
            restored = getattr(holder.get(where), "InferenceSession", None) if where in holder else None
        finally:
            engine._RAPID = old
        return eng, calls, restored, FakeSession

    def test_session_in_other_module_is_limited(self):
        eng, calls, restored, fake = self._run("other")
        self.assertIsNotNone(eng)
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0].intra_op_num_threads, 1)
        self.assertIs(restored, fake)           # đã trả lại bản gốc

    def test_session_in_utils_is_limited(self):
        eng, calls, restored, fake = self._run("utils")
        self.assertEqual(calls[0].intra_op_num_threads, 1)

    def test_no_session_attribute_anywhere_still_works(self):
        eng, calls, restored, fake = self._run("none")
        self.assertIsNotNone(eng)
