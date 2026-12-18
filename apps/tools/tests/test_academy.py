# -*- coding: utf-8 -*-
"""Kiểm thử TaxAI Academy: ngân hàng câu hỏi có nguồn gốc, độ tin cậy, duyệt hai người, sinh bài tập, chấm điểm, bài kiểm tra, API."""
import datetime
import gzip
import json
import os
import random
import shutil
import sqlite3
import sys
import tempfile
import time
import unittest
from decimal import Decimal
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
os.environ.setdefault("TOOLS_DATA", tempfile.mkdtemp(prefix="taxai_"))
os.environ.setdefault("JWT_SECRET", "x" * 40)
sys.path[:0] = [ROOT]

from werkzeug.test import Client  # noqa: E402

from tools_service import sso, taxai_host  # noqa: E402
from tools_service.academy import bank, gen, serve  # noqa: E402
from tools_service.calc_engine import registry  # noqa: E402
from tools_service.legal_core import effect, migrations  # noqa: E402

REAL_GZ = os.path.join(ROOT, "vendor", "taxai", "data", "taxai.db.gz")
LEGACY = os.path.join(ROOT, "vendor", "taxai", "data", "questions.json")
AS_OF = "2026-12-15"
P = "/taxai/api/academy"


class Base(unittest.TestCase):
    """Mỗi lớp có một bản sao CSDL thật (văn bản pháp luật có sẵn) để thử trạng thái xác minh mà không ảnh hưởng nơi khác."""

    @classmethod
    def setUpClass(cls):
        cls.d = tempfile.mkdtemp(prefix="ac_")
        cls.tpl = os.path.join(cls.d, "template.db")
        with gzip.open(REAL_GZ, "rb") as s, open(cls.tpl, "wb") as o:
            shutil.copyfileobj(s, o)
        migrations.migrate(cls.tpl, os.path.join(cls.d, "bk"))
        c = sqlite3.connect(cls.tpl)
        c.row_factory = sqlite3.Row
        registry.sync(c)
        c.commit()
        cls.doc = cls._find_doc(c)
        c.close()
        cls.n = 0

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.d, ignore_errors=True)

    @classmethod
    def _find_doc(cls, con):
        """Một văn bản còn hiệu lực tại AS_OF có điều khoản đủ dài để trích dẫn."""
        for d in con.execute("SELECT id, so_hieu FROM documents WHERE effective_date IS NOT NULL AND expiry_date IS NULL ORDER BY seq"):
            try:
                if effect.resolve(con, d["id"], AS_OF)["state"] != "CON_HIEU_LUC":
                    continue
            except Exception:                                   # noqa: BLE001
                continue
            a = con.execute("SELECT art_no, body FROM articles WHERE doc_id=? AND art_no NOT LIKE 'PL%' AND length(body)>150 LIMIT 1", (d["id"],)).fetchone()
            if a:
                return {"id": d["id"], "so_hieu": d["so_hieu"], "art_no": a["art_no"], "body": a["body"]}
        raise unittest.SkipTest("Không có văn bản phù hợp trong CSDL mẫu")

    def setUp(self):
        """Mỗi bài kiểm tra dùng một bản sao CSDL mới để các thay đổi (xóa/sửa điều khoản, xác minh văn bản) không lan sang bài khác."""
        type(self).n += 1
        self.p = os.path.join(self.d, f"t{self.n}.db")
        shutil.copyfile(self.tpl, self.p)
        self.con = sqlite3.connect(self.p)
        self.con.row_factory = sqlite3.Row
        self.addCleanup(self.con.close)
        self.addCleanup(os.remove, self.p)

    # ---- tiện ích ----
    def basis(self, evidence=True):
        b = {"so_hieu": self.doc["so_hieu"], "art_no": self.doc["art_no"]}
        if evidence:
            b["evidence"] = " ".join(self.doc["body"].split()[:6])
        return [b]

    def mcq(self, **kw):
        q = {"kind": "mcq", "topic": "Thuế GTGT", "level": "Dễ", "stem": "Câu hỏi thử?", "options": ["A", "B", "C"], "answer": {"correct": 1}, "explanation": "Vì B.", "basis": self.basis()}
        q.update(kw)
        return q

    def approved(self, **kw):
        qid = bank.create(self.con, self.mcq(**kw), "tacgia@x.vn")
        bank.submit(self.con, qid, "tacgia@x.vn")
        bank.approve(self.con, qid, "duyet@x.vn")
        return qid

    def verify_doc(self):
        self.con.execute("UPDATE documents SET verification_state='VERIFIED' WHERE id=?", (self.doc["id"],))
        self.con.commit()

    def errs(self, **kw):
        return bank.validate(self.con, self.mcq(**kw))


