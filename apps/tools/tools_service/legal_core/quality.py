# -*- coding: utf-8 -*-
"""Data Quality Engine cho cơ sở dữ liệu pháp luật. Mỗi lần chạy: quét → ghi nhận lỗi (bền vững theo "dấu vân tay") →
lỗi biến mất tự chuyển 'resolved'; lỗi người dùng đã 'waived' (chấp nhận có lý do) vẫn được giữ.
Mức độ: critical (hỏng/mất dữ liệu) > error (sai chắc chắn) > warning (nghi ngờ, cần người xem) > info."""
import collections
import datetime
import hashlib
import json
import re
import sqlite3

from .constants import UNVERIFIED, is_official_url, norm_so_hieu, now_iso, parse_date
from .relations import parse_title

SEV_ORDER = {"critical": 0, "error": 1, "warning": 2, "info": 3}
CODES = {
    "LD-DB-INTEGRITY": "CSDL không toàn vẹn", "LD-DUP-SOHIEU": "Trùng số hiệu văn bản", "LD-DUP-TITLE": "Trùng tên văn bản",
    "LD-SOHIEU-FORMAT": "Số hiệu sai định dạng", "LD-SOHIEU-TITLE": "Số hiệu không khớp tiêu đề", "LD-KIND-MISMATCH": "Loại văn bản không khớp số hiệu",
    "LD-DATE-INVALID": "Ngày không hợp lệ", "LD-DATE-MISSING-ISSUED": "Thiếu ngày ban hành", "LD-DATE-MISSING-EFFECTIVE": "Thiếu ngày hiệu lực",
    "LD-DATE-ORDER": "Thứ tự ngày bất thường", "LD-UNVERIFIED": "Văn bản chưa xác minh", "LD-SOURCE-MISSING": "Thiếu nguồn",
    "LD-SOURCE-UNOFFICIAL": "Nguồn không phải cơ quan nhà nước", "LD-VERIFIED-NO-SOURCE": "Đánh dấu đã xác minh nhưng không có nguồn chính thức",
    "LD-STATUS-CONFLICT": "Trạng thái mâu thuẫn với ngày", "LD-STATUS-REL-CONFLICT": "Trạng thái mâu thuẫn với quan hệ đã xác minh",
    "LD-EXPIRING": "Sắp hết hiệu lực", "LD-NO-ARTICLES": "Văn bản không có điều khoản", "LD-ART-GAP": "Thiếu điều trong dãy số điều",
    "LD-ART-DUP": "Trùng số điều", "LD-ART-EMPTY": "Điều có nội dung rỗng/quá ngắn", "LD-COVERAGE": "Nội dung các điều lệch so với toàn văn",
    "LD-APPENDIX-MISSING": "Có nhắc phụ lục/mẫu nhưng không có phụ lục", "LD-EXTRACT-ARTIFACT": "Lỗi trích xuất/ký tự lạ",
    "LD-PAGE-UNRELIABLE": "Số trang không đáng tin", "LD-CHUNK-ORPHAN": "Đoạn trích dẫn mồ côi", "LD-CHUNK-MISSING": "Điều không có đoạn tìm kiếm",
    "LD-FTS-MISMATCH": "Chỉ mục tìm kiếm lệch", "LD-QUOTE": "Đoạn trích không khớp nguyên văn điều", "LD-HASH-DRIFT": "Nguyên văn điều bị thay đổi so với mốc chốt",
    "LD-HASH-NEW": "Điều chưa có mốc chốt nguyên văn", "LD-REL-DANGLING": "Quan hệ trỏ tới văn bản không tồn tại", "LD-REL-SELF": "Quan hệ tự tham chiếu",
    "LD-REL-CYCLE": "Vòng lặp thay thế/bãi bỏ", "LD-REL-UNCONFIRMED": "Quan hệ gợi ý chờ xác nhận", "LD-REF-MISSING": "Văn bản được viện dẫn chưa có trong CSDL",
}
SO_RE = re.compile(r"^(\d{1,4}/\d{4}/[\w\-]+|\d{1,4}/VBHN-[\w\-]+)$", re.UNICODE)
KIND_BY_SUFFIX = [("UBTVQH", ("Nghị quyết", "Pháp lệnh")), ("NQ-CP", ("Nghị quyết",)), ("QH", ("Luật", "Nghị quyết", "Bộ luật")), ("NĐ-CP", ("Nghị định",)),
                  ("TT-", ("Thông tư",)), ("TTLT", ("Thông tư liên tịch", "Thông tư")), ("QĐ", ("Quyết định",))]


