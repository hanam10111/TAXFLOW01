# -*- coding: utf-8 -*-
"""Đối chiếu nguyên văn văn bản trong CSDL với BẢN CHÍNH THỨC do người thẩm định cung cấp (dán/tải lên từ nguồn chính thức kèm đường dẫn).
Hệ thống chỉ SO SÁNH và ghi biên bản; KHÔNG tự đánh dấu "đã xác minh" – bước đó vẫn do người có thẩm quyền thực hiện (effect.verify_document).
Cũng gợi ý ngày hiệu lực còn thiếu từ chính nguyên văn (mọi gợi ý chờ người duyệt)."""
import difflib
import hashlib
import json
import re
import sqlite3
import unicodedata

from .constants import is_official_url, now_iso, parse_date

HEAD = re.compile(r"^\s*Điều\s+(\d+[a-zA-Z]?)\s*[\.:]\s*(.*)$")
CHAPTER = re.compile(r"^\s*(Chương|CHƯƠNG|Mục|MỤC)\s+[IVXLCDM\d]+\b.*$")
MIN_CHARS = 200


class ReconcileError(ValueError):
    pass


def norm(s):
    return re.sub(r"\s+", " ", unicodedata.normalize("NFC", s or "")).strip()


def parse_official(text):
    """Tách văn bản chính thức thành {số điều: (tiêu đề, nội dung)}. Bỏ dòng 'Chương/Mục' và dòng tiêu đề chương viết hoa ngay sau đó."""
    arts, cur, skip_title = {}, None, False
    for raw in (text or "").replace("\r", "").split("\n"):
        line = raw.strip()
        if not line:
            continue
        if CHAPTER.match(line):
            skip_title = True
            continue
        if skip_title:
            skip_title = False
            if line == line.upper() and not HEAD.match(line):
                continue
        m = HEAD.match(line)
        if m:
            cur = m.group(1)
            if cur in arts:                       # trùng số điều trong bản dán vào: coi như lỗi dữ liệu đầu vào
                raise ReconcileError(f"Bản chính thức có hai dòng 'Điều {cur}'. Hãy kiểm tra lại nội dung dán vào.")
            arts[cur] = (m.group(2).strip(), [])
            continue
        if cur is not None:
            arts[cur][1].append(line)
    return {k: (v[0], norm(" ".join(v[1]))) for k, v in arts.items()}


_ROMAN = re.compile(r"^(?:[IVXLCDM]+|\d+)\.?$")


def strip_trailing_headings(body):
    """CSDL hiện lưu kèm vào cuối nội dung một điều các dòng tiêu đề 'Chương …/Mục …' của phần kế tiếp (lỗi trích xuất PDF).
    Trả (nội dung đã bỏ phần tiêu đề thừa, phần tiêu đề thừa)."""
    w = body.split()
    ok = lambda t: t.upper() == t or t in ("Chương", "Mục")
    for i in range(1, len(w) - 2):
        if w[i] in ("Chương", "Mục") and _ROMAN.match(w[i + 1]) and all(ok(t) for t in w[i + 2:]):
            return " ".join(w[:i]), " ".join(w[i:])
    return body, ""


def heading_contamination(con):
    """Số điều trong CSDL có tiêu đề Chương/Mục dính ở cuối nội dung."""
    n = 0
    for (b,) in con.execute("SELECT body FROM articles"):
        if strip_trailing_headings(norm(b))[1]:
            n += 1
    return n


def _key(s):
    return re.sub(r"[\W_]+", "", unicodedata.normalize("NFC", s).casefold())


def _words(s):
    return re.findall(r"\S+", s)


def _diff(a, b, limit=6):
    wa, wb = _words(a), _words(b)
    sm = difflib.SequenceMatcher(None, wa, wb, autojunk=False)
    ops = [{"op": o, "db": " ".join(wa[i1:i2])[:300], "official": " ".join(wb[j1:j2])[:300]} for o, i1, i2, j1, j2 in sm.get_opcodes() if o != "equal"]
    return sm.ratio(), ops[:limit], len(ops)