# =====================================================================
class Validation(Base):
    def test_valid_mcq(self):
        self.assertEqual(self.errs(), [])

    def test_basis_is_mandatory_and_must_exist(self):
        self.assertTrue(any("căn cứ" in e for e in self.errs(basis=[])))
        self.assertTrue(any("Không tìm thấy" in e for e in self.errs(basis=[{"so_hieu": "999/9999/XX", "art_no": "1"}])))
        self.assertTrue(any("số hiệu" in e for e in self.errs(basis=[{"so_hieu": "", "art_no": ""}])))

    def test_evidence_must_be_verbatim(self):
        self.assertEqual(self.errs(), [])
        b = self.basis()
        b[0]["evidence"] = "đoạn này không hề có trong điều khoản nào cả xyz123"
        self.assertTrue(any("nguyên văn" in e for e in self.errs(basis=b)))

    def test_explanation_and_stem_required(self):
        self.assertTrue(any("giải thích" in e for e in self.errs(explanation="  ")))
        self.assertTrue(any("nội dung" in e for e in self.errs(stem="")))
        self.assertTrue(self.errs(level="Siêu khó"))

    def test_mcq_options(self):
        self.assertTrue(self.errs(options=["A"]))
        self.assertTrue(self.errs(options=["A", "a "]))             # trùng sau chuẩn hóa
        self.assertTrue(self.errs(options=["A", ""]))
        self.assertTrue(self.errs(answer={"correct": 5}))
        self.assertTrue(self.errs(answer={"correct": "1"}))

    def test_multi(self):
        ok = dict(kind="multi", answer={"correct": [0, 2]})
        self.assertEqual(self.errs(**ok), [])
        self.assertTrue(self.errs(kind="multi", answer={"correct": []}))
        self.assertTrue(self.errs(kind="multi", answer={"correct": [0, 0]}))
        self.assertTrue(self.errs(kind="multi", answer={"correct": [0, 1, 2]}))     # tất cả đều đúng → vô nghĩa
        self.assertTrue(self.errs(kind="multi", answer={"correct": [9]}))

    def test_cloze(self):
        self.assertEqual(self.errs(kind="cloze", stem="Hạn nộp là _____ ngày.", options=[], answer={"answers": ["30"]}), [])
        self.assertTrue(self.errs(kind="cloze", stem="không có chỗ trống", options=[], answer={"answers": ["30"]}))
        self.assertTrue(self.errs(kind="cloze", stem="x _____", options=[], answer={"answers": []}))

    def test_journal_must_balance(self):
        L = lambda s, a, n: {"side": s, "account": a, "amount": n}                   # noqa: E731
        good = {"lines": [L("Nợ", "111", "1000"), L("Có", "511", "900"), L("Có", "3331", "100")]}
        self.assertEqual(self.errs(kind="journal", options=[], answer=good), [])
        bad = {"lines": [L("Nợ", "111", "1000"), L("Có", "511", "900")]}
        self.assertTrue(any("không cân" in e for e in self.errs(kind="journal", options=[], answer=bad)))
        self.assertTrue(self.errs(kind="journal", options=[], answer={"lines": [L("Nợ", "111", "5")]}))
        self.assertTrue(self.errs(kind="journal", options=[], answer={"lines": [L("Nợ", "111", "5"), L("Nợ", "112", "5")]}))     # thiếu bên Có
        self.assertTrue(self.errs(kind="journal", options=[], answer={"lines": [L("Nợ", "111", "-5"), L("Có", "511", "-5")]}))
        self.assertTrue(self.errs(kind="journal", options=[], answer={"lines": [L("Nợ", "", "5"), L("Có", "511", "5")]}))

    def test_essay_needs_model_and_rubric(self):
        self.assertEqual(self.errs(kind="essay", options=[], answer={"model": "Bài mẫu"}, rubric=["Nêu căn cứ"]), [])
        self.assertTrue(self.errs(kind="essay", options=[], answer={"model": ""}, rubric=["x"]))
        self.assertTrue(self.errs(kind="essay", options=[], answer={"model": "m"}, rubric=[]))

    def test_calc_needs_formula_and_number(self):
        self.assertTrue(self.errs(kind="calc", options=[], answer={"value": "abc"}, formula_id="gtgt_khau_tru"))
        self.assertTrue(self.errs(kind="calc", options=[], answer={"value": "100"}))
        self.assertEqual(self.errs(kind="calc", options=[], answer={"value": "100"}, formula_id="gtgt_khau_tru"), [])

    def test_unknown_kind(self):
        self.assertTrue(self.errs(kind="trac_nghiem"))


# =====================================================================
class Trust(Base):
    def test_unverified_document_is_reference(self):
        q = bank.row(self.con, self.approved())
        tr = bank.trust(self.con, q, AS_OF)
        self.assertEqual(tr["level"], "reference")
        self.assertTrue(any("chưa được xác minh" in r for r in tr["reasons"]))

    def test_verified_document_is_verified(self):
        qid = self.approved()
        self.verify_doc()
        self.assertEqual(bank.trust(self.con, bank.row(self.con, qid), AS_OF)["level"], "verified")

    def test_not_in_force_is_blocked(self):
        qid = self.approved()
        self.verify_doc()
        tr = bank.trust(self.con, bank.row(self.con, qid), "1990-01-01")           # trước ngày có hiệu lực
        self.assertEqual(tr["level"], "blocked")
        self.assertTrue(any("hiệu lực" in r for r in tr["reasons"]))

    def test_changed_article_blocks_approved_question(self):
        qid = self.approved()
        self.verify_doc()
        self.assertEqual(bank.trust(self.con, bank.row(self.con, qid), AS_OF)["level"], "verified")
        self.con.execute("UPDATE articles SET body=body||' (đã sửa đổi nội dung)' WHERE doc_id=? AND art_no=?", (self.doc["id"], self.doc["art_no"]))
        self.con.commit()
        tr = bank.trust(self.con, bank.row(self.con, qid), AS_OF)
        self.assertEqual(tr["level"], "blocked")
        self.assertTrue(any("thay đổi" in r for r in tr["reasons"]))

    def test_missing_article_blocks(self):
        qid = self.approved()
        self.con.execute("DELETE FROM articles WHERE doc_id=? AND art_no=?", (self.doc["id"], self.doc["art_no"]))
        self.con.commit()
        self.assertEqual(bank.trust(self.con, bank.row(self.con, qid), AS_OF)["level"], "blocked")

    def test_no_basis_blocked(self):
        self.assertEqual(bank.trust(self.con, {"basis": []}, AS_OF)["level"], "blocked")

    def test_formula_unapproved_is_reference_drift_is_blocked(self):
        ids = gen.gen_calc(self.con, "gtgt_khau_tru", n=1, rng=random.Random(1), today=datetime.date(2026, 12, 15))
        self.assertEqual(len(ids), 1)
        q = bank.row(self.con, ids[0])
        self.assertEqual(q["formula_id"], "gtgt_khau_tru")
        for so in {b["so_hieu"] for b in q["basis"]}:
            self.con.execute("UPDATE documents SET verification_state='VERIFIED' WHERE so_hieu=?", (so,))
        self.con.commit()
        self.assertEqual(bank.trust(self.con, q, AS_OF)["level"], "reference")      # văn bản đã xác minh nhưng công thức chưa duyệt
        self.assertTrue(any("công thức" in r for r in bank.trust(self.con, q, AS_OF)["reasons"]))
        self.con.execute("UPDATE calc_formula_versions SET drift=1 WHERE formula_id=?", (q["formula_id"],))
        self.con.commit()
        self.assertEqual(bank.trust(self.con, q, AS_OF)["level"], "blocked")