class Issue:
    __slots__ = ("code", "severity", "doc_id", "article_id", "message", "detail", "key")

    def __init__(self, code, severity, message, doc_id=None, article_id=None, detail=None, key=""):
        self.code, self.severity, self.message, self.doc_id, self.article_id, self.detail, self.key = code, severity, message, doc_id, article_id, detail, key

    def fp(self):
        return hashlib.sha1(f"{self.code}|{self.doc_id}|{self.article_id}|{self.key}".encode()).hexdigest()


def _ws(s):
    return re.sub(r"\s+", " ", s or "").strip()


def _unheader(text):
    """Đoạn tìm kiếm có thể mở đầu bằng dòng tiêu đề 'Điều N. …' / 'Phụ lục …' do bộ tách thêm vào; bỏ dòng đó trước khi đối chiếu nguyên văn."""
    first, _, rest = (text or "").partition("\n")
    return rest if rest and re.match(r"^(Điều|PL|Phụ lục)", first) else (text or "")


def _numeric(art_no):
    m = re.match(r"^(\d+)", str(art_no or ""))
    return int(m.group(1)) if m else None


def check_db(con, today):
    r = con.execute("PRAGMA integrity_check").fetchone()[0]
    if r != "ok":
        yield Issue("LD-DB-INTEGRITY", "critical", f"PRAGMA integrity_check: {r}")
    for t, rowid, parent, fk in con.execute("PRAGMA foreign_key_check").fetchall()[:200]:
        yield Issue("LD-DB-INTEGRITY", "critical", f"Khóa ngoài hỏng: {t} → {parent}", detail=f"rowid={rowid}", key=f"{t}:{rowid}")


