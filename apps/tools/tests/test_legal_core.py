# -*- coding: utf-8 -*-
"""Kiểm thử Legal Core (Đợt 1). Dữ liệu tổng hợp trong test chỉ là dữ liệu GIẢ LẬP phục vụ kiểm thử, không phải văn bản pháp luật."""
import datetime
import gzip
import hashlib
import os
import shutil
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

from tools_service.legal_core import effect, migrations, quality, relations  # noqa: E402
from tools_service.legal_core.constants import is_official_url  # noqa: E402

SCHEMA = os.path.join(ROOT, "vendor", "taxai", "schema.sql")
REAL_GZ = os.path.join(ROOT, "vendor", "taxai", "data", "taxai.db.gz")


def mkdb(path, docs=None):
    con = sqlite3.connect(path)
    con.executescript(open(SCHEMA, encoding="utf-8").read())
    for i, (so, title, kind, iss, eff, exp) in enumerate(docs or [], 1):
        con.execute("INSERT INTO documents(id,seq,so_hieu,title,kind,issuer,issued_date,effective_date,expiry_date,source_url,fields,full_text) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                    (i, i, so, f"{kind} số {so} — {title}", kind, "X", iss, eff, exp, "https://example.com/x", "[]", "Điều 1. " + "a" * 100))
    con.commit()
    con.row_factory = sqlite3.Row
    return con


def add_article(con, doc, no, body, chunk=True):
    aid = con.execute("INSERT INTO articles(doc_id,art_no,title,body,page_start,page_end) VALUES(?,?,?,?,1,1)", (doc, no, "t", body)).lastrowid
    if chunk:
        cid = con.execute("INSERT INTO chunks(doc_id,article_id,art_no,text,text_ascii) VALUES(?,?,?,?,?)", (doc, aid, no, f"Điều {no}. t\n{body}", body)).lastrowid
        con.execute("INSERT INTO chunks_fts(rowid,text_ascii) VALUES(?,?)", (cid, body))
    con.commit()
    return aid


class Official(unittest.TestCase):
    def test_urls(self):
        for u in ("https://vbpl.vn/x", "https://vanban.chinhphu.vn/a", "http://www.gdt.gov.vn/b", "https://quochoi.vn", "https://chinhphu.vn"):
            self.assertTrue(is_official_url(u), u)
        for u in ("https://evilvbpl.vn", "https://vbpl.vn.evil.com", "https://gov.vn.evil.com/x", "javascript:alert(1)", "", None, "ftp://vbpl.vn", "https://baocaotaichinh.vn/a",
                  "https://example.com/?u=https://vbpl.vn"):
            self.assertFalse(is_official_url(u), u)


class Migration(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp(prefix="lc_")
        self.db = os.path.join(self.d, "t.db")
        con = mkdb(self.db, [("1/2020/NĐ-CP", "A", "Nghị định", "2020-01-01", "2020-02-01", None)])
        add_article(con, 1, "1", "Nội dung điều một đủ dài để kiểm thử.")
        con.close()

    def tearDown(self):
        shutil.rmtree(self.d, ignore_errors=True)

    def test_backup_migrate_idempotent_restore(self):
        r = migrations.migrate(self.db, os.path.join(self.d, "bk"))
        self.assertEqual(r["applied"], [1, 2, 3, 4, 5, 6, 7])
        self.assertTrue(os.path.exists(r["backup"]))
        bk = sqlite3.connect(r["backup"])
        self.assertEqual(bk.execute("SELECT count(*) FROM documents").fetchone()[0], 1)
        self.assertNotIn("verification_state", [c[1] for c in bk.execute("PRAGMA table_info(documents)")])   # bản sao lưu = trước migration
        bk.close()
        con = sqlite3.connect(self.db)
        self.assertEqual(con.execute("SELECT count(*) FROM legal_article_baseline").fetchone()[0], 1)
        self.assertEqual(con.execute("SELECT verification_state FROM documents").fetchone()[0], "UNVERIFIED")
        con.close()
        r2 = migrations.migrate(self.db, os.path.join(self.d, "bk"))
        self.assertEqual(r2["applied"], [])
        self.assertIsNone(r2["backup"])
        keep = migrations.restore(r["backup"], self.db)
        self.assertTrue(os.path.exists(keep))
        con = sqlite3.connect(self.db)
        self.assertNotIn("verification_state", [c[1] for c in con.execute("PRAGMA table_info(documents)")])
        self.assertEqual(con.execute("SELECT count(*) FROM documents").fetchone()[0], 1)
        con.close()

    def test_failed_migration_rolls_back_everything(self):
        def bad(con):
            con.execute("ALTER TABLE documents ADD COLUMN zzz TEXT")
            con.execute("CREATE TABLE tmp_x(a)")
            con.execute("DELETE FROM chunks")                      # làm mất dữ liệu → phải bị phát hiện và hoàn tác
        old = migrations.MIGRATIONS
        migrations.MIGRATIONS = [(1, "bad", bad)]
        try:
            with self.assertRaises(RuntimeError):
                migrations.migrate(self.db, os.path.join(self.d, "bk"))
        finally:
            migrations.MIGRATIONS = old
        con = sqlite3.connect(self.db)
        self.assertEqual(con.execute("SELECT count(*) FROM chunks").fetchone()[0], 1)
        self.assertNotIn("zzz", [c[1] for c in con.execute("PRAGMA table_info(documents)")])
        self.assertIsNone(con.execute("SELECT name FROM sqlite_master WHERE name='tmp_x'").fetchone())
        self.assertEqual(con.execute("SELECT count(*) FROM schema_migrations").fetchone()[0], 0)
        con.close()


class TitleParsing(unittest.TestCase):
    def rels(self, so, title):
        return {(c["source_so"], c["rel_type"], c["target_so"], c["article_ref"]) for c in relations.parse_title(so, title)}

    def test_amend_with_by_clause(self):
        t = ("Nghị định số 144/2026/NĐ-CP — Sửa đổi, bổ sung một số điều của Nghị định số 181/2025/NĐ-CP ngày 01 tháng 7 năm 2025 của Chính phủ quy định chi tiết "
             "thi hành một số điều của Luật Thuế giá trị gia tăng đã được sửa đổi, bổ sung một số điều bởi Nghị định số 359/2025/NĐ-CP ngày 31 tháng 12 năm 2025")
        r = self.rels("144/2026/NĐ-CP", t)
        self.assertIn(("144/2026/NĐ-CP", "Sửa đổi", "181/2025/NĐ-CP", ""), r)
        self.assertIn(("359/2025/NĐ-CP", "Sửa đổi", "181/2025/NĐ-CP", ""), r)
        self.assertEqual(len(r), 2)

    def test_replace_appendix_is_partial(self):
        t = "Nghị định số 421/2026/NĐ-CP — Thay thế Phụ lục II ban hành kèm theo Nghị định số 181/2025/NĐ-CP ngày 01 tháng 7 năm 2025 của Chính phủ"
        self.assertIn(("421/2026/NĐ-CP", "Thay thế", "181/2025/NĐ-CP", "Phụ lục II"), self.rels("421/2026/NĐ-CP", t))

    def test_guidance_and_lowercase(self):
        self.assertIn(("130/2016/TT-BTC", "Hướng dẫn thi hành", "100/2016/NĐ-CP", ""), self.rels("130/2016/TT-BTC", "Thông tư — Hướng dẫn nghị định số 100/2016/nđ-cp"))

    def test_theo_is_citation_not_guidance(self):
        r = self.rels("174/2025/NĐ-CP", "Nghị định — Quy định chính sách giảm thuế giá trị gia tăng theo Nghị quyết số 204/2025/QH15 ngày 17 tháng 6 năm 2025 của Quốc hội")
        self.assertEqual({x[1] for x in r}, {"Viện dẫn"})

    def test_no_self_reference_and_no_guess_from_names(self):
        self.assertEqual(self.rels("09/2026/QH16", "Luật số 09/2026/QH16 — Luật sửa đổi, bổ sung một số điều của luật thuế thu nhập cá nhân, luật thuế giá trị gia tăng"), set())

    def test_derive_marks_unverified_and_idempotent_and_reject_is_remembered(self):
        d = tempfile.mkdtemp(prefix="lc_")
        try:
            con = mkdb(os.path.join(d, "t.db"), [("1/2020/NĐ-CP", "Quy định gốc", "Nghị định", "2020-01-01", "2020-02-01", None),
                                                   ("2/2021/NĐ-CP", "Sửa đổi, bổ sung một số điều của Nghị định số 1/2020/NĐ-CP và Nghị định số 9/2019/NĐ-CP", "Nghị định", "2021-01-01", "2021-02-01", None)])
            con.close()
            migrations.migrate(os.path.join(d, "t.db"), os.path.join(d, "bk"))
            con = sqlite3.connect(os.path.join(d, "t.db"))
            r = relations.derive(con)
            self.assertEqual((r["created"], len(r["unresolved"])), (1, 1))                       # 9/2019 chưa có trong CSDL → báo thiếu, không bịa
            row = con.execute("SELECT verified, basis, evidence FROM document_relationships").fetchone()
            self.assertEqual((row[0], row[1]), (0, "title-derived"))
            self.assertIn("1/2020", row[2])
            self.assertEqual(relations.derive(con)["created"], 0)
            rid = con.execute("SELECT id FROM document_relationships").fetchone()[0]
            relations.review_relationship(con, rid, "reject", "qa", "sai")
            self.assertEqual(con.execute("SELECT count(*) FROM document_relationships").fetchone()[0], 0)
            r = relations.derive(con)
            self.assertEqual((r["created"], r["rejected_skipped"]), (0, 1))
            with self.assertRaises(ValueError):
                relations.review_relationship(con, 999, "accept", "qa")
            con.close()
        finally:
            shutil.rmtree(d, ignore_errors=True)


class Effect(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp(prefix="lc_")
        p = os.path.join(self.d, "t.db")
        con = mkdb(p, [("1/2020/NĐ-CP", "Cũ", "Nghị định", "2020-01-01", "2020-03-01", None),
                       ("2/2024/NĐ-CP", "Mới", "Nghị định", "2024-01-01", "2024-07-01", None),
                       ("3/2022/NĐ-CP", "Không ngày hiệu lực", "Nghị định", "2022-01-01", None, None)])
        con.close()
        migrations.migrate(p, os.path.join(self.d, "bk"))
        self.con = sqlite3.connect(p)
        self.con.row_factory = sqlite3.Row

    def tearDown(self):
        self.con.close()
        shutil.rmtree(self.d, ignore_errors=True)

    def test_metadata_states_and_unverified_label(self):
        e = effect.resolve(self.con, 1, "2020-02-29")
        self.assertEqual(e["state"], "CHUA_CO_HIEU_LUC")
        e = effect.resolve(self.con, 1, "2020-03-01")
        self.assertEqual(e["state"], "CON_HIEU_LUC")
        self.assertFalse(e["verified"])
        self.assertIn("chưa xác minh", e["label"])
        self.assertTrue(e["warnings"])

    def test_missing_effective_date_is_unknown_not_guessed(self):
        e = effect.resolve(self.con, 3, "2030-01-01")
        self.assertEqual(e["state"], "KHONG_XAC_DINH")
        self.assertNotIn("Còn hiệu lực", e["label"])

    def test_bad_date_rejected(self):
        for bad in ("2020-13-01", "01/02/2020", "", None):
            with self.assertRaises(effect.LegalError):
                effect.resolve(self.con, 1, bad)

    def test_periods_append_only_and_validation(self):
        with self.assertRaises(effect.LegalError):
            effect.add_period(self.con, 1, "2020-03-01", None, "Còn hiệu lực", "")                    # thiếu căn cứ
        with self.assertRaises(effect.LegalError):
            effect.add_period(self.con, 1, "2020-03-01", "2020-01-01", "Còn hiệu lực", "Điều 1")      # kết thúc trước bắt đầu
        with self.assertRaises(effect.LegalError):
            effect.add_period(self.con, 1, "2020-03-01", None, "Chưa xác minh", "Điều 1")
        with self.assertRaises(effect.LegalError):
            effect.add_period(self.con, 1, "2020-03-01", None, "Còn hiệu lực", "Điều 1", verified=True)   # chưa có nguồn chính thức
        p1 = effect.add_period(self.con, 1, "2020-03-01", "2024-07-01", "Còn hiệu lực", "Điều 1 khoản 1 (giả lập)")
        with self.assertRaises(effect.LegalError):
            effect.add_period(self.con, 1, "2023-01-01", None, "Còn hiệu lực", "trùng")
        self.assertEqual(effect.resolve(self.con, 1, "2024-06-30")["state"], "CON_HIEU_LUC")
        self.assertEqual(effect.resolve(self.con, 1, "2024-07-01")["state"], "KHONG_XAC_DINH")         # khoảng trống không được tự lấp
        with self.assertRaises(effect.LegalError):
            effect.supersede_period(self.con, p1, "qa", "")
        effect.supersede_period(self.con, p1, "qa", "nhập sai")
        self.assertEqual(self.con.execute("SELECT count(*) FROM legal_effect_periods").fetchone()[0], 1)    # không xóa
        self.assertEqual(effect.resolve(self.con, 1, "2024-06-30")["basis"], "metadata")
        p2 = effect.add_period(self.con, 1, "2020-03-01", "2024-07-01", "Hết hiệu lực toàn bộ", "Điều 99 (giả lập)")
        self.assertEqual(effect.resolve(self.con, 1, "2021-01-01")["state"], "HET_HIEU_LUC")
        self.assertGreater(p2, p1)

    def test_verify_requires_official_source_and_enables_verified_periods(self):
        with self.assertRaises(effect.LegalError):
            effect.verify_document(self.con, 1, "Còn hiệu lực", "https://baocaotaichinh.vn/x", None, "qa")
        with self.assertRaises(effect.LegalError):
            effect.verify_document(self.con, 1, "Chưa xác minh", "https://vbpl.vn/x", None, "qa")
        effect.verify_document(self.con, 1, "Còn hiệu lực", "https://vbpl.vn/x", "CSDL quốc gia", "qa", "đã đối chiếu")
        e = effect.resolve(self.con, 1, "2021-01-01")
        self.assertTrue(e["verified"])
        self.assertEqual(e["label"], "Còn hiệu lực")
        self.assertEqual(self.con.execute("SELECT count(*) FROM document_versions WHERE doc_id=1").fetchone()[0], 1)
        effect.add_period(self.con, 1, "2020-03-01", None, "Còn hiệu lực", "ok", verified=True)

    def test_only_verified_replacement_changes_state_and_only_if_in_force(self):
        self.con.execute("INSERT INTO document_relationships(from_doc,to_doc,rel_type,verified,basis,evidence) VALUES(2,1,'Thay thế',0,'title-derived','đ')")
        self.con.commit()
        e = effect.resolve(self.con, 1, "2025-01-01")
        self.assertEqual(e["state"], "CON_HIEU_LUC")                              # gợi ý chưa xác nhận KHÔNG làm đổi kết quả
        self.assertEqual(len(e["unconfirmed_relations"]), 1)
        rid = self.con.execute("SELECT id FROM document_relationships").fetchone()[0]
        relations.review_relationship(self.con, rid, "accept", "qa")
        self.assertEqual(effect.resolve(self.con, 1, "2025-01-01")["state"], "DA_BI_THAY_THE")
        self.assertEqual(effect.resolve(self.con, 1, "2024-06-30")["state"], "CON_HIEU_LUC")      # văn bản thay thế chưa có hiệu lực
        self.assertEqual(effect.resolve(self.con, 1, "2024-07-01")["state"], "DA_BI_THAY_THE")
        self.con.execute("UPDATE document_relationships SET article_ref='Phụ lục II' WHERE id=?", (rid,))   # thay thế một phần → không đổi trạng thái cả văn bản
        self.con.commit()
        e = effect.resolve(self.con, 1, "2025-01-01")
        self.assertEqual(e["state"], "CON_HIEU_LUC")
        self.assertEqual(len(e["amended_by"]), 1)

    def test_as_of_list_and_timeline(self):
        items = effect.as_of_list(self.con, "2020-06-01")
        self.assertEqual({i["id"]: i["state"] for i in items}, {1: "CON_HIEU_LUC", 2: "CHUA_CO_HIEU_LUC", 3: "KHONG_XAC_DINH"})
        self.assertEqual([i["id"] for i in effect.as_of_list(self.con, "2020-06-01", state="CON_HIEU_LUC")], [1])
        tl = effect.timeline(self.con, 1)
        self.assertEqual([e["type"] for e in tl][:2], ["issued_date", "effective_date"])


class Quality(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp(prefix="lc_")
        self.p = os.path.join(self.d, "t.db")
        con = mkdb(self.p, [("1/2020/NĐ-CP", "Một", "Nghị định", "2020-01-01", "2020-02-01", None),
                            ("1/2020/NĐ-CP", "Trùng số", "Nghị định", "2020-01-01", "2019-12-01", "2019-06-01"),
                            ("abc", "Sai định dạng", "Nghị định", "2020-13-45", None, None)])
        for n in ("1", "2", "4", "4"):
            add_article(con, 1, n, "Nội dung điều số %s đủ dài để không bị coi là rỗng." % n)
        add_article(con, 2, "1", "Nội dung điều của văn bản hai, đủ dài.", chunk=False)
        add_article(con, 3, "1", "Có ký tự lỗi � trong nội dung điều này, đủ dài.")
        con.close()
        migrations.migrate(self.p, os.path.join(self.d, "bk"))
        self.con = sqlite3.connect(self.p)
        self.con.row_factory = sqlite3.Row

    def tearDown(self):
        self.con.close()
        shutil.rmtree(self.d, ignore_errors=True)

    def codes(self, state="open"):
        return {r["code"] for r in quality.list_issues(self.con, state, limit=1000)}

    def test_detects_seeded_defects(self):
        s = quality.run(self.con, "test", today=datetime.date(2026, 1, 1))
        c = self.codes()
        for code in ("LD-DUP-SOHIEU", "LD-SOHIEU-FORMAT", "LD-DATE-INVALID", "LD-DATE-ORDER", "LD-ART-GAP", "LD-ART-DUP", "LD-CHUNK-MISSING", "LD-EXTRACT-ARTIFACT",
                     "LD-UNVERIFIED", "LD-SOURCE-UNOFFICIAL", "LD-DATE-MISSING-EFFECTIVE"):
            self.assertIn(code, c, code)
        self.assertEqual(s["docs_verified"], 0)
        self.assertEqual(s["docs_without_issues"], 0)

    def test_integrity_hash_drift_orphans_and_quote(self):
        quality.run(self.con, "t", today=datetime.date(2026, 1, 1))
        self.assertNotIn("LD-HASH-DRIFT", self.codes())
        self.con.execute("UPDATE articles SET body='Nội dung đã bị sửa âm thầm, vẫn đủ dài.' WHERE doc_id=1 AND art_no='1'")
        self.con.execute("INSERT INTO chunks(doc_id,article_id,art_no,text) VALUES(1,9999,'x','mồ côi')")
        self.con.commit()
        quality.run(self.con, "t", today=datetime.date(2026, 1, 1))
        c = self.codes()
        self.assertIn("LD-HASH-DRIFT", c)
        self.assertIn("LD-CHUNK-ORPHAN", c)
        self.assertIn("LD-QUOTE", c)                                               # đoạn tìm kiếm cũ không còn khớp nguyên văn mới
        self.assertGreater(quality.summarize(self.con)["open_by_severity"]["critical"], 0)

    def test_verified_without_official_source_is_critical(self):
        self.con.execute("UPDATE documents SET status='Còn hiệu lực', verification_state='VERIFIED' WHERE id=1")
        self.con.commit()
        quality.run(self.con, "t", today=datetime.date(2026, 1, 1))
        self.assertIn("LD-VERIFIED-NO-SOURCE", self.codes())

    def test_status_conflicts_and_expiring(self):
        self.con.execute("UPDATE documents SET status='Còn hiệu lực', expiry_date='2025-12-31', effective_date='2020-02-01' WHERE id=1")
        self.con.execute("UPDATE documents SET expiry_date='2026-02-15', effective_date='2020-02-01', issued_date='2020-01-01' WHERE id=2")
        self.con.commit()
        quality.run(self.con, "t", today=datetime.date(2026, 1, 1))
        msgs = {(r["code"], r["doc_id"]) for r in quality.list_issues(self.con, "open", limit=1000)}
        self.assertIn(("LD-STATUS-CONFLICT", 1), msgs)
        self.assertIn(("LD-EXPIRING", 2), msgs)

    def test_lifecycle_resolve_waive_reopen(self):
        quality.run(self.con, "t", today=datetime.date(2026, 1, 1))
        i = quality.list_issues(self.con, "open", code="LD-DATE-MISSING-ISSUED", limit=5) or quality.list_issues(self.con, "open", code="LD-DATE-MISSING-EFFECTIVE", limit=5)
        iid = i[0]["id"]
        with self.assertRaises(ValueError):
            quality.set_issue_state(self.con, iid, "waived", "qa", "")                 # bắt buộc có lý do
        quality.set_issue_state(self.con, iid, "waived", "qa", "văn bản gốc không ghi")
        quality.run(self.con, "t", today=datetime.date(2026, 1, 1))
        self.assertEqual(self.con.execute("SELECT state FROM legal_dq_issues WHERE id=?", (iid,)).fetchone()[0], "waived")   # giữ nguyên qua lần quét sau
        crit = self.con.execute("INSERT INTO legal_dq_issues(fingerprint,code,severity,message,state) VALUES('fp','LD-X','critical','m','open')").lastrowid
        with self.assertRaises(ValueError):
            quality.set_issue_state(self.con, crit, "waived", "qa", "bỏ qua")          # lỗi critical không được bỏ qua
        # sửa dữ liệu → lỗi tự chuyển resolved
        self.con.execute("UPDATE documents SET so_hieu='2/2020/NĐ-CP' WHERE id=2")
        self.con.commit()
        quality.run(self.con, "t", today=datetime.date(2026, 1, 1))
        self.assertNotIn("LD-DUP-SOHIEU", self.codes())
        self.assertIn("LD-DUP-SOHIEU", self.codes("resolved"))

    def test_report_markdown(self):
        quality.run(self.con, "t", today=datetime.date(2026, 1, 1))
        md = quality.report_markdown(self.con)
        self.assertIn("# Báo cáo chất lượng dữ liệu pháp luật", md)
        self.assertIn("LD-DUP-SOHIEU", md)


class RealDatabase(unittest.TestCase):
    """Chạy trên đúng CSDL pháp luật đang phát hành (bản sao tạm)."""

    @classmethod
    def setUpClass(cls):
        cls.d = tempfile.mkdtemp(prefix="lcreal_")
        cls.p = os.path.join(cls.d, "taxai.db")
        with gzip.open(REAL_GZ, "rb") as s, open(cls.p, "wb") as o:
            shutil.copyfileobj(s, o)
        con = sqlite3.connect(cls.p)
        cls.before = migrations.counts(con)
        cls.hash_before = hashlib.sha256("".join(r[0] or "" for r in con.execute("SELECT body FROM articles ORDER BY id")).encode()).hexdigest()
        con.close()
        cls.rep = migrations.migrate(cls.p, os.path.join(cls.d, "bk"))
        cls.con = sqlite3.connect(cls.p)
        cls.con.row_factory = sqlite3.Row
        cls.der = relations.derive(cls.con)
        cls.sum = quality.run(cls.con, "test")

    @classmethod
    def tearDownClass(cls):
        cls.con.close()
        shutil.rmtree(cls.d, ignore_errors=True)

    def test_migration_preserves_data(self):
        self.assertEqual(self.rep["applied"], [1, 2, 3, 4, 5, 6, 7])
        self.assertEqual(migrations.counts(self.con), {**self.before, "document_relationships": migrations.counts(self.con)["document_relationships"]})
        h = hashlib.sha256("".join(r[0] or "" for r in self.con.execute("SELECT body FROM articles ORDER BY id")).encode()).hexdigest()
        self.assertEqual(h, self.hash_before)
        self.assertEqual(self.con.execute("PRAGMA integrity_check").fetchone()[0], "ok")
        self.assertEqual(self.con.execute("SELECT count(*) FROM legal_article_baseline").fetchone()[0], self.before["articles"])

    def test_nothing_is_marked_verified(self):
        self.assertEqual(self.sum["docs_verified"], 0)
        self.assertEqual(self.sum["open_by_code"]["LD-UNVERIFIED"]["count"], self.before["documents"])
        self.assertEqual(self.sum["open_by_code"]["LD-SOURCE-UNOFFICIAL"]["count"], self.before["documents"])
        self.assertEqual(self.sum["open_by_severity"]["critical"], 0)

    def test_search_quotes_are_verbatim(self):
        self.assertNotIn("LD-QUOTE", self.sum["open_by_code"])
        self.assertNotIn("LD-HASH-DRIFT", self.sum["open_by_code"])
        self.assertNotIn("LD-ART-GAP", self.sum["open_by_code"])

    def test_derived_relations_are_unconfirmed_and_sourced(self):
        self.assertGreaterEqual(self.der["created"], 30)
        n = self.con.execute("SELECT count(*) FROM document_relationships WHERE verified=1 OR basis<>'title-derived' OR evidence IS NULL").fetchone()[0]
        self.assertEqual(n, 0)
        got = {(r[0], r[1], r[2]) for r in self.con.execute("""SELECT f.so_hieu, r.rel_type, t.so_hieu FROM document_relationships r
                                                               JOIN documents f ON f.id=r.from_doc JOIN documents t ON t.id=r.to_doc""")}
        self.assertIn(("144/2026/NĐ-CP", "Sửa đổi", "181/2025/NĐ-CP"), got)
        self.assertIn(("359/2025/NĐ-CP", "Sửa đổi", "181/2025/NĐ-CP"), got)
        self.assertIn(("69/2025/TT-BTC", "Hướng dẫn thi hành", "181/2025/NĐ-CP"), got)

    def test_effect_never_claims_unverified_as_certain(self):
        for it in effect.as_of_list(self.con, "2026-06-01"):
            self.assertFalse(it["verified"])
            if it["state"] == "CON_HIEU_LUC":
                self.assertIn("chưa xác minh", it["label"])
        e = effect.resolve(self.con, self.con.execute("SELECT id FROM documents WHERE effective_date IS NULL LIMIT 1").fetchone()[0], "2026-06-01")
        self.assertEqual(e["state"], "KHONG_XAC_DINH")


if __name__ == "__main__":
    unittest.main()