# =====================================================================
class Workflow(Base):
    def test_author_cannot_self_approve(self):
        qid = bank.create(self.con, self.mcq(), "a@x.vn")
        bank.submit(self.con, qid, "a@x.vn")
        with self.assertRaises(bank.AcademyError) as cm:
            bank.approve(self.con, qid, "a@x.vn")
        self.assertIn("hai người", str(cm.exception))
        self.assertEqual(bank.row(self.con, qid)["status"], "review")

    def test_second_person_can_approve_and_is_recorded(self):
        qid = self.approved()
        r = bank.row(self.con, qid)
        self.assertEqual((r["status"], r["reviewer"]), ("approved", "duyet@x.vn"))
        self.assertTrue(r["basis_sha"])
        ev = [x[0] for x in self.con.execute("SELECT event FROM ac_reviews WHERE question_id=? ORDER BY id", (qid,))]
        self.assertEqual(ev, ["created", "submitted", "approved"])

    def test_env_override_allows_self_approve(self):
        qid = bank.create(self.con, self.mcq(), "a@x.vn")
        with mock.patch.dict(os.environ, {"ACADEMY_ALLOW_SELF_APPROVE": "1"}):
            bank.approve(self.con, qid, "a@x.vn")
        self.assertEqual(bank.row(self.con, qid)["status"], "approved")

    def test_reject_and_retire_need_notes(self):
        qid = bank.create(self.con, self.mcq(), "a@x.vn")
        with self.assertRaises(bank.AcademyError):
            bank.reject(self.con, qid, "b@x.vn", "  ")
        bank.reject(self.con, qid, "b@x.vn", "Đáp án chưa chính xác")
        self.assertEqual(bank.row(self.con, qid)["status"], "rejected")
        q2 = self.approved()
        with self.assertRaises(bank.AcademyError):
            bank.retire(self.con, q2, "b@x.vn", "")
        bank.retire(self.con, q2, "b@x.vn", "Văn bản đã thay đổi")
        self.assertEqual(bank.row(self.con, q2)["status"], "retired")

    def test_cannot_edit_approved_but_can_edit_rejected(self):
        qid = self.approved()
        with self.assertRaises(bank.AcademyError):
            bank.update(self.con, qid, self.mcq(stem="Sửa?"), "tacgia@x.vn")
        q2 = bank.create(self.con, self.mcq(), "a@x.vn")
        bank.reject(self.con, q2, "b@x.vn", "sai")
        with self.assertRaises(bank.AcademyError):
            bank.update(self.con, q2, self.mcq(stem="Sửa?"), "ke-la@x.vn")          # không phải tác giả
        bank.update(self.con, q2, self.mcq(stem="Câu đã sửa?"), "a@x.vn")
        self.assertEqual(bank.row(self.con, q2)["status"], "draft")

    def test_invalid_question_cannot_be_created_or_submitted(self):
        with self.assertRaises(bank.AcademyError):
            bank.create(self.con, self.mcq(basis=[]), "a@x.vn")
        with self.assertRaises(bank.AcademyError):
            bank.create(self.con, self.mcq(explanation=""), "a@x.vn")

    def test_cannot_approve_twice_or_approve_invalid_after_data_change(self):
        qid = self.approved()
        with self.assertRaises(bank.AcademyError):
            bank.approve(self.con, qid, "c@x.vn")
        q2 = bank.create(self.con, self.mcq(), "a@x.vn")
        self.con.execute("DELETE FROM articles WHERE doc_id=? AND art_no=?", (self.doc["id"], self.doc["art_no"]))
        self.con.commit()
        with self.assertRaises(bank.AcademyError):
            bank.approve(self.con, q2, "b@x.vn")


# =====================================================================
class Legacy(Base):
    def test_import_is_idempotent_and_drafts(self):
        if not os.path.exists(LEGACY):
            self.skipTest("không có questions.json")
        total = len(json.load(open(LEGACY, encoding="utf-8")))
        r1 = bank.import_legacy(self.con, LEGACY)
        r2 = bank.import_legacy(self.con, LEGACY)
        self.assertEqual((r1["imported"], r2["imported"], r2["skipped"]), (total, 0, total))
        self.assertEqual(self.con.execute("SELECT count(*) FROM ac_questions WHERE status='draft' AND source='legacy'").fetchone()[0], total)

    def test_legacy_hidden_from_learners_until_approved(self):
        if not os.path.exists(LEGACY):
            self.skipTest("không có questions.json")
        bank.import_legacy(self.con, LEGACY)
        qs, note = serve.pick(self.con, 1, n=10, include_reference=True, as_of=AS_OF, kinds=("mcq",))
        self.assertEqual(qs, [])
        self.assertIn("Chưa có câu hỏi", note)