def check_documents(con, today):
    docs = con.execute("SELECT * FROM documents ORDER BY id").fetchall()
    by_so, by_title = collections.defaultdict(list), collections.defaultdict(list)
    for d in docs:
        by_so[norm_so_hieu(d["so_hieu"])].append(d["id"])
        by_title[_ws(re.sub(r"^.*? — ", "", d["title"] or "")).lower()].append(d["id"])
    for k, ids in by_so.items():
        if len(ids) > 1:
            for i in ids:
                yield Issue("LD-DUP-SOHIEU", "error", f"Số hiệu {k} xuất hiện {len(ids)} lần", i, detail=json.dumps(ids), key=k)
    for k, ids in by_title.items():
        if len(ids) > 1 and k:
            for i in ids:
                yield Issue("LD-DUP-TITLE", "info", "Cùng tên với văn bản khác (thường là luật/nghị định cũ và mới thay thế nhau): kiểm tra quan hệ Thay thế/Sửa đổi", i, detail=json.dumps(ids), key=k[:80])
    for d in docs:
        i, so = d["id"], d["so_hieu"] or ""
        if not SO_RE.match(norm_so_hieu(so)):
            yield Issue("LD-SOHIEU-FORMAT", "error", f"Số hiệu '{so}' không đúng định dạng số/năm/ký hiệu", i, key=so)
        if so and norm_so_hieu(so) not in norm_so_hieu(d["title"] or ""):
            yield Issue("LD-SOHIEU-TITLE", "warning", "Số hiệu không xuất hiện trong tiêu đề", i, key=so)
        up = norm_so_hieu(so)
        for suf, kinds in KIND_BY_SUFFIX:
            if up.endswith("/" + suf) or ("/" + suf) in up or up.endswith(suf):
                if d["kind"] not in kinds:
                    yield Issue("LD-KIND-MISMATCH", "warning", f"Số hiệu {so} thường thuộc loại {'/'.join(kinds)}, đang ghi '{d['kind']}'", i, key=so)
                break
        dates = {}
        for col in ("issued_date", "effective_date", "expiry_date"):
            v = d[col]
            if v:
                p = parse_date(v)
                if not p:
                    yield Issue("LD-DATE-INVALID", "error", f"{col}='{v}' không hợp lệ", i, key=col)
                dates[col] = p
        if not d["issued_date"]:
            yield Issue("LD-DATE-MISSING-ISSUED", "warning", "Thiếu ngày ban hành", i)
        if not d["effective_date"]:
            yield Issue("LD-DATE-MISSING-EFFECTIVE", "warning", "Thiếu ngày hiệu lực — không xác định được hiệu lực theo thời điểm", i)
        iss, eff, exp = dates.get("issued_date"), dates.get("effective_date"), dates.get("expiry_date")
        if iss and eff and eff < iss:
            yield Issue("LD-DATE-ORDER", "warning", f"Ngày hiệu lực {eff} trước ngày ban hành {iss}: có thể là quy định hồi tố hoặc nhập sai, cần đối chiếu văn bản gốc", i, key="eff<iss")
        if eff and exp and exp <= eff:
            yield Issue("LD-DATE-ORDER", "error", f"Ngày hết hiệu lực {exp} không sau ngày hiệu lực {eff}", i, key="exp<=eff")
        verified = d["verification_state"] == "VERIFIED"
        if d["status"] == UNVERIFIED or not verified:
            yield Issue("LD-UNVERIFIED", "warning", "Hiệu lực/nội dung chưa được đối chiếu với nguồn chính thức", i)
        src = (d["official_source_url"] or d["source_url"] or "").strip()
        if not src:
            yield Issue("LD-SOURCE-MISSING", "error", "Không có đường dẫn nguồn", i)
        elif not is_official_url(d["official_source_url"] or ""):
            yield Issue("LD-SOURCE-UNOFFICIAL", "warning", "Nguồn hiện tại không phải cơ quan nhà nước", i, detail=(d["source_url"] or "")[:200], key=(d["source_url"] or "")[:60])
        if (verified or d["status"] != UNVERIFIED) and not is_official_url(d["official_source_url"] or ""):
            yield Issue("LD-VERIFIED-NO-SOURCE", "critical", "Đã đánh dấu xác minh/đã có trạng thái hiệu lực nhưng không có nguồn chính thức được ghi nhận", i)
        if d["status"] == "Còn hiệu lực" and exp and exp < today:
            yield Issue("LD-STATUS-CONFLICT", "error", f"Trạng thái 'Còn hiệu lực' nhưng đã hết hiệu lực từ {exp}", i, key="active-expired")
        if d["status"] == "Còn hiệu lực" and eff and eff > today:
            yield Issue("LD-STATUS-CONFLICT", "error", f"Trạng thái 'Còn hiệu lực' nhưng chỉ có hiệu lực từ {eff}", i, key="active-future")
        if d["status"] == "Chưa có hiệu lực" and eff and eff <= today:
            yield Issue("LD-STATUS-CONFLICT", "error", f"Trạng thái 'Chưa có hiệu lực' nhưng đã tới ngày hiệu lực {eff}", i, key="notyet-past")
        if exp and today <= exp <= today + datetime.timedelta(days=90):
            yield Issue("LD-EXPIRING", "warning", f"Sẽ hết hiệu lực ngày {exp}", i, key=str(exp))