def compare(con, doc_id, official_text, source_url, source_name=None, by=None):
    con.row_factory = sqlite3.Row
    d = con.execute("SELECT id, so_hieu FROM documents WHERE id=?", (doc_id,)).fetchone()
    if not d:
        raise ReconcileError("Không tìm thấy văn bản")
    if not is_official_url(source_url):
        raise ReconcileError("Cần đường dẫn tới nguồn chính thức (vbpl.vn, *.gov.vn, chinhphu.vn, quochoi.vn) của bản dùng để đối chiếu")
    text = official_text or ""
    if len(text.strip()) < MIN_CHARS:
        raise ReconcileError(f"Nội dung bản chính thức quá ngắn (tối thiểu {MIN_CHARS} ký tự)")
    if len(text) > 3_000_000:
        raise ReconcileError("Nội dung quá lớn")
    off = parse_official(text)
    if not off:
        raise ReconcileError("Không nhận ra điều nào trong bản chính thức (mỗi điều cần bắt đầu bằng dòng 'Điều N. Tiêu đề')")
    # Chỉ so các "Điều" thật. CSDL còn lưu mục phụ (vd. art_no='PL': phần sau chữ ký/phụ lục) – không thuộc phạm vi đối chiếu điều khoản.
    db = {r["art_no"]: r for r in con.execute("SELECT art_no, title, body FROM articles WHERE doc_id=? ORDER BY id", (doc_id,)) if re.fullmatch(r"\d+[a-zA-Z]?", r["art_no"] or "")}
    items, cnt = [], {"IDENTICAL": 0, "MINOR": 0, "DIFFERENT": 0, "MISSING_IN_DB": 0, "MISSING_IN_OFFICIAL": 0}
    for no in sorted(set(db) | set(off), key=lambda x: (int(re.match(r"\d+", x).group()) if re.match(r"\d+", x) else 10 ** 6, x)):
        if no not in off:
            st, sim, ops = "MISSING_IN_OFFICIAL", None, []
            items.append((no, st, sim, norm(db[no]["body"])[:300], "", "[]"))
        elif no not in db:
            st, sim = "MISSING_IN_DB", None
            items.append((no, st, sim, "", off[no][1][:300], "[]"))
        else:
            a, b = strip_trailing_headings(norm(db[no]["body"]))[0], off[no][1]
            if a == b:
                st, sim, ops = "IDENTICAL", 1.0, []
            else:
                sim, ops, n = _diff(a, b)
                # CHỈ coi là "khác nhỏ" khi hai bản khác nhau duy nhất ở dấu câu/viết hoa/khoảng trắng. Mọi khác biệt về chữ hoặc số
                # (kể cả một con số hay chữ "không") đều là KHÁC: trong văn bản pháp luật, 99,9% giống nhau vẫn có thể đổi nghĩa.
                st = "MINOR" if _key(a) == _key(b) else "DIFFERENT"
            items.append((no, st, round(sim, 4), a[:300], b[:300], json.dumps(ops, ensure_ascii=False)))
        cnt[st] += 1
    if cnt["DIFFERENT"] or cnt["MISSING_IN_DB"] or cnt["MISSING_IN_OFFICIAL"]:
        verdict = "KHAC_BIET"
    elif cnt["MINOR"]:
        verdict = "KHOP_GAN_DUNG"
    else:
        verdict = "KHOP_HOAN_TOAN"
    cur = con.execute("""INSERT INTO legal_reconcile_runs(doc_id,source_url,source_name,text_sha256,official_chars,n_official,n_db,n_identical,n_minor,n_different,n_missing_db,n_missing_official,verdict,by_user,created_at)
                         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                      (doc_id, source_url.strip(), source_name, hashlib.sha256(text.encode("utf-8")).hexdigest(), len(text), len(off), len(db), cnt["IDENTICAL"], cnt["MINOR"], cnt["DIFFERENT"],
                       cnt["MISSING_IN_DB"], cnt["MISSING_IN_OFFICIAL"], verdict, by, now_iso()))
    rid = cur.lastrowid
    con.executemany("INSERT INTO legal_reconcile_items(run_id,art_no,status,similarity,db_excerpt,official_excerpt,diff_json) VALUES(?,?,?,?,?,?,?)", [(rid, *i) for i in items])
    con.commit()
    return get_run(con, rid)


def get_run(con, run_id):
    con.row_factory = sqlite3.Row
    r = con.execute("SELECT * FROM legal_reconcile_runs WHERE id=?", (run_id,)).fetchone()
    if not r:
        raise ReconcileError("Không tìm thấy biên bản đối chiếu")
    out = dict(r)
    out["items"] = [{**dict(i), "diff": json.loads(i["diff_json"] or "[]")} for i in con.execute("SELECT * FROM legal_reconcile_items WHERE run_id=? ORDER BY id", (run_id,))]
    for i in out["items"]:
        i.pop("diff_json", None)
    out["note"] = "Biên bản này chỉ ghi nhận kết quả so sánh. Việc xác minh văn bản vẫn do người có thẩm quyền thực hiện." + (
        "" if r["verdict"] == "KHOP_HOAN_TOAN" else " Còn khác biệt hoặc thiếu điều: chưa đủ cơ sở để xác minh.")
    return out


def list_runs(con, doc_id=None, limit=50):
    con.row_factory = sqlite3.Row
    q = "SELECT r.*, d.so_hieu FROM legal_reconcile_runs r JOIN documents d ON d.id=r.doc_id " + ("WHERE r.doc_id=? " if doc_id else "") + "ORDER BY r.id DESC LIMIT ?"
    return [dict(r) for r in con.execute(q, ((doc_id, limit) if doc_id else (limit,)))]


def coverage(con):
    """Mỗi văn bản: đã có biên bản đối chiếu 'khớp hoàn toàn' chưa (mới nhất)."""
    con.row_factory = sqlite3.Row
    rows = con.execute("""SELECT d.id, d.so_hieu, d.title, d.verification_state,
        (SELECT verdict FROM legal_reconcile_runs r WHERE r.doc_id=d.id ORDER BY r.id DESC LIMIT 1) AS last_verdict,
        (SELECT created_at FROM legal_reconcile_runs r WHERE r.doc_id=d.id ORDER BY r.id DESC LIMIT 1) AS last_at FROM documents d ORDER BY d.so_hieu""").fetchall()
    return [dict(r) for r in rows]


# ---------------------------------------------------------------- Gợi ý ngày hiệu lực từ nguyên văn
DATE_RE = re.compile(r"(?:Luật|Nghị định|Thông tư(?: liên tịch)?|Nghị quyết|Quyết định|Pháp lệnh|Bộ luật)\s+này\s+(?:có\s+hiệu\s+lực(?:\s+thi\s+hành)?|có\s+hiệu\s+lực\s+kể)\s+(?:kể\s+)?từ\s+ngày\s+(\d{1,2})\s+tháng\s+(\d{1,2})\s+năm\s+(\d{4})", re.I)
DATE_RE2 = re.compile(r"(?:Luật|Nghị định|Thông tư(?: liên tịch)?|Nghị quyết|Quyết định|Pháp lệnh|Bộ luật)\s+này\s+có\s+hiệu\s+lực(?:\s+thi\s+hành)?\s+(?:kể\s+)?từ\s+ngày\s+(\d{1,2})/(\d{1,2})/(\d{4})", re.I)


def suggest_dates(con, doc_id=None):
    """Tìm câu '... này có hiệu lực thi hành từ ngày D tháng M năm Y' trong chính văn bản. Chỉ TẠO GỢI Ý (chờ duyệt); không sửa dữ liệu văn bản."""
    con.row_factory = sqlite3.Row
    q = "SELECT id, issued_date FROM documents WHERE (effective_date IS NULL OR effective_date='')" + (" AND id=?" if doc_id else "")
    docs = con.execute(q, ((doc_id,) if doc_id else ())).fetchall()
    n_new = 0
    for d in docs:
        for a in con.execute("SELECT art_no, body FROM articles WHERE doc_id=?", (d["id"],)):
            body = norm(a["body"])
            for rx in (DATE_RE, DATE_RE2):
                for m in rx.finditer(body):
                    day, mon, yr = (int(x) for x in m.groups())
                    iso = f"{yr:04d}-{mon:02d}-{day:02d}"
                    if not parse_date(iso):
                        continue
                    ev = body[max(0, m.start() - 40): m.end() + 80]
                    cur = con.execute("INSERT OR IGNORE INTO legal_date_suggestions(doc_id,kind,date,art_no,evidence,created_at) VALUES(?,?,?,?,?,?)", (d["id"], "effective", iso, a["art_no"], ev, now_iso()))
                    n_new += cur.rowcount
    con.commit()
    return n_new


def list_suggestions(con, state="pending"):
    con.row_factory = sqlite3.Row
    return [dict(r) for r in con.execute("""SELECT s.*, d.so_hieu, d.issued_date FROM legal_date_suggestions s JOIN documents d ON d.id=s.doc_id WHERE s.state=? ORDER BY d.so_hieu, s.date""", (state,))]


def decide_suggestion(con, sid, accept, by, note):
    con.row_factory = sqlite3.Row
    s = con.execute("SELECT s.*, d.effective_date, d.issued_date FROM legal_date_suggestions s JOIN documents d ON d.id=s.doc_id WHERE s.id=?", (sid,)).fetchone()
    if not s:
        raise ReconcileError("Không tìm thấy gợi ý")
    if s["state"] != "pending":
        raise ReconcileError("Gợi ý đã được xử lý")
    if not (note or "").strip():
        raise ReconcileError("Bắt buộc ghi chú (đã xem nguyên văn/nguồn nào)")
    if accept:
        if s["effective_date"]:
            raise ReconcileError("Văn bản đã có ngày hiệu lực; không ghi đè")
        if s["issued_date"] and s["date"] < s["issued_date"]:
            raise ReconcileError("Ngày hiệu lực sớm hơn ngày ban hành: cần kiểm tra lại")
        others = con.execute("SELECT date FROM legal_date_suggestions WHERE doc_id=? AND kind='effective' AND state='accepted'", (s["doc_id"],)).fetchone()
        if others:
            raise ReconcileError("Văn bản này đã chấp nhận một ngày hiệu lực khác")
        con.execute("UPDATE documents SET effective_date=?, legal_note=COALESCE(legal_note||char(10),'')||? WHERE id=?",
                    (s["date"], f"Ngày hiệu lực {s['date']} lấy từ nguyên văn Điều {s['art_no']} (duyệt bởi {by}: {note.strip()})", s["doc_id"]))
    con.execute("UPDATE legal_date_suggestions SET state=?, decided_by=?, decided_at=?, note=? WHERE id=?", ("accepted" if accept else "rejected", by, now_iso(), note.strip(), sid))
    con.commit()