# =====================================================================
class Generation(Base):
    def test_cloze_refuses_without_verified_documents(self):
        made, note = gen.gen_cloze(self.con, 5)
        self.assertEqual(made, 0)
        self.assertIn("KHÔNG sinh", note)
        self.assertEqual(self.con.execute("SELECT count(*) FROM ac_questions").fetchone()[0], 0)

    def test_cloze_from_verified_document_is_verbatim(self):
        n = 0
        docs = [d["id"] for d in self.con.execute("SELECT id FROM documents ORDER BY seq LIMIT 25")]
        for i in docs:                                                                  # chỉ một phần văn bản được xác minh
            self.con.execute("UPDATE documents SET verification_state='VERIFIED' WHERE id=?", (i,))
        self.con.commit()
        ok_so = {r[0] for r in self.con.execute("SELECT so_hieu FROM documents WHERE verification_state='VERIFIED'")}
        made, _ = gen.gen_cloze(self.con, 15, rng=random.Random(3))
        self.assertGreater(made, 0)
        for r in self.con.execute("SELECT * FROM ac_questions WHERE kind='cloze'"):
            q = bank.decode(r)
            n += 1
            self.assertIn(q["basis"][0]["so_hieu"], ok_so, "chỉ được sinh từ văn bản ĐÃ XÁC MINH")
            self.assertEqual(q["status"], "approved")
            self.assertEqual(bank.validate(self.con, q), [])
            ans = q["answer"]["answers"][0]
            filled = q["stem"].split(": ", 1)[1].replace("_____", ans)
            body = bank.article_body(self.con, q["basis"][0]["so_hieu"], q["basis"][0]["art_no"])
            self.assertIn(bank.norm(filled), bank.norm(body), "câu điền khuyết phải khớp NGUYÊN VĂN điều khoản")
            self.assertEqual(q["stem"].count("_____"), 1)
        self.assertGreater(n, 0)
        again, _ = gen.gen_cloze(self.con, 8, rng=random.Random(3))                   # sinh lại cùng hạt giống: không trùng
        total = self.con.execute("SELECT count(*) FROM ac_questions").fetchone()[0]
        self.assertEqual(self.con.execute("SELECT count(DISTINCT gen_key) FROM ac_questions").fetchone()[0], total)

    def test_calc_answers_match_independent_recomputation(self):
        for fid in gen.FORMULAS:
            ids = gen.gen_calc(self.con, fid, n=6, rng=random.Random(11), today=datetime.date(2026, 12, 15))
            self.assertGreater(len(ids), 0, fid)
            for qid in ids:
                q = bank.row(self.con, qid)
                inp, got = q["meta"]["inputs"], Decimal(q["answer"]["value"])
                self.assertEqual(bank.validate(self.con, q), [])
                if fid == "gtgt_khau_tru":
                    s = inp["sales"][0]
                    want = Decimal(s["base"]) * Decimal(s["rate"]) / 100 - Decimal(inp["input_direct"])
                elif fid == "tien_cham_nop":
                    days = (datetime.date.fromisoformat(inp["pay_date"]) - datetime.date.fromisoformat(inp["due_date"])).days - 1
                    want = Decimal(inp["amount"]) * Decimal("0.0003") * days
                else:                                                                   # tncn_luong: tính lại bằng biểu thuế lũy tiến độc lập
                    want = self.tncn(inp)
                self.assertLessEqual(abs(got - want.quantize(Decimal(1), rounding="ROUND_HALF_UP")), 1, f"{fid} {inp}")
                self.assertGreater(got, 0)
                self.assertEqual(q["status"], "approved")

    @staticmethod
    def tncn(inp):
        y, income = inp["tax_year"], Decimal(inp["income"])
        yr = inp["mode"] == "year"
        ded = {"2024": (11_000_000, 4_400_000), "2025": (11_000_000, 4_400_000), "2026": (15_500_000, 6_200_000)}[y]
        k = 12 if yr else 1
        taxable = income - Decimal(inp["insurance"]) - (ded[0] + ded[1] * int(inp["dependents"])) * k
        if taxable <= 0:
            return Decimal(0)
        m = taxable / k                                                                  # biểu lũy tiến theo tháng
        if y == "2026":
            br = [(10e6, .05), (30e6, .10), (60e6, .20), (100e6, .30), (1e18, .35)]
        else:
            br = [(5e6, .05), (10e6, .10), (18e6, .15), (32e6, .20), (52e6, .25), (80e6, .30), (1e18, .35)]
        tax, lo = Decimal(0), Decimal(0)
        for hi, r in br:
            hi = Decimal(str(hi))
            if m > lo:
                tax += (min(m, hi) - lo) * Decimal(str(r))
            lo = hi
        return tax * k

    def test_calc_questions_are_deduplicated(self):
        a = gen.gen_calc(self.con, "gtgt_khau_tru", n=3, rng=random.Random(5), today=datetime.date(2026, 12, 15))
        b = gen.gen_calc(self.con, "gtgt_khau_tru", n=3, rng=random.Random(5), today=datetime.date(2026, 12, 15))
        self.assertEqual(a, b)

    def test_unsupported_formula_refused(self):
        with self.assertRaises(bank.AcademyError):
            gen.gen_calc(self.con, "khong_co", n=1)