def check_articles(con, today):
    arts = collections.defaultdict(list)
    for a in con.execute("SELECT id, doc_id, art_no, body FROM articles ORDER BY id"):
        arts[a["doc_id"]].append(a)
    pages_same = 0
    total_docs = 0
    for d in con.execute("SELECT id, so_hieu, full_text, page_start, page_end FROM documents ORDER BY id"):
        total_docs += 1
        L = arts.get(d["id"], [])
        if not L:
            yield Issue("LD-NO-ARTICLES", "error", "Văn bản không có điều khoản nào", d["id"])
            continue
        nums = [n for n in (_numeric(a["art_no"]) for a in L if not str(a["art_no"] or "").upper().startswith("PL")) if n is not None]
        if nums:
            cnt = collections.Counter(nums)
            miss = sorted(set(range(1, max(nums) + 1)) - set(nums))
            if miss:
                yield Issue("LD-ART-GAP", "error", f"Thiếu điều: {', '.join(map(str, miss[:15]))}{'…' if len(miss) > 15 else ''}", d["id"], detail=json.dumps(miss), key=str(miss[:50]))
            dup = [n for n, k in cnt.items() if k > 1]
            if dup:
                yield Issue("LD-ART-DUP", "error", f"Trùng số điều: {', '.join(map(str, dup[:15]))}", d["id"], detail=json.dumps(dup), key=str(sorted(dup)[:50]))
        for a in L:
            if len(_ws(a["body"])) < 20:
                yield Issue("LD-ART-EMPTY", "warning", f"Điều {a['art_no']} có nội dung rỗng/quá ngắn ({len(_ws(a['body']))} ký tự)", d["id"], a["id"])
            b = a["body"] or ""
            bad = []
            if "�" in b:
                bad.append("ký tự thay thế U+FFFD")
            if re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f-]", b):
                bad.append("ký tự điều khiển/vùng riêng")
            if re.search(r"Ã[\x80-\xbf¡-¿]|á»|Ä[\x80-\xbf]", b):
                bad.append("nghi lỗi mã hóa (mojibake)")
            if bad:
                yield Issue("LD-EXTRACT-ARTIFACT", "warning", f"Điều {a['art_no']}: {', '.join(bad)}", d["id"], a["id"], key=",".join(bad))
        ft = len(_ws(d["full_text"]))
        sb = sum(len(_ws(a["body"])) for a in L)
        if ft and not (0.6 <= sb / ft <= 1.5):
            yield Issue("LD-COVERAGE", "warning", f"Tổng nội dung các điều ({sb} ký tự) lệch nhiều so với toàn văn ({ft} ký tự): có thể mất/thừa nội dung khi tách điều",
                        d["id"], detail=json.dumps({"articles_chars": sb, "fulltext_chars": ft}), key=f"{sb}/{ft}")
        has_pl = any(str(a["art_no"] or "").upper().startswith("PL") for a in L)
        if not has_pl and re.search(r"\bPhụ lục\b|\bMẫu số\b", d["full_text"] or "", re.IGNORECASE):
            yield Issue("LD-APPENDIX-MISSING", "warning", "Nội dung nhắc tới phụ lục/mẫu biểu nhưng CSDL không có phụ lục nào của văn bản này", d["id"])
        if d["page_start"] == d["page_end"] == 1 and len(L) > 3:
            pages_same += 1
    if total_docs and pages_same >= max(3, int(total_docs * 0.8)):
        yield Issue("LD-PAGE-UNRELIABLE", "warning", f"{pages_same}/{total_docs} văn bản có số trang = 1: số trang trong trích dẫn không đáng tin, đừng dùng làm căn cứ", key="global")


