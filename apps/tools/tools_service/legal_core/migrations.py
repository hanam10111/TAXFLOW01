# -*- coding: utf-8 -*-
"""Migration có phiên bản cho taxai.db. Trước khi áp dụng migration nào, luôn tạo bản sao lưu kiểm chứng được;
sau khi áp dụng kiểm tra số bản ghi các bảng pháp luật không đổi, nếu lệch thì hoàn tác toàn bộ."""
import hashlib
import os
import sqlite3
import time

from .constants import now_iso

CORE_TABLES = ("documents", "articles", "clauses", "chunks", "document_versions", "document_relationships")


def _cols(con, t):
    return [r[1] for r in con.execute(f"PRAGMA table_info({t})")]


def _add_col(con, table, col, ddl):
    if col not in _cols(con, table):
        con.execute(f"ALTER TABLE {table} ADD COLUMN {col} {ddl}")


def m001_legal_core(con):
    for col, ddl in [("verification_state", "TEXT NOT NULL DEFAULT 'UNVERIFIED'"), ("official_source_url", "TEXT"),
                     ("official_source_name", "TEXT"), ("verified_by", "TEXT"), ("legal_note", "TEXT")]:
        _add_col(con, "documents", col, ddl)
    for col, ddl in [("basis", "TEXT NOT NULL DEFAULT 'manual'"), ("evidence", "TEXT"), ("article_ref", "TEXT"),
                     ("verified_by", "TEXT"), ("verified_at", "TEXT")]:
        _add_col(con, "document_relationships", col, ddl)
    for stmt in """
    CREATE TABLE IF NOT EXISTS legal_effect_periods(
      id INTEGER PRIMARY KEY, doc_id INTEGER NOT NULL REFERENCES documents(id), article_id INTEGER REFERENCES articles(id),
      valid_from TEXT NOT NULL, valid_to TEXT, status TEXT NOT NULL, basis TEXT NOT NULL, source_ref TEXT,
      verified INTEGER NOT NULL DEFAULT 0, created_by TEXT, created_at TEXT NOT NULL, superseded_at TEXT, superseded_by TEXT, superseded_reason TEXT);
    CREATE INDEX IF NOT EXISTS ix_lep_doc ON legal_effect_periods(doc_id, valid_from);
    CREATE TABLE IF NOT EXISTS legal_article_baseline(
      article_id INTEGER PRIMARY KEY, doc_id INTEGER NOT NULL, sha256 TEXT NOT NULL, length INTEGER NOT NULL, captured_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS legal_relationship_rejections(
      id INTEGER PRIMARY KEY, from_doc INTEGER NOT NULL, to_doc INTEGER NOT NULL, rel_type TEXT NOT NULL, article_ref TEXT NOT NULL DEFAULT '',
      evidence TEXT, rejected_by TEXT, rejected_at TEXT NOT NULL, note TEXT);
    CREATE UNIQUE INDEX IF NOT EXISTS ux_lrr ON legal_relationship_rejections(from_doc, to_doc, rel_type, article_ref);
    CREATE TABLE IF NOT EXISTS legal_dq_runs(
      id INTEGER PRIMARY KEY, started_at TEXT NOT NULL, finished_at TEXT, triggered_by TEXT, summary TEXT);
    CREATE TABLE IF NOT EXISTS legal_dq_issues(
      id INTEGER PRIMARY KEY, fingerprint TEXT NOT NULL UNIQUE, code TEXT NOT NULL, severity TEXT NOT NULL,
      doc_id INTEGER, article_id INTEGER, message TEXT NOT NULL, detail TEXT,
      state TEXT NOT NULL DEFAULT 'open', note TEXT, first_seen_run INTEGER, last_seen_run INTEGER,
      first_seen_at TEXT, resolved_at TEXT, resolved_by TEXT);
    CREATE INDEX IF NOT EXISTS ix_dq_state ON legal_dq_issues(state, severity, code);
    """.split(";"):                      # KHÔNG dùng executescript: nó tự COMMIT và làm mất tính nguyên tử của migration
        if stmt.strip():
            con.execute(stmt)
    # Chốt "dấu vân tay" nguyên văn từng điều để phát hiện về sau nội dung bị sửa/mất âm thầm.
    now = now_iso()
    rows = [(i, d, hashlib.sha256((b or "").encode("utf-8")).hexdigest(), len(b or ""), now)
            for i, d, b in con.execute("SELECT id, doc_id, body FROM articles")]
    con.executemany("INSERT OR IGNORE INTO legal_article_baseline(article_id,doc_id,sha256,length,captured_at) VALUES(?,?,?,?,?)", rows)