# =====================================================================
class Grading(Base):
    def q(self, kind, answer, **kw):
        return {"kind": kind, "answer": answer, **kw}

    def test_mcq(self):
        q = self.q("mcq", {"correct": 2})
        self.assertEqual(bank.grade(q, 2)[0], 1.0)
        for bad in (1, "2", None, [2], 0):
            self.assertEqual(bank.grade(q, bad)[0], 0.0)

    def test_multi_partial_and_penalty(self):
        q = self.q("multi", {"correct": [0, 2]})
        self.assertEqual(bank.grade(q, [0, 2])[0], 1.0)
        self.assertEqual(bank.grade(q, [2, 0])[0], 1.0)
        self.assertEqual(bank.grade(q, [0])[0], 0.5)
        self.assertEqual(bank.grade(q, [0, 1])[0], 0.0)                                  # 1 đúng − 1 sai = 0
        self.assertEqual(bank.grade(q, [1, 3])[0], 0.0)                                  # không âm điểm
        self.assertEqual(bank.grade(q, None)[0], 0.0)
        self.assertEqual(bank.grade(q, ["0", "2"])[0], 0.0)

    def test_cloze_normalisation(self):
        q = self.q("cloze", {"answers": ["30 ngày"]})
        self.assertEqual(bank.grade(q, "  30   NGÀY ")[0], 1.0)
        self.assertEqual(bank.grade(q, "31 ngày")[0], 0.0)
        self.assertEqual(bank.grade(q, None)[0], 0.0)

    def test_calc_money_formats_and_tolerance(self):
        q = self.q("calc", {"value": "1234567", "tolerance": "1"})
        for ok in ("1234567", "1.234.567", "1.234.567 đồng", "1,234,567", " 1.234.567 VNĐ", 1234567, "1234568", "1.234.566,4"):
            self.assertEqual(bank.grade(q, ok)[0], 1.0, ok)
        for bad in ("1234569", "abc", "", None, "1.2.3", "12.345.67"):
            self.assertEqual(bank.grade(q, bad)[0], 0.0, repr(bad))

    def test_parse_money(self):
        pm = bank.parse_money
        self.assertEqual(pm("1.234.567,5"), Decimal("1234567.5"))
        self.assertEqual(pm("1,234,567.5"), Decimal("1234567.5"))
        self.assertEqual(pm("0,5"), Decimal("0.5"))
        self.assertIsNone(pm("12abc"))
        self.assertIsNone(pm([]))
        self.assertIsNone(pm(None))

    def test_journal_partial_and_format(self):
        lines = [{"side": "Nợ", "account": "111", "amount": "1000000"}, {"side": "Có", "account": "511", "amount": "900000"}, {"side": "Có", "account": "3331", "amount": "100000"}]
        q = self.q("journal", {"lines": lines})
        same = [{"side": "Có", "account": " 3331", "amount": "100.000"}, {"side": "Nợ", "account": "111", "amount": 1000000}, {"side": "Có", "account": "511", "amount": "900000.00"}]
        self.assertEqual(bank.grade(q, same)[0], 1.0)                                    # thứ tự dòng, dấu chấm nghìn, số thập phân đều chấp nhận
        self.assertAlmostEqual(bank.grade(q, same[:2])[0], 2 / 3)
        extra = same + [{"side": "Nợ", "account": "999", "amount": "5"}]
        self.assertAlmostEqual(bank.grade(q, extra)[0], 3 / 4)                           # thừa dòng bị trừ điểm
        self.assertEqual(bank.grade(q, [{"side": "Có", "account": "111", "amount": "1000000"}])[0], 0.0)    # sai bên Nợ/Có
        self.assertEqual(bank.grade(q, "rác")[0], 0.0)
        self.assertEqual(bank.grade(q, [1, None])[0], 0.0)

    def test_essay_is_not_auto_graded(self):
        sc, rv = bank.grade(self.q("essay", {"model": "M"}, rubric=["a"]), "bài làm")
        self.assertIsNone(sc)
        self.assertEqual(rv["model"], "M")