def check_search_index(con, today):
    n_orph = con.execute("SELECT count(*) FROM chunks WHERE article_id IS NOT NULL AND article_id NOT IN (SELECT id FROM articles)").fetchone()[0]
    if n_orph:
        yield Issue("LD-CHUNK-ORPHAN", "critical", f"{n_orph} đoạn tìm kiếm trỏ tới điều không tồn tại", key="orph")
    n_c = con.execute("SELECT count(*) FROM chunks").fetchone()[0]
    try:
        n_f = con.execute("SELECT count(*) FROM chunks_fts").fetchone()[0]
        if n_f != n_c:
            yield Issue("LD-FTS-MISMATCH", "error", f"Chỉ mục tìm kiếm có {n_f} dòng nhưng có {n_c} đoạn", key="fts")
    except sqlite3.OperationalError as e:
        yield Issue("LD-FTS-MISMATCH", "error", f"Không đọc được chỉ mục tìm kiếm: {e}", key="fts-err")
    for r in con.execute("SELECT a.id, a.doc_id, a.art_no FROM articles a WHERE a.id NOT IN (SELECT article_id FROM chunks WHERE article_id IS NOT NULL)").fetchall():
        yield Issue("LD-CHUNK-MISSING", "error", f"Điều {r['art_no']} không có đoạn nào trong chỉ mục tìm kiếm (không thể tìm thấy/trích dẫn)", r["doc_id"], r["id"])
    # đoạn trích dẫn phải là một phần NGUYÊN VĂN của điều
    bodies = {a["id"]: _ws(a["body"]) for a in con.execute("SELECT id, body FROM articles")}
    bad = collections.defaultdict(list)
    for c in con.execute("SELECT id, doc_id, article_id, text FROM chunks WHERE article_id IS NOT NULL"):
        b = bodies.get(c["article_id"])
        if b is not None and _ws(_unheader(c["text"])) not in b:
            bad[(c["doc_id"], c["article_id"])].append(c["id"])
    for (doc, art), ids in bad.items():
        yield Issue("LD-QUOTE", "error", f"{len(ids)} đoạn trích dẫn không khớp nguyên văn điều", doc, art, detail=json.dumps(ids[:20]), key=str(len(ids)))


def check_integrity_hash(con, today):
    base = {r[0]: r[1] for r in con.execute("SELECT article_id, sha256 FROM legal_article_baseline")}
    for a in con.execute("SELECT id, doc_id, art_no, body FROM articles"):
        h = base.get(a["id"])
        if h is None:
            yield Issue("LD-HASH-NEW", "warning", f"Điều {a['art_no']} chưa có mốc chốt nguyên văn", a["doc_id"], a["id"])
        elif h != hashlib.sha256((a["body"] or "").encode("utf-8")).hexdigest():
            yield Issue("LD-HASH-DRIFT", "critical", f"Nguyên văn Điều {a['art_no']} đã thay đổi so với mốc chốt ban đầu", a["doc_id"], a["id"])


def check_relations(con, today):
    ids = {r[0] for r in con.execute("SELECT id FROM documents")}
    uncon = collections.Counter()
    graph = collections.defaultdict(set)
    for r in con.execute("SELECT * FROM document_relationships"):
        if r["from_doc"] not in ids or r["to_doc"] not in ids:
            yield Issue("LD-REL-DANGLING", "critical", f"Quan hệ #{r['id']} trỏ tới văn bản không tồn tại", r["from_doc"], key=str(r["id"]))
            continue
        if r["from_doc"] == r["to_doc"]:
            yield Issue("LD-REL-SELF", "error", f"Quan hệ #{r['id']} tự tham chiếu", r["from_doc"], key=str(r["id"]))
        if r["verified"] and r["rel_type"] in ("Thay thế", "Bãi bỏ") and not (r["article_ref"] or "").strip():
            graph[r["from_doc"]].add(r["to_doc"])
            st = con.execute("SELECT status FROM documents WHERE id=?", (r["to_doc"],)).fetchone()[0]
            if st == "Còn hiệu lực":
                yield Issue("LD-STATUS-REL-CONFLICT", "warning", f"Đã có quan hệ '{r['rel_type']}' được xác minh nhưng trạng thái vẫn là 'Còn hiệu lực'", r["to_doc"], key=str(r["id"]))
        if not r["verified"]:
            uncon[r["to_doc"]] += 1
    for doc, n in uncon.items():
        yield Issue("LD-REL-UNCONFIRMED", "info", f"{n} quan hệ gợi ý/chưa xác nhận liên quan văn bản này", doc, key="n")
    seen, stack = set(), set()

    def dfs(u):
        seen.add(u); stack.add(u)
        for v in graph[u]:
            if v in stack:
                return True
            if v not in seen and dfs(v):
                return True
        stack.discard(u)
        return False
    for u in list(graph):
        if u not in seen and dfs(u):
            yield Issue("LD-REL-CYCLE", "error", "Phát hiện vòng lặp thay thế/bãi bỏ giữa các văn bản", u, key="cycle")
            break


