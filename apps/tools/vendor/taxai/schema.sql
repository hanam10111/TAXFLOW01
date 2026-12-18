PRAGMA journal_mode=WAL;
CREATE TABLE documents(id INTEGER PRIMARY KEY, seq INT, so_hieu TEXT, title TEXT NOT NULL, subtitle TEXT, kind TEXT, is_merged INT DEFAULT 0,
  issuer TEXT, issued_date TEXT, effective_date TEXT, expiry_date TEXT, status TEXT DEFAULT 'Chưa xác minh', fields TEXT, applies_to TEXT,
  page_start INT, page_end INT, pdf_file TEXT, source_url TEXT, source_note TEXT, full_text TEXT, verified_at TEXT, data_version INT DEFAULT 1, ingested_at TEXT);
CREATE TABLE document_versions(id INTEGER PRIMARY KEY, doc_id INT REFERENCES documents(id), version INT, status TEXT, effective_from TEXT, effective_to TEXT, note TEXT, changed_by TEXT, changed_at TEXT);
CREATE TABLE document_relationships(id INTEGER PRIMARY KEY, from_doc INT REFERENCES documents(id), to_doc INT REFERENCES documents(id), rel_type TEXT NOT NULL, note TEXT, created_by TEXT, created_at TEXT, verified INT DEFAULT 0);
CREATE TABLE articles(id INTEGER PRIMARY KEY, doc_id INT NOT NULL REFERENCES documents(id) ON DELETE CASCADE, art_no TEXT, title TEXT, chapter TEXT, body TEXT, page_start INT, page_end INT);
CREATE TABLE clauses(id INTEGER PRIMARY KEY, article_id INT NOT NULL REFERENCES articles(id) ON DELETE CASCADE, clause_no TEXT, body TEXT);
CREATE TABLE chunks(id INTEGER PRIMARY KEY, doc_id INT NOT NULL REFERENCES documents(id) ON DELETE CASCADE, so_hieu TEXT, doc_title TEXT, chapter TEXT,
  article_id INT, art_no TEXT, art_title TEXT, clause_no TEXT, text TEXT, text_ascii TEXT, page_start INT, page_end INT, source_url TEXT, verified_at TEXT, embedding BLOB);
CREATE VIRTUAL TABLE chunks_fts USING fts5(text_ascii, art_title_ascii, doc_title_ascii, tokenize='unicode61');
CREATE VIRTUAL TABLE docs_fts USING fts5(t, tokenize='unicode61 remove_diacritics 2');
CREATE TABLE legal_sources(id INTEGER PRIMARY KEY, name TEXT, url TEXT, kind TEXT, last_checked TEXT, last_result TEXT, new_found INT DEFAULT 0, active INT DEFAULT 1);
CREATE TABLE ingestion_jobs(id INTEGER PRIMARY KEY, filename TEXT, status TEXT, pages INT, docs INT, articles INT, error TEXT, started_at TEXT, finished_at TEXT);
CREATE TABLE sync_logs(id INTEGER PRIMARY KEY, source_id INT, at TEXT, result TEXT, detail TEXT);
CREATE TABLE users(id INTEGER PRIMARY KEY, email TEXT UNIQUE, pw_hash TEXT, role TEXT DEFAULT 'user', created_at TEXT);
CREATE TABLE ai_conversations(id INTEGER PRIMARY KEY, user_id INT, title TEXT, created_at TEXT);
CREATE TABLE ai_messages(id INTEGER PRIMARY KEY, conv_id INT, role TEXT, content TEXT, mode TEXT, created_at TEXT);
CREATE TABLE ai_citations(id INTEGER PRIMARY KEY, message_id INT, chunk_id INT, rank INT, score REAL);
CREATE TABLE user_bookmarks(id INTEGER PRIMARY KEY, user_id INT, article_id INT, created_at TEXT);
CREATE TABLE audit_logs(id INTEGER PRIMARY KEY, user_id INT, action TEXT, target TEXT, detail TEXT, at TEXT);
CREATE TABLE courses(id INTEGER PRIMARY KEY, title TEXT, field TEXT, description TEXT);
CREATE TABLE lessons(id INTEGER PRIMARY KEY, course_id INT, title TEXT, doc_id INT, article_id INT, position INT);
CREATE TABLE quizzes(id INTEGER PRIMARY KEY, title TEXT, course_id INT);
CREATE TABLE quiz_questions(id INTEGER PRIMARY KEY, quiz_id INT, qtype TEXT, question TEXT, options TEXT, answer TEXT, explanation TEXT, article_id INT, reviewed INT DEFAULT 0);
CREATE TABLE flashcards(id INTEGER PRIMARY KEY, front TEXT, back TEXT, article_id INT, reviewed INT DEFAULT 0);
CREATE TABLE learning_progress(id INTEGER PRIMARY KEY, user_id INT, kind TEXT, ref_id INT, state TEXT, due TEXT, updated_at TEXT);
CREATE TABLE notifications(id INTEGER PRIMARY KEY, user_id INT, text TEXT, created_at TEXT, read INT DEFAULT 0);
CREATE INDEX ix_art_doc ON articles(doc_id, art_no);
CREATE INDEX ix_chunk_doc ON chunks(doc_id, art_no);
CREATE INDEX ix_doc_sohieu ON documents(so_hieu);