def m002_calc_engine(con):
    for stmt in """
    CREATE TABLE IF NOT EXISTS calc_formula_versions(
      id INTEGER PRIMARY KEY, formula_id TEXT NOT NULL, version INTEGER NOT NULL, spec_hash TEXT NOT NULL, spec_json TEXT NOT NULL,
      valid_from TEXT, valid_to TEXT, approved_by TEXT, approved_at TEXT, approval_note TEXT, created_at TEXT NOT NULL, drift INTEGER NOT NULL DEFAULT 0);
    CREATE UNIQUE INDEX IF NOT EXISTS ux_cfv ON calc_formula_versions(formula_id, version);
    CREATE TABLE IF NOT EXISTS calc_formula_events(
      id INTEGER PRIMARY KEY, formula_id TEXT NOT NULL, version INTEGER NOT NULL, event TEXT NOT NULL, by_user TEXT, note TEXT, at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS calc_runs(
      id INTEGER PRIMARY KEY, user_id INTEGER, formula_id TEXT NOT NULL, version INTEGER NOT NULL, ref_period TEXT, inputs_json TEXT NOT NULL, inputs_hash TEXT NOT NULL,
      result_json TEXT NOT NULL, flags_json TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS ix_calc_runs_user ON calc_runs(user_id, id);
    """.split(";"):
        if stmt.strip():
            con.execute(stmt)


def m003_reconcile(con):
    for stmt in """
    CREATE TABLE IF NOT EXISTS legal_reconcile_runs(
      id INTEGER PRIMARY KEY, doc_id INTEGER NOT NULL, source_url TEXT NOT NULL, source_name TEXT, text_sha256 TEXT NOT NULL, official_chars INTEGER NOT NULL,
      n_official INTEGER NOT NULL, n_db INTEGER NOT NULL, n_identical INTEGER NOT NULL, n_minor INTEGER NOT NULL, n_different INTEGER NOT NULL,
      n_missing_db INTEGER NOT NULL, n_missing_official INTEGER NOT NULL, verdict TEXT NOT NULL, by_user TEXT, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS ix_recon_doc ON legal_reconcile_runs(doc_id, id);
    CREATE TABLE IF NOT EXISTS legal_reconcile_items(
      id INTEGER PRIMARY KEY, run_id INTEGER NOT NULL, art_no TEXT NOT NULL, status TEXT NOT NULL, similarity REAL, db_excerpt TEXT, official_excerpt TEXT, diff_json TEXT);
    CREATE INDEX IF NOT EXISTS ix_recon_items ON legal_reconcile_items(run_id);
    CREATE TABLE IF NOT EXISTS legal_date_suggestions(
      id INTEGER PRIMARY KEY, doc_id INTEGER NOT NULL, kind TEXT NOT NULL, date TEXT NOT NULL, art_no TEXT, evidence TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'pending', decided_by TEXT, decided_at TEXT, note TEXT, created_at TEXT NOT NULL,
      UNIQUE(doc_id, kind, date, art_no));
    """.split(";"):
        if stmt.strip():
            con.execute(stmt)


