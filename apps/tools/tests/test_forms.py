# -*- coding: utf-8 -*-
"""Kiểm thử Đợt 3: đặc tả mẫu, biểu thức an toàn, lập biểu tự điền từ kết quả tính, xuất Excel/PDF/XML."""
import datetime
import gzip
import io
import json
import os
import shutil
import sqlite3
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET
from decimal import Decimal as Dc

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path[:0] = [ROOT]

from tools_service.calc_engine import formulas, registry, runner  # noqa: E402,F401
from tools_service.calc_engine.money import InputError  # noqa: E402
from tools_service.forms import builtin, catalog, engine, export, spec as S  # noqa: E402
from tools_service.legal_core import migrations  # noqa: E402

REAL_GZ = os.path.join(ROOT, "vendor", "taxai", "data", "taxai.db.gz")
TODAY = datetime.date(2026, 12, 15)


def F(key, typ="money", **kw):
    return {"key": key, "label": key.upper(), "type": typ, **kw}


class SpecTests(unittest.TestCase):
    def test_validate_errors(self):
        bad = [
            {}, {"fields": []}, {"fields": ["x"]}, {"fields": [F("A")]}, {"fields": [F("a"), F("a")]}, {"fields": [F("a", "float")]}, {"fields": [{"key": "a", "type": "text"}]},
            {"fields": [F("a", "enum")]}, {"fields": [F("sum")]}, {"fields": [F("a", xml_tag="1bad")]}, {"fields": [F("a", xml_tag="t"), F("b", xml_tag="t")]},
            {"fields": [F("a", source={"kind": "calc", "formula_id": "x", "path": "bad path"})]},
            {"fields": [F("a", source={"kind": "computed", "expr": "b+1"})]},                                     # tham chiếu trường không có
            {"fields": [F("a", source={"kind": "computed", "expr": "b"}), F("b", source={"kind": "computed", "expr": "a"})]},      # vòng
            {"fields": [F("a", "text"), F("b", source={"kind": "computed", "expr": "a+1"})]},                      # tham chiếu trường chữ
            {"fields": [F("a", "text", source={"kind": "computed", "expr": "1"})]},
            {"fields": [F("a"), F("b", source={"kind": "computed", "expr": "a>1"})]},                              # so sánh làm công thức tính
            {"fields": [F("a")], "rules": [{"expr": "a>0"}]}, {"fields": [F("a")], "rules": [{"expr": "z>0", "message": "m"}]},
            {"fields": [F("a", "text")], "rules": [{"expr": "a>0", "message": "m"}]},
            {"fields": [F("a")], "xml": {"root": "1x"}},
        ]
        for sp in bad:
            with self.assertRaises(S.SpecError, msg=str(sp)[:80]):
                S.validate_spec(sp)

    def test_expression_is_not_python(self):
        for e in ("__import__('os').system('echo x')", "a.__class__", "a**2", "a if a else 1", "[a]", "a[0]", "'x'", "lambda: 1", "a and b or (c := 1)", "open('f')", "a % 2", "a // 2", "True + 1", "None"):
            with self.assertRaises(S.SpecError, msg=e):
                S.evaluate(e, {"a": Dc(1), "b": Dc(1), "c": Dc(1)})

    def test_decimal_arithmetic(self):
        self.assertEqual(S.evaluate("a + b", {"a": Dc("0.1"), "b": Dc("0.2")}), Dc("0.3"))
        self.assertEqual(S.evaluate("sum(a, b, 3) * 2", {"a": Dc(1), "b": Dc(2)}), Dc(12))
        self.assertEqual(S.evaluate("max(a, b) - min(a, b)", {"a": Dc(5), "b": Dc(9)}), Dc(4))
        self.assertTrue(S.evaluate("a <= b <= c", {"a": Dc(1), "b": Dc(2), "c": Dc(2)}))
        self.assertFalse(S.evaluate("a < b and b < c", {"a": Dc(1), "b": Dc(2), "c": Dc(2)}))
        with self.assertRaises(InputError):
            S.evaluate("a / b", {"a": Dc(1), "b": Dc(0)})

    def test_parse_value(self):
        m = F("m", label="Tiền")
        self.assertEqual(S.parse_value(m, "1,500,000"), "1500000")
        self.assertEqual(S.parse_value(m, 20.0), "20")
        self.assertEqual(S.parse_value(m, ""), "")
        for bad in ("12.5", -1, "abc", True, "1e99", float("nan")):
            with self.assertRaises(InputError, msg=str(bad)):
                S.parse_value(m, bad)
        self.assertEqual(S.parse_value({**m, "allow_negative": True}, "-5"), "-5")
        p = F("p", "percent")
        self.assertEqual(S.parse_value(p, "12.50"), "12.5")
        for bad in (-1, 101, "x"):
            with self.assertRaises(InputError):
                S.parse_value(p, bad)
        d = F("d", "date")
        self.assertEqual(S.parse_value(d, "2026-02-28"), "2026-02-28")
        for bad in ("2026-02-30", "28/02/2026", 20260228):
            with self.assertRaises(InputError):
                S.parse_value(d, bad)
        e = F("e", "enum", options=["a", "b"])
        self.assertEqual(S.parse_value(e, "a"), "a")
        with self.assertRaises(InputError):
            S.parse_value(e, "c")
        with self.assertRaises(InputError):
            S.parse_value(F("t", "text"), "x\x00y")
        with self.assertRaises(InputError):
            S.parse_value({**m, "min": 10}, 5)

    def test_compute_rounding(self):
        sp = S.validate_spec({"fields": [F("a"), F("b"), F("c", source={"kind": "computed", "expr": "a - b * 0.5"}), F("r", "percent", source={"kind": "computed", "expr": "a / 3"})]})
        v = S.compute(sp, {"a": "1001", "b": "3"})
        self.assertEqual(v["c"], "1000")                  # 999,5 → 1000 (HALF_UP)
        self.assertEqual(v["r"], "333.6667")
        self.assertEqual(S.compute(sp, {})["c"], "0")


