# -*- coding: utf-8 -*-
"""Kiểm thử đối chiếu nguyên văn với bản chính thức và gợi ý ngày hiệu lực (Đợt 1b)."""
import gzip
import os
import re
import shutil
import sqlite3
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path[:0] = [ROOT, HERE]

from test_legal_core import REAL_GZ, add_article, mkdb  # noqa: E402

from tools_service.legal_core import migrations, reconcile  # noqa: E402

URL = "https://vbpl.vn/van-ban/abc"
A1 = "1. Luật này quy định về đối tượng chịu thuế và người nộp thuế trong các trường hợp cụ thể. 2. Cơ quan thuế có trách nhiệm hướng dẫn người nộp thuế."
A2 = "Mức thuế suất là 10% đối với hàng hóa, dịch vụ thông thường không thuộc các nhóm đặc biệt đã nêu tại Điều trước."
A3 = "Luật này có hiệu lực thi hành từ ngày 01 tháng 7 năm 2026."


def official(a1=A1, a2=A2, a3=A3, extra=""):
    return f"""LUẬT THUẾ MẪU
Chương I
QUY ĐỊNH CHUNG
Điều 1. Phạm vi
{a1}
Điều 2. Thuế suất
{a2}
Chương II
HIỆU LỰC
Điều 3. Hiệu lực thi hành
{a3}
{extra}"""