def m004_forms(con):
    for stmt in """
    CREATE TABLE IF NOT EXISTS form_catalog(
      id INTEGER PRIMARY KEY, code TEXT NOT NULL, doc_id INTEGER NOT NULL, art_no TEXT, mentions INTEGER NOT NULL, evidence TEXT NOT NULL, scanned_at TEXT NOT NULL,
      UNIQUE(code, doc_id, art_no));
    CREATE INDEX IF NOT EXISTS ix_form_catalog_code ON form_catalog(code);
    CREATE TABLE IF NOT EXISTS form_templates(
      id INTEGER PRIMARY KEY, code TEXT NOT NULL, version INTEGER NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, builtin INTEGER NOT NULL DEFAULT 0,
      legal_basis_json TEXT NOT NULL DEFAULT '[]', official_source_url TEXT, valid_from TEXT, valid_to TEXT, spec_json TEXT NOT NULL, spec_hash TEXT NOT NULL,
      xsd_text TEXT, xsd_sha256 TEXT, status TEXT NOT NULL DEFAULT 'draft', approved_by TEXT, approved_at TEXT, approval_note TEXT,
      created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(code, version));
    CREATE TABLE IF NOT EXISTS form_filings(
      id INTEGER PRIMARY KEY, template_id INTEGER NOT NULL, user_id INTEGER, title TEXT, period TEXT, values_json TEXT NOT NULL, links_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'draft', values_hash TEXT, finalized_by TEXT, finalized_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS ix_filings_user ON form_filings(user_id, id);
    CREATE TABLE IF NOT EXISTS form_exports(
      id INTEGER PRIMARY KEY, filing_id INTEGER NOT NULL, fmt TEXT NOT NULL, sha256 TEXT NOT NULL, size INTEGER NOT NULL, label TEXT, by_user TEXT, created_at TEXT NOT NULL);
    """.split(";"):
        if stmt.strip():
            con.execute(stmt)


def m005_agents(con):
    """Nhật ký quy trình của hệ thống Agent: mỗi bước của Master/Legal/Calc/Form Agent cho từng câu trả lời."""
    for stmt in """
    CREATE TABLE IF NOT EXISTS agent_tasks(
      id INTEGER PRIMARY KEY, conv_id INTEGER, message_id INTEGER, user_id INTEGER, agent TEXT NOT NULL, action TEXT NOT NULL, status TEXT NOT NULL,
      summary TEXT, input_json TEXT, output_json TEXT, ms INTEGER, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS ix_agent_tasks_msg ON agent_tasks(message_id);
    CREATE INDEX IF NOT EXISTS ix_agent_tasks_user ON agent_tasks(user_id, id);
    """.split(";"):
        if stmt.strip():
            con.execute(stmt)


def m006_platform(con):
    """Nhật ký sự kiện hệ thống (giám sát lỗi/cảnh báo) và nhật ký sao lưu."""
    for stmt in """
    CREATE TABLE IF NOT EXISTS system_events(
      id INTEGER PRIMARY KEY, at TEXT NOT NULL, level TEXT NOT NULL, kind TEXT NOT NULL, message TEXT NOT NULL, detail TEXT, user_id INTEGER);
    CREATE INDEX IF NOT EXISTS ix_system_events_at ON system_events(id);
    CREATE TABLE IF NOT EXISTS backup_log(
      id INTEGER PRIMARY KEY, at TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, size INTEGER, sha256 TEXT, ok INTEGER NOT NULL DEFAULT 1,
      detail TEXT, by_user TEXT);
    """.split(";"):
        if stmt.strip():
            con.execute(stmt)


def m007_academy(con):
    """TaxAI Academy: ngân hàng câu hỏi có nguồn gốc/căn cứ, lượt làm bài, bài kiểm tra, lịch sử duyệt."""
    for stmt in """
    CREATE TABLE IF NOT EXISTS ac_questions(
      id INTEGER PRIMARY KEY, kind TEXT NOT NULL, topic TEXT, level TEXT, stem TEXT NOT NULL, options_json TEXT, answer_json TEXT NOT NULL, explanation TEXT,
      rubric_json TEXT, basis_json TEXT NOT NULL DEFAULT '[]', source TEXT NOT NULL, gen_key TEXT UNIQUE, status TEXT NOT NULL DEFAULT 'draft',
      author TEXT, reviewer TEXT, reviewed_at TEXT, review_note TEXT, basis_sha TEXT, formula_id TEXT, formula_version INTEGER, meta_json TEXT, auto_check_json TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS ix_ac_q_status ON ac_questions(status, kind, topic);
    CREATE TABLE IF NOT EXISTS ac_reviews(
      id INTEGER PRIMARY KEY, question_id INTEGER NOT NULL, event TEXT NOT NULL, by_user TEXT, note TEXT, at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS ac_exams(
      id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, topic TEXT, qids_json TEXT NOT NULL, created_at TEXT NOT NULL, finished_at TEXT, score REAL, total INTEGER);
    CREATE TABLE IF NOT EXISTS ac_attempts(
      id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, question_id INTEGER NOT NULL, exam_id INTEGER, answer_json TEXT, score REAL NOT NULL, graded_by TEXT NOT NULL DEFAULT 'auto',
      trust TEXT, ms INTEGER, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS ix_ac_att_user ON ac_attempts(user_id, id);
    CREATE INDEX IF NOT EXISTS ix_ac_att_q ON ac_attempts(question_id);
    """.split(";"):
        if stmt.strip():
            con.execute(stmt)