# =====================================================================
class Serving(Base):
    def setUp(self):
        super().setUp()
        p = mock.patch.object(gen, "gen_calc", return_value=[])           # không để pick() tự bổ sung bài tính thuế làm nhiễu phép đếm
        p.start()
        self.addCleanup(p.stop)

    def test_answers_never_in_public_payload(self):
        self.approved()
        self.approved(kind="multi", answer={"correct": [0, 1]}, stem="Chọn nhiều?")
        qs, _ = serve.pick(self.con, 1, n=10, include_reference=True, as_of=AS_OF)
        self.assertEqual(len(qs), 2)
        blob = json.dumps(qs, ensure_ascii=False)
        for forbidden in ('"answer"', '"correct"', "Vì B.", "explanation", "evidence", "basis"):
            self.assertNotIn(forbidden, blob)

    def test_default_hides_reference_and_include_shows(self):
        self.approved()
        qs, note = serve.pick(self.con, 1, n=5, as_of=AS_OF)
        self.assertEqual(qs, [])
        self.assertIn("chưa xác minh", note)
        self.assertEqual(len(serve.pick(self.con, 1, n=5, include_reference=True, as_of=AS_OF)[0]), 1)
        self.verify_doc()
        qs, _ = serve.pick(self.con, 1, n=5, as_of=AS_OF)
        self.assertEqual((len(qs), qs[0]["trust"]["level"]), (1, "verified"))

    def test_blocked_never_served_or_answerable(self):
        qid = self.approved()
        self.con.execute("DELETE FROM articles WHERE doc_id=? AND art_no=?", (self.doc["id"], self.doc["art_no"]))
        self.con.commit()
        self.assertEqual(serve.pick(self.con, 1, n=5, include_reference=True, as_of=AS_OF)[0], [])
        with self.assertRaises(bank.AcademyError):
            serve.answer(self.con, 1, qid, 1, as_of=AS_OF)

    def test_draft_retired_rejected_not_served(self):
        bank.create(self.con, self.mcq(), "a@x.vn")
        q2 = self.approved()
        bank.retire(self.con, q2, "b@x.vn", "gỡ")
        self.assertEqual(serve.pick(self.con, 1, n=5, include_reference=True, as_of=AS_OF)[0], [])
        with self.assertRaises(bank.AcademyError):
            serve.answer(self.con, 1, q2, 1)

    def test_answer_grades_on_server_and_records(self):
        qid = self.approved()
        r = serve.answer(self.con, 7, qid, 1, as_of=AS_OF)
        self.assertTrue(r["correct"])
        self.assertEqual(r["reveal"], {"correct": 1})
        self.assertTrue(r["basis"][0]["excerpt"])
        r = serve.answer(self.con, 7, qid, 0, as_of=AS_OF)
        self.assertFalse(r["correct"])
        self.assertEqual(self.con.execute("SELECT count(*) FROM ac_attempts WHERE user_id=7").fetchone()[0], 2)

    def test_essay_needs_self_score_second_step(self):
        qid = self.approved(kind="essay", options=[], answer={"model": "Mẫu"}, rubric=["ý 1"], stem="Trình bày?")
        r = serve.answer(self.con, 3, qid, "bài làm", as_of=AS_OF)
        self.assertTrue(r["needs_self_grade"])
        self.assertEqual(self.con.execute("SELECT count(*) FROM ac_attempts").fetchone()[0], 0)
        r = serve.answer(self.con, 3, qid, "bài làm", self_score=0.7, as_of=AS_OF)
        self.assertEqual((r["graded_by"], r["score"]), ("self", 0.7))
        r = serve.answer(self.con, 3, qid, "x", self_score=9, as_of=AS_OF)
        self.assertEqual(r["score"], 1.0)                                                # kẹp về [0,1]
        with self.assertRaises(bank.AcademyError):
            serve.answer(self.con, 3, qid, "x", self_score="abc", as_of=AS_OF)

    def test_essay_excluded_from_exam_and_from_accuracy(self):
        self.approved(kind="essay", options=[], answer={"model": "M"}, rubric=["r"], stem="Tự luận?")
        with self.assertRaises(bank.AcademyError):
            serve.start_exam(self.con, 1, include_reference=True, as_of=AS_OF)
        qid = self.approved()
        serve.answer(self.con, 1, qid, 0, as_of=AS_OF)
        st = serve.user_stats(self.con, 1)
        self.assertEqual((st["attempts"], st["accuracy"]), (1, 0.0))

    def test_exam_flow(self):
        ids = [self.approved(stem=f"Câu {i}?") for i in range(3)]
        ex = serve.start_exam(self.con, 1, n=3, include_reference=True, as_of=AS_OF, rng=random.Random(1))
        self.assertEqual(ex["total"], 3)
        qid = ex["questions"][0]["id"]
        r = serve.answer(self.con, 1, qid, 1, exam_id=ex["exam_id"], as_of=AS_OF)
        self.assertNotIn("reveal", r)                                                    # chưa lộ đáp án trong lúc làm bài
        self.assertNotIn("explanation", r)
        with self.assertRaises(bank.AcademyError):
            serve.answer(self.con, 1, qid, 0, exam_id=ex["exam_id"], as_of=AS_OF)        # không sửa lại được
        with self.assertRaises(bank.AcademyError):
            serve.answer(self.con, 2, ex["questions"][1]["id"], 1, exam_id=ex["exam_id"], as_of=AS_OF)    # người khác không dùng được bài này
        outside = self.approved(stem="Ngoài đề?")
        with self.assertRaises(bank.AcademyError):
            serve.answer(self.con, 1, outside, 1, exam_id=ex["exam_id"], as_of=AS_OF)
        fin = serve.finish_exam(self.con, 1, ex["exam_id"])
        self.assertEqual((fin["score"], fin["total"], fin["percent"]), (1.0, 3, 33.3))
        self.assertEqual(sum(1 for x in fin["review"] if x["answered"]), 1)
        self.assertTrue(all(x["explanation"] and x["basis"] for x in fin["review"]))
        again = serve.finish_exam(self.con, 1, ex["exam_id"])
        self.assertTrue(again["already_finished"])
        self.assertEqual(again["score"], 1.0)
        with self.assertRaises(bank.AcademyError):
            serve.answer(self.con, 1, ex["questions"][1]["id"], 1, exam_id=ex["exam_id"], as_of=AS_OF)    # đã nộp
        with self.assertRaises(bank.AcademyError):
            serve.finish_exam(self.con, 2, ex["exam_id"])
        self.assertEqual(len(ids), 3)

    def test_weak_topics_threshold(self):
        a = self.approved(topic="Thuế GTGT", stem="a?")
        b = self.approved(topic="Thuế TNCN", stem="b?")
        for _ in range(2):
            serve.answer(self.con, 1, a, 0, as_of=AS_OF)
        self.assertEqual(serve.weak_topics(self.con, 1), [])                             # mới 2 lượt: chưa đủ để kết luận
        serve.answer(self.con, 1, a, 0, as_of=AS_OF)
        self.assertEqual([t["topic"] for t in serve.weak_topics(self.con, 1)], ["Thuế GTGT"])
        for _ in range(3):
            serve.answer(self.con, 1, b, 1, as_of=AS_OF)
        self.assertEqual([t["topic"] for t in serve.weak_topics(self.con, 1)], ["Thuế GTGT"])
        qs, _ = serve.pick(self.con, 1, n=5, weak=True, include_reference=True, as_of=AS_OF)
        self.assertEqual({q["topic"] for q in qs}, {"Thuế GTGT"})
        qs, note = serve.pick(self.con, 99, n=5, weak=True, include_reference=True, as_of=AS_OF)
        self.assertEqual(qs, [])
        self.assertIn("chủ đề yếu", note)

    def test_stats_separate_self_graded(self):
        q1 = self.approved()
        q2 = self.approved(kind="essay", options=[], answer={"model": "M"}, rubric=["r"], stem="TL?")
        serve.answer(self.con, 1, q1, 1, as_of=AS_OF)
        serve.answer(self.con, 1, q2, "x", self_score=0.5, as_of=AS_OF)
        st = serve.user_stats(self.con, 1)
        self.assertEqual((st["attempts"], st["accuracy"]), (1, 1.0))
        self.assertEqual(st["self_graded"]["attempts"], 1)
        self.assertEqual(st["streak_days"], 1)
        self.assertEqual(serve.user_stats(self.con, 55)["attempts"], 0)

    def test_pick_prefers_unanswered(self):
        a, b = self.approved(stem="a?"), self.approved(stem="b?")
        serve.answer(self.con, 1, a, 1, as_of=AS_OF)
        qs, _ = serve.pick(self.con, 1, n=1, include_reference=True, as_of=AS_OF)
        self.assertEqual(qs[0]["id"], b)