class Reconcile(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp(prefix="rc_")
        self.con = mkdb(os.path.join(self.d, "t.db"), [("7/2026/QH15", "Mẫu", "Luật", "2026-01-01", None, None)])
        add_article(self.con, 1, "1", A1)
        add_article(self.con, 1, "2", A2)
        add_article(self.con, 1, "3", A3)
        migrations.migrate(os.path.join(self.d, "t.db"), os.path.join(self.d, "bk"))
        self.con.close()
        self.con = sqlite3.connect(os.path.join(self.d, "t.db"))
        self.con.row_factory = sqlite3.Row

    def tearDown(self):
        self.con.close()
        shutil.rmtree(self.d, ignore_errors=True)

    def run_(self, text, url=URL):
        return reconcile.compare(self.con, 1, text, url, "Cổng test", "qa@x.vn")

    def test_parse_skips_chapter_headings(self):
        p = reconcile.parse_official(official())
        self.assertEqual(sorted(p), ["1", "2", "3"])
        self.assertEqual(p["2"][1], A2)                     # tiêu đề chương "HIỆU LỰC" không dính vào Điều 2
        self.assertNotIn("QUY ĐỊNH CHUNG", p["1"][1])

    def test_identical_ignoring_whitespace_and_line_breaks(self):
        r = self.run_(official(a1=A1.replace(". 2.", ".\n2.").replace("  ", " ") + "   "))
        self.assertEqual((r["verdict"], r["n_identical"], r["n_different"]), ("KHOP_HOAN_TOAN", 3, 0))

    def test_punctuation_and_case_only_is_minor(self):
        r = self.run_(official(a2=A2.replace("10%", "10 %").replace("Mức", "mức").rstrip(".") + ";"))
        it = {i["art_no"]: i for i in r["items"]}
        self.assertEqual(it["2"]["status"], "MINOR")
        self.assertEqual(r["verdict"], "KHOP_GAN_DUNG")

    def test_tiny_changes_in_long_article_are_never_minor(self):
        """99,9% giống nhau vẫn có thể đổi nghĩa pháp lý: một con số, hoặc chữ 'không', đều phải bị coi là KHÁC."""
        long = A1 + " " + " ".join(f"từ{i}" for i in range(400)) + " thì phải nộp thuế 10% theo quy định."
        self.con.execute("UPDATE articles SET body=? WHERE art_no='1'", (long,))
        self.con.commit()
        for changed in (long.replace("10%", "8%"), long.replace("phải nộp", "không phải nộp"), long.replace("từ150", "từ15O"), long.replace("thuế", "thuê")):
            r = self.run_(official(a1=changed))
            it = {i["art_no"]: i for i in r["items"]}
            self.assertEqual(it["1"]["status"], "DIFFERENT", changed[-60:])
            self.assertGreater(it["1"]["similarity"], 0.95)             # độ giống cao nhưng vẫn khác
            self.assertEqual(r["verdict"], "KHAC_BIET")

    def test_changed_number_is_detected(self):
        r = self.run_(official(a2=A2.replace("10%", "8%")))
        it = {i["art_no"]: i for i in r["items"]}
        self.assertEqual(it["2"]["status"], "DIFFERENT")
        self.assertEqual(r["verdict"], "KHAC_BIET")
        d = it["2"]["diff"][0]
        self.assertTrue("10%" in d["db"] and "8%" in d["official"])
        self.assertIn("chưa đủ cơ sở", r["note"])

    def test_missing_articles_both_directions(self):
        txt = official().split("Chương II")[0]                                    # bản chính thức thiếu Điều 3
        r = self.run_(txt)
        self.assertEqual(r["n_missing_official"], 1)
        add_article(self.con, 1, "4", "Điều bổ sung chỉ có trong bản chính thức nhưng chưa có trong cơ sở dữ liệu này.", chunk=False)
        self.con.execute("DELETE FROM articles WHERE art_no='4'")
        r = self.run_(official(extra="Điều 4. Thêm\nĐiều bổ sung chỉ có trong bản chính thức nhưng chưa có trong cơ sở dữ liệu này."))
        self.assertEqual((r["n_missing_db"], r["verdict"]), (1, "KHAC_BIET"))

    def test_rejects_bad_input(self):
        for kw in ({"text": official(), "url": "https://baocaotaichinh.vn/x"}, {"text": official(), "url": "https://vbpl.vn.evil.com/x"}, {"text": official(), "url": ""},
                   {"text": "ngắn", "url": URL}, {"text": "x" * 300, "url": URL}, {"text": official() + "\nĐiều 1. Trùng\nabc", "url": URL}):
            with self.assertRaises(reconcile.ReconcileError, msg=str(kw)[:60]):
                self.run_(kw["text"], kw["url"])
        with self.assertRaises(reconcile.ReconcileError):
            reconcile.compare(self.con, 999, official(), URL)

    def test_never_changes_document_state(self):
        before = tuple(self.con.execute("SELECT status, verification_state, official_source_url FROM documents WHERE id=1").fetchone())
        self.run_(official())
        self.assertEqual(tuple(self.con.execute("SELECT status, verification_state, official_source_url FROM documents WHERE id=1").fetchone()), before)
        self.assertEqual(before[1], "UNVERIFIED")

    def test_run_stored_with_hash_and_listing(self):
        r = self.run_(official())
        self.assertEqual(len(r["text_sha256"]), 64)
        self.assertEqual(reconcile.list_runs(self.con, 1)[0]["id"], r["id"])
        self.assertEqual(reconcile.get_run(self.con, r["id"])["verdict"], "KHOP_HOAN_TOAN")
        cov = {c["so_hieu"]: c for c in reconcile.coverage(self.con)}
        self.assertEqual(cov["7/2026/QH15"]["last_verdict"], "KHOP_HOAN_TOAN")

    # ---------------- gợi ý ngày hiệu lực ----------------
    def test_date_suggestion_flow(self):
        self.assertEqual(reconcile.suggest_dates(self.con), 1)
        self.assertEqual(reconcile.suggest_dates(self.con), 0)                   # chạy lại không nhân đôi
        s = reconcile.list_suggestions(self.con)
        self.assertEqual((s[0]["date"], s[0]["art_no"]), ("2026-07-01", "3"))
        self.assertIsNone(self.con.execute("SELECT effective_date FROM documents WHERE id=1").fetchone()[0])   # gợi ý chưa đổi dữ liệu
        with self.assertRaises(reconcile.ReconcileError):
            reconcile.decide_suggestion(self.con, s[0]["id"], True, "qa", "  ")
        reconcile.decide_suggestion(self.con, s[0]["id"], True, "qa@x.vn", "Đã xem Điều 3 bản chính thức")
        self.assertEqual(self.con.execute("SELECT effective_date FROM documents WHERE id=1").fetchone()[0], "2026-07-01")
        self.assertIn("qa@x.vn", self.con.execute("SELECT legal_note FROM documents WHERE id=1").fetchone()[0])
        with self.assertRaises(reconcile.ReconcileError):
            reconcile.decide_suggestion(self.con, s[0]["id"], True, "qa", "lần hai")

    def test_suggestion_ignores_other_documents_dates_and_never_overwrites(self):
        add_article(self.con, 1, "9", "Điều 5 của Luật số 1/2020/QH14 có hiệu lực thi hành từ ngày 01 tháng 1 năm 2021 được sửa đổi như sau.", chunk=False)
        reconcile.suggest_dates(self.con)
        self.assertEqual([x["date"] for x in reconcile.list_suggestions(self.con)], ["2026-07-01"])   # chỉ câu tự tham chiếu "Luật này ..."
        self.con.execute("UPDATE documents SET effective_date='2026-08-01' WHERE id=1")
        sid = reconcile.list_suggestions(self.con)[0]["id"]
        with self.assertRaises(reconcile.ReconcileError):
            reconcile.decide_suggestion(self.con, sid, True, "qa", "ghi đè?")
        reconcile.decide_suggestion(self.con, sid, False, "qa", "từ chối")
        self.assertEqual(self.con.execute("SELECT effective_date FROM documents WHERE id=1").fetchone()[0], "2026-08-01")

    def test_suggestion_rejects_date_before_issued(self):
        self.con.execute("UPDATE documents SET issued_date='2027-01-01' WHERE id=1")
        reconcile.suggest_dates(self.con)
        with self.assertRaises(reconcile.ReconcileError):
            reconcile.decide_suggestion(self.con, reconcile.list_suggestions(self.con)[0]["id"], True, "qa", "ghi chú")

    def test_slash_date_format(self):
        self.con.execute("UPDATE articles SET body='Nghị định này có hiệu lực từ ngày 15/03/2026.' WHERE art_no='3'")
        reconcile.suggest_dates(self.con)
        self.assertEqual([x["date"] for x in reconcile.list_suggestions(self.con)], ["2026-03-15"])
        self.con.execute("UPDATE articles SET body='Nghị định này có hiệu lực từ ngày 31/02/2026.' WHERE art_no='3'")
        self.con.execute("DELETE FROM legal_date_suggestions")
        self.assertEqual(reconcile.suggest_dates(self.con), 0)                    # ngày không tồn tại bị bỏ qua


class Headings(unittest.TestCase):
    def test_strip_trailing_headings(self):
        f = reconcile.strip_trailing_headings
        self.assertEqual(f("Nội dung điều. Chương II CĂN CỨ VÀ PHƯƠNG PHÁP TÍNH THUẾ Mục 1 GIÁ TÍNH THUẾ"), ("Nội dung điều.", "Chương II CĂN CỨ VÀ PHƯƠNG PHÁP TÍNH THUẾ Mục 1 GIÁ TÍNH THUẾ"))
        self.assertEqual(f("Nội dung điều. Mục 2 THỜI ĐIỂM XÁC ĐỊNH")[1], "Mục 2 THỜI ĐIỂM XÁC ĐỊNH")
        # nội dung hợp lệ có nhắc "Mục 2" / "Chương III" giữa câu thì KHÔNG được cắt
        for t in ("Theo quy định tại Mục 2 của Chương III Luật này thì phải nộp.", "Thực hiện theo Chương II.", "Điều này áp dụng. Mục 1 được hướng dẫn riêng."):
            self.assertEqual(f(t), (t, ""))


class RealDb(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.d = tempfile.mkdtemp(prefix="rcreal_")
        cls.p = os.path.join(cls.d, "taxai.db")
        with gzip.open(REAL_GZ, "rb") as s, open(cls.p, "wb") as o:
            shutil.copyfileobj(s, o)
        migrations.migrate(cls.p, os.path.join(cls.d, "bk"))
        cls.con = sqlite3.connect(cls.p)
        cls.con.row_factory = sqlite3.Row

    @classmethod
    def tearDownClass(cls):
        cls.con.close()
        shutil.rmtree(cls.d, ignore_errors=True)

    def test_round_trip_own_text_matches_exactly(self):
        """Dựng 'bản chính thức' từ chính nguyên văn trong CSDL → phải KHỚP HOÀN TOÀN (kiểm tra bộ tách điều trên dữ liệu thật)."""
        done = 0
        for d in self.con.execute("SELECT id FROM documents ORDER BY id"):
            arts = [a for a in self.con.execute("SELECT art_no, title, body FROM articles WHERE doc_id=? ORDER BY id", (d["id"],)) if re.fullmatch(r"\d+[a-zA-Z]?", a["art_no"] or "")]
            if not arts or len({a["art_no"] for a in arts}) != len(arts) or sum(len(a["body"] or "") for a in arts) < 300:
                continue
            if any("\nĐiều " in (a["body"] or "") for a in arts):
                continue
            # Bản chính thức thật để tiêu đề Chương/Mục ở dòng riêng; tách phần tiêu đề dính cuối điều ra dòng riêng cho giống bản thật.
            txt = "\n".join(f"Điều {a['art_no']}. {a['title'] or 'x'}\n" + "\n".join(x for x in reconcile.strip_trailing_headings(a['body'] or '') if x) for a in arts)
            r = reconcile.compare(self.con, d["id"], txt, URL, "tự đối chiếu", "qa")
            self.assertEqual(r["verdict"], "KHOP_HOAN_TOAN", f"doc {d['id']}: {[i for i in r['items'] if i['status'] != 'IDENTICAL'][:2]}")
            done += 1
            if done >= 25:
                break
        self.assertGreaterEqual(done, 10)

    def test_stray_headings_exist_in_real_data(self):
        n = reconcile.heading_contamination(self.con)
        self.assertGreater(n, 0)                       # phát hiện thật: lỗi trích xuất của dữ liệu hiện có
        self.assertLess(n, 2757)

    def test_real_date_suggestions_are_consistent(self):
        n = reconcile.suggest_dates(self.con)
        missing = self.con.execute("SELECT count(*) FROM documents WHERE effective_date IS NULL OR effective_date=''").fetchone()[0]
        self.assertEqual(missing, 26)
        docs_with = {x["doc_id"] for x in reconcile.list_suggestions(self.con)}
        self.assertGreater(n, 0)
        self.assertLessEqual(len(docs_with), 26)
        for x in reconcile.list_suggestions(self.con):
            self.assertRegex(x["date"], r"^\d{4}-\d{2}-\d{2}$")
            self.assertIn("hiệu lực", x["evidence"])


if __name__ == "__main__":
    unittest.main()