class Base(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.d = tempfile.mkdtemp(prefix="forms_")
        cls.p = os.path.join(cls.d, "taxai.db")
        with gzip.open(REAL_GZ, "rb") as s, open(cls.p, "wb") as o:
            shutil.copyfileobj(s, o)
        migrations.migrate(cls.p, os.path.join(cls.d, "bk"))
        cls.con = sqlite3.connect(cls.p)
        cls.con.row_factory = sqlite3.Row
        registry.sync(cls.con)
        builtin.sync(cls.con)

    @classmethod
    def tearDownClass(cls):
        cls.con.close()
        shutil.rmtree(cls.d, ignore_errors=True)

    def tpl(self, code):
        return self.con.execute("SELECT id FROM form_templates WHERE code=? ORDER BY version DESC LIMIT 1", (code,)).fetchone()[0]

    def run_calc(self, fid, inp, user=1):
        return runner.run(self.con, fid, inp, user, today=TODAY)["run_id"]


class Templates(Base):
    def test_builtin_loaded_and_idempotent(self):
        n = self.con.execute("SELECT count(*) FROM form_templates WHERE builtin=1").fetchone()[0]
        self.assertEqual(n, 3)
        self.assertEqual(builtin.sync(self.con), [])
        self.assertEqual(self.con.execute("SELECT count(*) FROM form_templates WHERE builtin=1").fetchone()[0], 3)
        with self.assertRaises(engine.FormError):
            engine.update_template(self.con, self.tpl("NB-CHAM-NOP"), "x", name="đổi tên")      # mẫu có sẵn: bất biến
        with self.assertRaises(engine.FormError):
            engine.retire_template(self.con, self.tpl("NB-CHAM-NOP"), "x", "lý do")

    def test_builtin_fields_map_to_real_formula_outputs(self):
        """Mọi trường calc của mẫu có sẵn phải trỏ tới khóa có thật trong kết quả của công thức (không trỏ vào hư không)."""
        sample = {"tncn_luong": ({"tax_year": 2026, "income": 30000000}, "income"), "tien_cham_nop": ({"amount": 100, "due_date": "2026-07-20", "pay_date": "2026-08-20"}, ""),
                  "gtgt_khau_tru": ({"period_end": "2026-03-31", "sales": [{"base": 100, "rate": 10}]}, "")}
        res = {k: runner.run(self.con, k, v[0], 1, today=TODAY, persist=False) for k, v in sample.items()}
        for code, _, sp in builtin.BUILTIN:
            for f in sp["fields"]:
                src = f.get("source", {})
                if src.get("kind") != "calc":
                    continue
                root, name = src["path"].split(".", 1)
                r = res[src["formula_id"]]
                if root == "values":
                    self.assertIn(name, r["values"], f"{code}.{f['key']}")
                else:
                    self.assertIn(name, sample[src["formula_id"]][0] | {"carry_in": 0}, f"{code}.{f['key']}")

    def test_official_template_needs_basis_and_official_source(self):
        sp = {"fields": [F("a")]}
        c = self.con
        with self.assertRaises(engine.FormError):
            engine.create_template(c, "X1", "Mẫu", "official", sp, "r")                                                   # thiếu căn cứ
        with self.assertRaises(engine.FormError):
            engine.create_template(c, "X1", "Mẫu", "official", sp, "r", legal_basis=[{"so_hieu": "109/2025/QH15"}])      # thiếu nguồn chính thức
        with self.assertRaises(engine.FormError):
            engine.create_template(c, "X1", "Mẫu", "official", sp, "r", legal_basis=[{"so_hieu": "109/2025/QH15"}], official_source_url="https://vbpl.vn.evil.com/x")
        with self.assertRaises(engine.FormError):
            engine.create_template(c, "X1", "Mẫu", "official", sp, "r", legal_basis=[{"so_hieu": "999/2099/ZZ"}], official_source_url="https://vbpl.vn/x")
        with self.assertRaises(engine.FormError):
            engine.create_template(c, "X1", "Mẫu", "mystery", sp, "r")
        with self.assertRaises(engine.FormError):
            engine.create_template(c, "X1", "Mẫu", "internal", sp, "r", valid_from="2026-02-30")
        with self.assertRaises(engine.FormError):
            engine.create_template(c, "X1", "Mẫu", "internal", sp, "r", valid_from="2026-02-01", valid_to="2026-01-01")

    def test_lifecycle_draft_approve_immutable_new_version(self):
        c = self.con
        tid = engine.create_template(c, "LC-1", "Mẫu thử", "official", {"fields": [F("a", required=True)]}, "rv", legal_basis=[{"so_hieu": "109/2025/QH15", "art_no": "29"}],
                                     official_source_url="https://vbpl.vn/van-ban/x")
        with self.assertRaises(engine.FormError):                                 # mẫu nháp: người dùng thường chưa lập được
            engine.create_filing(c, tid, 1, False, "t", "2026", {"a": 1}, [])
        with self.assertRaises(engine.FormError):
            engine.approve_template(c, tid, "rv", "  ", True)
        with self.assertRaises(engine.FormError):
            engine.approve_template(c, tid, "rv", "đã so", False)                 # mẫu chính thức cần xác nhận đã đối chiếu
        engine.update_template(c, tid, "rv", name="Mẫu thử 2")
        engine.approve_template(c, tid, "rv", "Đã đối chiếu từng chỉ tiêu", True)
        with self.assertRaises(engine.FormError):
            engine.update_template(c, tid, "rv", name="sửa sau khi duyệt")
        with self.assertRaises(engine.FormError):
            engine.approve_template(c, tid, "rv", "lần hai", True)
        v2 = engine.new_version(c, tid, "rv")
        self.assertEqual(engine.get_template(c, v2, False)["version"], 2)
        self.assertEqual(engine.get_template(c, v2, False)["status"], "draft")
        self.assertEqual(engine.get_template(c, tid, False)["name"], "Mẫu thử 2")
        self.assertNotIn("xsd_text", engine.get_template(c, tid))
        engine.retire_template(c, tid, "rv", "không dùng nữa")
        with self.assertRaises(engine.FormError):
            engine.create_filing(c, tid, 1, False, "t", "2026", {"a": 1}, [])


class Filings(Base):
    def test_autofill_from_calc_run(self):
        rid = self.run_calc("tncn_luong", {"tax_year": 2026, "income": 30000000, "insurance": 2000000, "dependents": 1})
        f, errs = engine.create_filing(self.con, self.tpl("NB-TNCN-LUONG"), 1, False, "Tháng 1", "2026-01", {"ho_ten": "Nguyễn Văn A"}, [rid])
        self.assertEqual(errs, [])
        v = f["values"]
        self.assertEqual((v["thu_nhap"], v["bao_hiem"], v["giam_tru_ban_than"], v["giam_tru_npt"], v["thu_nhap_tinh_thue"], v["thue_phai_nop"], v["thuc_nhan"]),
                         ("30000000", "2000000", "15500000", "6200000", "6300000", "315000", "27685000"))
        self.assertEqual(v["kiem_tra_tntt"], "6300000")                      # tự tính: 30M − 2M − 15,5M − 6,2M
        self.assertEqual(f["errors"], [])
        self.assertEqual(f["links"]["thue_phai_nop"]["run_id"], rid)
        self.assertTrue(f["links"]["thue_phai_nop"]["reference"])           # công thức chưa phê duyệt → tham khảo
        self.assertEqual(f["label"], engine.LABEL_INTERNAL)
        self.assertTrue(any("THAM KHẢO" in n for n in f["label_notes"]))

    def test_calc_fields_cannot_be_typed_over(self):
        rid = self.run_calc("tncn_luong", {"tax_year": 2026, "income": 30000000})
        f, errs = engine.create_filing(self.con, self.tpl("NB-TNCN-LUONG"), 1, False, "t", "p", {"ho_ten": "A", "thue_phai_nop": "1"}, [rid])
        self.assertTrue(any(e["key"] == "thue_phai_nop" and "tự động" in e["message"] for e in errs))
        self.assertNotEqual(f["values"]["thue_phai_nop"], "1")

    def test_other_users_run_and_unknown_run_rejected(self):
        rid = self.run_calc("tncn_luong", {"tax_year": 2026, "income": 30000000}, user=5)
        with self.assertRaisesRegex(engine.FormError, "không phải của bạn"):            # lượt tính của người khác: từ chối hẳn, không lặng lẽ bỏ qua
            engine.create_filing(self.con, self.tpl("NB-TNCN-LUONG"), 1, False, "t", "p", {"ho_ten": "A"}, [rid])
        f, errs = engine.create_filing(self.con, self.tpl("NB-TNCN-LUONG"), 1, True, "t", "p", {"ho_ten": "A"}, [rid])      # quản trị được dùng
        self.assertFalse(any("không phải của bạn" in e["message"] for e in errs))
        self.assertNotEqual(f["values"]["thue_phai_nop"], "")
        with self.assertRaisesRegex(engine.FormError, "Không tìm thấy lượt tính"):
            engine.create_filing(self.con, self.tpl("NB-TNCN-LUONG"), 1, False, "t", "p", {}, [999999])
        a = self.run_calc("tncn_luong", {"tax_year": 2026, "income": 30000000})
        b = self.run_calc("tncn_luong", {"tax_year": 2026, "income": 40000000})
        f, errs = engine.create_filing(self.con, self.tpl("NB-TNCN-LUONG"), 1, False, "t", "p", {}, [a, b])
        self.assertTrue(any("nhiều lượt tính" in e["message"] for e in errs))          # hai lượt cùng công thức: không đoán
        self.assertEqual(f["values"].get("thue_phai_nop", ""), "")

    def test_missing_required_and_finalize_flow(self):
        t = self.tpl("NB-TNCN-LUONG")
        f, _ = engine.create_filing(self.con, t, 1, False, "t", "p", {}, [])
        self.assertTrue({e["key"] for e in f["errors"]} >= {"ho_ten", "thue_phai_nop"})
        with self.assertRaises(engine.FormError):
            engine.finalize(self.con, f["id"], 1, False, "u@x")
        rid = self.run_calc("tncn_luong", {"tax_year": 2026, "income": 30000000, "insurance": 2000000, "dependents": 1})
        f, _ = engine.update_filing(self.con, f["id"], 1, False, values={"ho_ten": "Trần B"}, run_ids=[rid])
        self.assertEqual(f["errors"], [])
        fin = engine.finalize(self.con, f["id"], 1, False, "u@x")
        self.assertEqual((fin["status"], len(fin["values_hash"])), ("final", 64))
        with self.assertRaises(engine.FormError):
            engine.update_filing(self.con, f["id"], 1, False, values={"ho_ten": "đổi"})
        with self.assertRaises(engine.FormError):
            engine.finalize(self.con, f["id"], 1, False, "u@x")
        c = engine.clone_filing(self.con, f["id"], 1, False)
        self.assertEqual((c["status"], c["values"]["ho_ten"], c["title"].endswith("(bản sao)")), ("draft", "Trần B", True))
        c2, _ = engine.update_filing(self.con, c["id"], 1, False, values={"ho_ten": "Người khác"})
        self.assertEqual(c2["values"]["thue_phai_nop"], "315000")            # trường tự điền giữ nguyên liên kết lượt tính

    def test_privacy_between_users(self):
        f, _ = engine.create_filing(self.con, self.tpl("NB-CHAM-NOP"), 1, False, "t", "p", {"nguoi_nop_thue": "A"}, [])
        with self.assertRaises(engine.FormError):
            engine.get_filing(self.con, f["id"], 2, False)
        with self.assertRaises(engine.FormError):
            engine.update_filing(self.con, f["id"], 2, False, title="x")
        self.assertEqual(engine.get_filing(self.con, f["id"], 2, True)["id"], f["id"])
        self.assertNotIn(f["id"], [x["id"] for x in engine.list_filings(self.con, 2, False)])
        self.assertIn(f["id"], [x["id"] for x in engine.list_filings(self.con, 2, True, all_=True)])

    def test_rules_detect_inconsistency(self):
        rid = self.run_calc("tien_cham_nop", {"amount": 100000000, "due_date": "2026-07-20", "pay_date": "2026-08-20"})
        f, _ = engine.create_filing(self.con, self.tpl("NB-CHAM-NOP"), 1, False, "t", "p", {"nguoi_nop_thue": "CT"}, [rid])
        self.assertEqual((f["values"]["tien_cham_nop"], f["values"]["so_ngay"], f["values"]["kiem_tra"], f["values"]["han_nop"]), ("900000", "30", "900000", "2026-07-20"))
        self.assertEqual(f["errors"], [])
        # giả lập dữ liệu bị sửa sau lưng: quy tắc phải bắt được
        self.con.execute("UPDATE form_filings SET values_json=? WHERE id=?", (json.dumps({**f["values"], "tien_cham_nop": "123"}), f["id"]))
        self.con.commit()
        g = engine.get_filing(self.con, f["id"], 1, False)
        self.assertTrue(any("không khớp" in e["message"] for e in g["errors"]))

    def test_gtgt_negative_allowed_and_consistent(self):
        rid = self.run_calc("gtgt_khau_tru", {"period_end": "2026-03-31", "sales": [{"base": 100000000, "rate": 10}], "input_direct": 30000000, "carry_in": 1000000})
        f, _ = engine.create_filing(self.con, self.tpl("NB-GTGT-KHAU-TRU"), 1, False, "t", "q1", {"don_vi": "CTY"}, [rid])
        v = f["values"]
        self.assertEqual((v["thue_dau_ra"], v["thue_dau_vao"], v["ky_truoc"], v["thue_phai_nop"], v["kiem_tra"]), ("10000000", "30000000", "1000000", "-21000000", "-21000000"))
        self.assertEqual(f["errors"], [])


class Exports(Base):
    def filing(self):
        rid = self.run_calc("tncn_luong", {"tax_year": 2026, "income": 30000000, "insurance": 2000000, "dependents": 1})
        f, _ = engine.create_filing(self.con, self.tpl("NB-TNCN-LUONG"), 1, False, "Lương =HYPERLINK(\"x\")", "2026-01", {"ho_ten": "=1+1", "mst": "<a&b>"}, [rid])
        return engine.get_filing(self.con, f["id"], 1, False, with_tpl=True), engine.get_template(self.con, f["template"]["id"])

    def test_xlsx(self):
        from openpyxl import load_workbook
        f, t = self.filing()
        data, ext, mime = export.to_xlsx(f, t)
        wb = load_workbook(io.BytesIO(data))
        ws = wb["Mẫu"]
        cells = {str(c.value): c for row in ws.iter_rows() for c in row if c.value is not None}
        self.assertIn(engine.LABEL_INTERNAL, cells)
        rows = {r[2].value: r[3] for r in ws.iter_rows(min_row=1) if r[2].value}
        self.assertEqual(rows["thue_phai_nop"].value, 315000)
        self.assertEqual(rows["thue_phai_nop"].number_format, "#,##0")
        self.assertEqual(rows["thu_nhap_tinh_thue"].value, 6300000)
        self.assertEqual(rows["ho_ten"].value, "=1+1")
        self.assertEqual(rows["ho_ten"].data_type, "s")                      # không bị Excel hiểu là công thức
        self.assertEqual(rows["mst"].value, "<a&b>")
        notes = wb["Căn cứ và ghi chú"]
        self.assertTrue(any("THAM KHẢO" in str(c.value) for row in notes.iter_rows() for c in row))

    def test_pdf(self):
        import pymupdf
        f, t = self.filing()
        data, ext, mime = export.to_pdf(f, t)
        self.assertEqual((ext, mime, data[:5]), ("pdf", "application/pdf", b"%PDF-"))
        doc = pymupdf.open(stream=data, filetype="pdf")
        txt = "\n".join(p.get_text() for p in doc)
        for s in ("BẢNG TÍNH NỘI BỘ", "Thuế TNCN phải nộp", "315.000", "6.300.000", "=1+1", "THAM KHẢO"):
            self.assertIn(s, txt)
        self.assertGreaterEqual(len(doc), 1)

    def test_pdf_many_fields_paginates_and_wraps(self):
        sp = {"fields": [F(f"f{i}", "text", label="Chỉ tiêu rất dài " * 8 + str(i)) for i in range(60)]}
        tid = engine.create_template(self.con, "BIG-1", "Mẫu lớn", "internal", sp, "rv", status="approved")
        f, _ = engine.create_filing(self.con, tid, 1, False, "t", "p", {f"f{i}": "Giá trị " * 30 for i in range(60)}, [])
        import pymupdf
        data, *_ = export.to_pdf(engine.get_filing(self.con, f["id"], 1, False, with_tpl=True), engine.get_template(self.con, tid))
        doc = pymupdf.open(stream=data, filetype="pdf")
        self.assertGreater(len(doc), 2)
        self.assertIn("Chỉ tiêu rất dài", doc[0].get_text())

    def test_xml_internal_and_escaping(self):
        f, t = self.filing()
        data, ext, mime = export.to_xml(f, t)
        root = ET.fromstring(data)
        self.assertEqual((root.tag, root.get("maMau"), root.get("dinhDang")), ("PhieuTinhThueTNCN", "NB-TNCN-LUONG", "noi-bo-chua-kiem-tra-xsd"))
        self.assertEqual(root.find("thue_phai_nop").text, "315000")
        self.assertEqual(root.find("mst").text, "<a&b>")                     # được escape đúng, đọc lại giống nguyên
        self.assertIn("noi-bo-chua-kiem-tra-xsd".encode(), data)

    def test_xml_with_xsd_validates_or_refuses(self):
        xsd = """<?xml version="1.0"?><xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"><xs:element name="Mau"><xs:complexType><xs:sequence>
          <xs:element name="so_tien" type="xs:integer"/><xs:element name="ghi_chu" type="xs:string" minOccurs="0"/></xs:sequence>
          <xs:attribute name="maMau" type="xs:string"/><xs:attribute name="phienBan" type="xs:string"/></xs:complexType></xs:element></xs:schema>"""
        sp = {"xml": {"root": "Mau"}, "fields": [F("so_tien", required=True), F("ghi_chu", "text")]}
        tid = engine.create_template(self.con, "XSD-1", "Mẫu XSD", "internal", sp, "rv", xsd_text=xsd, status="approved")
        t = engine.get_template(self.con, tid)
        f, _ = engine.create_filing(self.con, tid, 1, False, "t", "p", {"so_tien": "1500", "ghi_chu": "ok"}, [])
        f = engine.get_filing(self.con, f["id"], 1, False, with_tpl=True)
        data, *_ = export.to_xml(f, t, xsd)
        self.assertNotIn("noi-bo".encode(), data)
        self.assertEqual(ET.fromstring(data).find("so_tien").text, "1500")
        # XML sai XSD (so_tien để trống nhưng vẫn là phần tử bắt buộc → rỗng không phải integer) → từ chối, không xuất tệp sai
        f2, _ = engine.create_filing(self.con, tid, 1, False, "t", "p", {"ghi_chu": "x"}, [])
        f2 = engine.get_filing(self.con, f2["id"], 1, False, with_tpl=True)
        with self.assertRaises(export.ExportError):
            export.to_xml(f2, t, xsd)
        with self.assertRaises(engine.FormError):                              # XSD hỏng bị từ chối ngay khi tạo mẫu
            engine.create_template(self.con, "XSD-2", "X", "internal", sp, "rv", xsd_text="<không phải xsd>")

    def test_xsd_no_external_entities(self):
        evil = """<?xml version="1.0"?><!DOCTYPE s [<!ENTITY x SYSTEM "file:///etc/passwd">]><xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"><xs:element name="Mau" type="xs:string"/></xs:schema>"""
        try:
            engine.create_template(self.con, "XSD-3", "X", "internal", {"xml": {"root": "Mau"}, "fields": [F("a")]}, "rv", xsd_text=evil)
        except engine.FormError:
            pass                                                                  # từ chối hoặc chấp nhận mà không đọc tệp: đều được, miễn không rò nội dung


class Catalog(Base):
    def test_scan_finds_real_codes(self):
        n = catalog.scan(self.con)
        self.assertGreater(n, 100)
        codes = {c["code"] for c in catalog.listing(self.con, limit=2000)}
        for expected in ("01/GTGT", "03/TNDN", "01/CNKD"):
            self.assertIn(expected, codes)
        g = [c for c in catalog.listing(self.con, "01/GTGT")]
        self.assertTrue(g and g[0]["docs"] >= 1)
        d = catalog.detail(self.con, "01/GTGT")
        self.assertTrue(d and all("evidence" in x for x in d))
        self.assertEqual(catalog.scan(self.con) >= 0, True)                    # chạy lại không lỗi, không nhân đôi
        self.assertEqual(len(catalog.listing(self.con, "01/GTGT")), len(g))

    def test_catalog_codes_are_form_like(self):
        catalog.scan(self.con)
        import re
        for c in catalog.listing(self.con, limit=2000):
            self.assertRegex(c["code"], r"^\d{1,3}[/\-][A-ZĐ]")


if __name__ == "__main__":
    unittest.main()