def check_references(con, today):
    known = {norm_so_hieu(r["so_hieu"]) for r in con.execute("SELECT so_hieu FROM documents")}
    for d in con.execute("SELECT id, so_hieu, title FROM documents ORDER BY id"):
        miss = {}
        for c in parse_title(d["so_hieu"], d["title"]):
            for ref in (c["target_so"], c["source_so"]):
                if ref not in known:
                    miss[ref] = c["rel_type"]
        for ref, rel in miss.items():
            yield Issue("LD-REF-MISSING", "info", f"Tiêu đề viện dẫn văn bản {ref} ({rel}) nhưng CSDL chưa có văn bản này", d["id"], detail=ref, key=ref)


CHECKS = [check_db, check_documents, check_articles, check_search_index, check_integrity_hash, check_relations, check_references]


def run(con, triggered_by="system", today=None):
    """Chạy toàn bộ kiểm tra, cập nhật bảng legal_dq_issues, trả về tóm tắt."""
    con.row_factory = sqlite3.Row
    today = today or datetime.date.today()
    started = now_iso()
    run_id = con.execute("INSERT INTO legal_dq_runs(started_at, triggered_by) VALUES(?,?)", (started, triggered_by)).lastrowid
    seen = set()
    for chk in CHECKS:
        for it in chk(con, today):
            fp = it.fp()
            seen.add(fp)
            row = con.execute("SELECT id, state FROM legal_dq_issues WHERE fingerprint=?", (fp,)).fetchone()
            if row:
                st = "open" if row["state"] == "resolved" else row["state"]      # lỗi tái phát → mở lại; waived giữ nguyên
                con.execute("""UPDATE legal_dq_issues SET severity=?, message=?, detail=?, last_seen_run=?, state=?, resolved_at=CASE WHEN ?='open' THEN NULL ELSE resolved_at END
                               WHERE id=?""", (it.severity, it.message, it.detail, run_id, st, st, row["id"]))
            else:
                con.execute("""INSERT INTO legal_dq_issues(fingerprint,code,severity,doc_id,article_id,message,detail,state,first_seen_run,last_seen_run,first_seen_at)
                               VALUES(?,?,?,?,?,?,?,'open',?,?,?)""", (fp, it.code, it.severity, it.doc_id, it.article_id, it.message, it.detail, run_id, run_id, started))
    for r in con.execute("SELECT id, fingerprint FROM legal_dq_issues WHERE state='open'").fetchall():
        if r["fingerprint"] not in seen:
            con.execute("UPDATE legal_dq_issues SET state='resolved', resolved_at=?, resolved_by='auto' WHERE id=?", (now_iso(), r["id"]))
    summary = summarize(con)
    summary["run_id"] = run_id
    con.execute("UPDATE legal_dq_runs SET finished_at=?, summary=? WHERE id=?", (now_iso(), json.dumps(summary, ensure_ascii=False), run_id))
    con.commit()
    return summary


def summarize(con):
    con.row_factory = sqlite3.Row
    sev = {k: 0 for k in SEV_ORDER}
    by_code = collections.defaultdict(lambda: {"count": 0, "severity": None})
    for r in con.execute("SELECT code, severity, count(*) n FROM legal_dq_issues WHERE state='open' GROUP BY code, severity"):
        sev[r["severity"]] += r["n"]
        by_code[r["code"]]["count"] += r["n"]
        by_code[r["code"]]["severity"] = r["severity"]
    docs_total = con.execute("SELECT count(*) FROM documents").fetchone()[0]
    docs_clean = con.execute("""SELECT count(*) FROM documents d WHERE NOT EXISTS (SELECT 1 FROM legal_dq_issues i WHERE i.doc_id=d.id AND i.state='open' AND i.severity IN ('critical','error','warning'))""").fetchone()[0]
    return {"open_by_severity": sev, "open_by_code": {k: {"title": CODES.get(k, k), **v} for k, v in sorted(by_code.items())},
            "waived": con.execute("SELECT count(*) FROM legal_dq_issues WHERE state='waived'").fetchone()[0],
            "docs_total": docs_total, "docs_without_issues": docs_clean,
            "docs_verified": con.execute("SELECT count(*) FROM documents WHERE verification_state='VERIFIED'").fetchone()[0]}