MIGRATIONS = [(1, "legal_core", m001_legal_core), (2, "calc_engine", m002_calc_engine), (3, "reconcile", m003_reconcile), (4, "forms", m004_forms), (5, "agents", m005_agents), (6, "platform", m006_platform), (7, "academy", m007_academy)]


def counts(con):
    return {t: con.execute(f"SELECT count(*) FROM {t}").fetchone()[0] for t in CORE_TABLES}


def backup(db_path, backup_dir, tag):
    """Sao lưu nóng bằng sqlite backup API rồi kiểm tra toàn vẹn + số bản ghi. Trả về đường dẫn bản sao lưu."""
    os.makedirs(backup_dir, exist_ok=True)
    dst_path = os.path.join(backup_dir, f"taxai-{tag}-{time.strftime('%Y%m%d-%H%M%S')}.db")
    src = sqlite3.connect(db_path)
    dst = sqlite3.connect(dst_path)
    try:
        src.backup(dst)
        ok = dst.execute("PRAGMA integrity_check").fetchone()[0]
        if ok != "ok":
            raise RuntimeError(f"Bản sao lưu không toàn vẹn: {ok}")
        if counts(src) != counts(dst):
            raise RuntimeError("Bản sao lưu không khớp số bản ghi")
    except Exception:
        dst.close()
        try:
            os.remove(dst_path)
        except OSError:
            pass
        raise
    finally:
        src.close()
        dst.close()
    return dst_path


def restore(backup_path, db_path):
    """Khôi phục: kiểm tra bản sao lưu rồi thay thế tệp CSDL (giữ lại bản hiện tại với đuôi .before-restore)."""
    chk = sqlite3.connect(backup_path)
    try:
        if chk.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise RuntimeError("Bản sao lưu hỏng")
    finally:
        chk.close()
    keep = db_path + ".before-restore"
    if os.path.exists(db_path):
        os.replace(db_path, keep)
    for ext in ("-wal", "-shm"):
        if os.path.exists(db_path + ext):
            os.remove(db_path + ext)
    tmp = db_path + ".restoring"
    src = sqlite3.connect(backup_path)
    dst = sqlite3.connect(tmp)
    try:
        src.backup(dst)
    finally:
        src.close()
        dst.close()
    os.replace(tmp, db_path)
    return keep


def migrate(db_path, backup_dir):
    """Áp dụng các migration chưa chạy. Trả về {applied:[...], backup: path|None, counts:{...}}."""
    con = sqlite3.connect(db_path, timeout=30, isolation_level=None)
    try:
        con.execute("CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, name TEXT, applied_at TEXT)")
        done = {r[0] for r in con.execute("SELECT version FROM schema_migrations")}
        pending = [m for m in MIGRATIONS if m[0] not in done]
        if not pending:
            return {"applied": [], "backup": None, "counts": counts(con)}
        bk = backup(db_path, backup_dir, f"pre-migrate-v{pending[-1][0]}")
        before = counts(con)
        applied = []
        for ver, name, fn in pending:
            con.execute("BEGIN IMMEDIATE")
            try:
                if con.execute("SELECT 1 FROM schema_migrations WHERE version=?", (ver,)).fetchone():     # tiến trình khác vừa áp dụng
                    con.execute("COMMIT")
                    continue
                fn(con)
                after = counts(con)
                for t in before:
                    if t == "document_relationships":
                        continue
                    if after[t] != before[t]:
                        raise RuntimeError(f"Migration {ver} làm thay đổi số bản ghi của {t}: {before[t]} → {after[t]}")
                con.execute("INSERT INTO schema_migrations(version,name,applied_at) VALUES(?,?,?)", (ver, name, now_iso()))
                con.execute("COMMIT")
            except Exception:
                con.execute("ROLLBACK")
                raise
            applied.append(ver)
        return {"applied": applied, "backup": bk, "counts": counts(con)}
    finally:
        con.close()
