# -*- coding: utf-8 -*-
"""Danh mục mẫu biểu SUY RA từ nguyên văn văn bản pháp luật trong CSDL ("Mẫu số 01/GTGT"…). Chỉ là danh mục viện dẫn: chưa phải cấu trúc mẫu."""
import re
import sqlite3

from ..legal_core.constants import now_iso

CODE_RE = re.compile(r"[Mm]ẫu\s+số\s*:?\s*(\d{1,3}(?:[/\-][A-ZĐ][A-ZĐ0-9]*(?:[/\-][A-ZĐ0-9]+)*)+)")


def scan(con):
    con.row_factory = sqlite3.Row
    n = 0
    for a in con.execute("SELECT a.doc_id, a.art_no, a.body FROM articles a"):
        body = re.sub(r"\s+", " ", a["body"] or "")
        found = {}
        for m in CODE_RE.finditer(body):
            code = m.group(1).rstrip("-/").upper()
            if len(code) < 4:
                continue
            c, ev = found.get(code, (0, body[max(0, m.start() - 60): m.end() + 60]))
            found[code] = (c + 1, ev)
        for code, (c, ev) in found.items():
            cur = con.execute("INSERT OR REPLACE INTO form_catalog(code,doc_id,art_no,mentions,evidence,scanned_at) VALUES(?,?,?,?,?,?)", (code, a["doc_id"], a["art_no"], c, ev, now_iso()))
            n += cur.rowcount
    con.commit()
    return n


def listing(con, q=None, limit=500):
    con.row_factory = sqlite3.Row
    rows = con.execute("""SELECT c.code, count(DISTINCT c.doc_id) docs, sum(c.mentions) mentions, group_concat(DISTINCT d.so_hieu) so_hieu,
                          (SELECT count(*) FROM form_templates t WHERE t.code=c.code AND t.status='approved') templates
                          FROM form_catalog c JOIN documents d ON d.id=c.doc_id GROUP BY c.code ORDER BY mentions DESC, c.code""").fetchall()
    out = [dict(r) for r in rows if not q or q.upper() in r["code"]]
    return out[:limit]


def detail(con, code):
    con.row_factory = sqlite3.Row
    return [dict(r) for r in con.execute("""SELECT d.so_hieu, d.id doc_id, c.art_no, c.mentions, c.evidence FROM form_catalog c JOIN documents d ON d.id=c.doc_id WHERE c.code=? ORDER BY d.so_hieu, c.art_no""", (code,))]