def list_issues(con, state="open", severity=None, code=None, doc_id=None, limit=200, offset=0):
    con.row_factory = sqlite3.Row
    sql, a = """SELECT i.*, d.so_hieu FROM legal_dq_issues i LEFT JOIN documents d ON d.id=i.doc_id WHERE 1=1""", []
    for col, v in (("i.state", state), ("i.severity", severity), ("i.code", code), ("i.doc_id", doc_id)):
        if v not in (None, ""):
            sql += f" AND {col}=?"; a.append(v)
    sql += " ORDER BY CASE i.severity WHEN 'critical' THEN 0 WHEN 'error' THEN 1 WHEN 'warning' THEN 2 ELSE 3 END, i.code, i.doc_id, i.id LIMIT ? OFFSET ?"
    return [dict(r) for r in con.execute(sql, a + [limit, offset])]


def set_issue_state(con, issue_id, state, by, note):
    if state not in ("open", "waived"):
        raise ValueError("Chỉ cho phép chuyển sang open hoặc waived")
    if state == "waived" and not (note or "").strip():
        raise ValueError("Bắt buộc ghi lý do khi chấp nhận lỗi")
    r = con.execute("SELECT severity FROM legal_dq_issues WHERE id=?", (issue_id,)).fetchone()
    if not r:
        raise ValueError("Không tìm thấy lỗi")
    if state == "waived" and r[0] == "critical":
        raise ValueError("Không được bỏ qua lỗi mức critical; hãy sửa dữ liệu")
    con.execute("UPDATE legal_dq_issues SET state=?, note=?, resolved_by=?, resolved_at=? WHERE id=?",
                (state, note, by if state == "waived" else None, now_iso() if state == "waived" else None, issue_id))
    con.commit()


def report_markdown(con):
    s = summarize(con)
    lines = ["# Báo cáo chất lượng dữ liệu pháp luật TaxAI", "", f"Lập lúc: {now_iso()}", "",
             f"* Tổng số văn bản: **{s['docs_total']}** — đã xác minh nguồn chính thức: **{s['docs_verified']}** — không có lỗi/cảnh báo nào: **{s['docs_without_issues']}**",
             "* Số lỗi đang mở: " + ", ".join(f"{k}: **{v}**" for k, v in s["open_by_severity"].items()), f"* Lỗi đã chấp nhận có lý do (waived): {s['waived']}", "",
             "## Tổng hợp theo loại lỗi", "", "| Mã | Mô tả | Mức | Số lượng |", "|---|---|---|---|"]
    for k, v in sorted(s["open_by_code"].items(), key=lambda kv: (SEV_ORDER[kv[1]["severity"]], kv[0])):
        lines.append(f"| {k} | {v['title']} | {v['severity']} | {v['count']} |")
    lines += ["", "## Chi tiết (critical, error)", ""]
    for i in list_issues(con, "open", limit=2000):
        if i["severity"] in ("critical", "error"):
            lines.append(f"* [{i['severity']}] {i['code']} — {i['so_hieu'] or 'toàn hệ thống'}: {i['message']}")
    unver = [i for i in list_issues(con, "open", code="LD-UNVERIFIED", limit=2000)]
    lines += ["", f"## Văn bản chưa xác minh ({len(unver)})", ""] + [f"* {i['so_hieu']}" for i in unver]
    miss = list_issues(con, "open", code="LD-REF-MISSING", limit=2000)
    lines += ["", f"## Văn bản được viện dẫn nhưng chưa có trong CSDL ({len(miss)})", ""] + [f"* {i['so_hieu']} viện dẫn {i['detail']}" for i in miss]
    return "\n".join(lines) + "\n"