# =====================================================================
def http(role="user", k="o:ac-user", em="acuser@x.vn"):
    c = Client(taxai_host.application)
    c.set_cookie("taxai_sso", sso.sign({"k": k, "em": em, "r": role, "e": time.time() + 600}), domain="localhost", path="/taxai")
    return c


class Api(unittest.TestCase):
    """Chạy trên ứng dụng thật (CSDL khởi động của ứng dụng)."""

    @classmethod
    def setUpClass(cls):
        cls.con = sqlite3.connect(taxai_host.DB)
        cls.con.row_factory = sqlite3.Row

    @classmethod
    def tearDownClass(cls):
        cls.con.close()

    def test_requires_login(self):
        c = Client(taxai_host.application)
        for path in ("/overview", "/curriculum", "/stats", "/course"):
            self.assertIn(c.get(P + path).status_code, (401, 403), path)
        for path in ("/practice", "/answer", "/exams"):
            self.assertIn(c.post(P + path, json={}).status_code, (401, 403), path)

    def test_admin_endpoints_forbidden_for_learner(self):
        u = http("user")
        self.assertEqual(u.get(P + "/admin/summary").status_code, 403)
        self.assertEqual(u.get(P + "/admin/questions").status_code, 403)
        self.assertEqual(u.post(P + "/admin/generate", json={"kind": "calc"}).status_code, 403)
        self.assertEqual(u.post(P + "/admin/bulk-approve", json={"ids": [1], "note": "x", "confirm_read": True}).status_code, 403)
        self.assertEqual(u.post(P + "/admin/questions/1/approve", json={}).status_code, 403)
        self.assertEqual(Client(taxai_host.application).get(P + "/admin/summary").status_code in (401, 403), True)

    def test_overview_and_curriculum(self):
        u = http("user")
        r = u.get(P + "/overview").get_json()
        self.assertIn("available", r)
        self.assertIn("note", r)
        self.assertIsNone(r["pending_review"])                                           # người học không thấy số câu chờ duyệt
        cur = u.get(P + "/curriculum").get_json()
        self.assertGreaterEqual(len(cur["courses"]), 1)
        field = next(c["field"] for c in cur["courses"] if c["field"])
        crs = u.get(P + "/course?field=" + field).get_json()
        self.assertTrue(crs["documents"])
        art = next(a for d in crs["documents"] for a in d["articles"])
        les = u.get(f"{P}/lesson/{art['id']}").get_json()
        self.assertTrue(les["article"]["body"])
        self.assertIn("label", les["effect"])
        self.assertEqual(u.get(P + "/lesson/99999999").status_code, 404)

    def test_calc_practice_flow_end_to_end(self):
        u = http("user", "o:ac-flow", "flow@x.vn")
        r = u.post(P + "/practice", json={"kind": "calc", "n": 3, "include_reference": True}).get_json()
        self.assertTrue(r["questions"], r)
        q = r["questions"][0]
        self.assertNotIn("answer", q)
        self.assertEqual(q["trust"]["level"], "reference")
        row = self.con.execute("SELECT answer_json FROM ac_questions WHERE id=?", (q["id"],)).fetchone()
        want = json.loads(row[0])["value"]
        ok = u.post(P + "/answer", json={"question_id": q["id"], "answer": f"{int(want):,}".replace(",", ".")}).get_json()
        self.assertTrue(ok["correct"])
        bad = u.post(P + "/answer", json={"question_id": q["id"], "answer": "1"}).get_json()
        self.assertFalse(bad["correct"])
        self.assertEqual(u.post(P + "/answer", json={"question_id": "abc", "answer": 1}).status_code, 400)
        self.assertEqual(u.post(P + "/answer", json={"question_id": 99999999, "answer": 1}).status_code, 400)
        hidden = u.post(P + "/practice", json={"kind": "calc", "n": 3}).get_json()      # mặc định: chỉ nội dung đã xác minh
        self.assertEqual(hidden["questions"], [])
        self.assertTrue(hidden["note"])
        self.assertEqual(u.post(P + "/practice", json={"n": "x"}).status_code, 400)
        st = u.get(P + "/stats").get_json()
        self.assertEqual(st["attempts"], 2)

    def test_exam_api_isolated_between_users(self):
        a, b = http("user", "o:ac-a", "ac-a@x.vn"), http("user", "o:ac-b", "ac-b@x.vn")
        ex = a.post(P + "/exams", json={"n": 3, "include_reference": True}).get_json()
        self.assertIn("exam_id", ex, ex)
        qid = ex["questions"][0]["id"]
        self.assertEqual(b.post(P + "/answer", json={"question_id": qid, "answer": "1", "exam_id": ex["exam_id"]}).status_code, 400)
        self.assertEqual(b.post(f"{P}/exams/{ex['exam_id']}/finish").status_code, 404)
        r = a.post(P + "/answer", json={"question_id": qid, "answer": "1", "exam_id": ex["exam_id"]}).get_json()
        self.assertNotIn("reveal", r)
        fin = a.post(f"{P}/exams/{ex['exam_id']}/finish").get_json()
        self.assertEqual(fin["total"], len(ex["questions"]))
        self.assertIn("reveal", fin["review"][0])

    def test_reviewer_workflow_over_http(self):
        author, rev = http("admin", "o:ac-author", "author@x.vn"), http("admin", "o:ac-rev", "rev@x.vn")
        d = self.con.execute("""SELECT d.so_hieu, a.art_no, a.body FROM articles a JOIN documents d ON d.id=a.doc_id WHERE length(a.body)>150 AND a.art_no NOT LIKE 'PL%' LIMIT 1""").fetchone()
        body = {"kind": "mcq", "topic": "Thuế GTGT", "level": "Dễ", "stem": "Câu thử qua HTTP?", "options": ["Đúng", "Sai"], "answer": {"correct": 0}, "explanation": "Giải thích.",
                "basis": [{"so_hieu": d["so_hieu"], "art_no": d["art_no"], "evidence": " ".join(d["body"].split()[:5])}]}
        bad = author.post(P + "/admin/questions", json={**body, "basis": []})
        self.assertEqual(bad.status_code, 400)
        qid = author.post(P + "/admin/questions", json=body).get_json()["id"]
        self.assertEqual(author.post(f"{P}/admin/questions/{qid}/submit").status_code, 200)
        r = author.post(f"{P}/admin/questions/{qid}/approve", json={})
        self.assertEqual(r.status_code, 400)
        self.assertIn("hai người", r.get_json()["error"])
        self.assertEqual(rev.post(f"{P}/admin/questions/{qid}/reject", json={}).status_code, 400)       # thiếu lý do
        self.assertEqual(rev.post(f"{P}/admin/questions/{qid}/approve", json={"note": "Đã đối chiếu"}).status_code, 200)
        full = rev.get(f"{P}/admin/questions/{qid}").get_json()
        self.assertEqual((full["status"], full["reviewer"]), ("approved", "rev@x.vn"))
        self.assertEqual([h["event"] for h in full["history"]], ["created", "submitted", "approved"])
        self.assertTrue(full["basis_view"][0]["excerpt"])
        self.assertEqual(rev.get(P + "/admin/questions?status=approved&q=HTTP").get_json()["total"], 1)
        self.assertEqual(rev.post(f"{P}/admin/questions/{qid}/retire", json={"note": "xong"}).status_code, 200)
        self.assertEqual(rev.get(P + "/admin/questions/99999999").status_code, 404)

    def test_bulk_approve_guards(self):
        rev = http("admin", "o:ac-bulk", "bulk@x.vn")
        self.assertEqual(rev.post(P + "/admin/bulk-approve", json={"ids": [], "note": "x", "confirm_read": True}).status_code, 400)
        self.assertEqual(rev.post(P + "/admin/bulk-approve", json={"ids": list(range(1, 52)), "note": "x", "confirm_read": True}).status_code, 400)
        self.assertEqual(rev.post(P + "/admin/bulk-approve", json={"ids": [1], "note": "", "confirm_read": True}).status_code, 400)
        self.assertEqual(rev.post(P + "/admin/bulk-approve", json={"ids": [1], "note": "ok"}).status_code, 400)
        self.assertEqual(rev.post(P + "/admin/bulk-approve", json={"ids": ["1"], "note": "ok", "confirm_read": True}).status_code, 400)

    def test_generate_endpoints(self):
        rev = http("admin", "o:ac-gen", "gen@x.vn")
        self.assertEqual(rev.post(P + "/admin/generate", json={"kind": "mcq"}).status_code, 400)
        self.assertEqual(rev.post(P + "/admin/generate", json={"kind": "calc", "formula_id": "khong_co"}).status_code, 400)
        r = rev.post(P + "/admin/generate", json={"kind": "calc", "n": 2}).get_json()
        self.assertGreaterEqual(r["created"], 1)
        n = self.con.execute("SELECT count(*) FROM documents WHERE verification_state='VERIFIED'").fetchone()[0]
        c = rev.post(P + "/admin/generate", json={"kind": "cloze", "n": 2}).get_json()
        if n == 0:
            self.assertEqual(c["created"], 0)
            self.assertIn("KHÔNG sinh", c["note"])

    def test_legacy_bank_imported_as_drafts(self):
        if not os.path.exists(LEGACY):
            self.skipTest("không có questions.json")
        rev = http("admin", "o:ac-leg", "leg@x.vn")
        s = rev.get(P + "/admin/summary").get_json()
        self.assertGreaterEqual(s["by_source"].get("legacy", 0), 1)
        self.assertTrue(s["four_eyes"])
        r = rev.get(P + "/admin/questions?source=legacy&status=draft&limit=5").get_json()
        self.assertTrue(r["items"])
        self.assertEqual(rev.get(P + "/admin/questions?limit=abc").status_code, 200)


if __name__ == "__main__":
    unittest.main()
