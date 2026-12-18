# -*- coding: utf-8 -*-
"""Gợi ý quan hệ giữa các văn bản từ CHÍNH TIÊU ĐỀ văn bản (vd. "Sửa đổi, bổ sung một số điều của Nghị định số 181/2025/NĐ-CP ...").
Chỉ nhận diện các số hiệu viết rõ trong tiêu đề; không đoán văn bản chỉ được nhắc theo tên. Mọi gợi ý: verified=0, basis='title-derived',
kèm trích đoạn tiêu đề làm bằng chứng; chỉ có hiệu lực pháp lý sau khi người có thẩm quyền xác nhận (review_relationship)."""
import re
import sqlite3

from .constants import norm_so_hieu, now_iso

REF = re.compile(r"(?<![\w/])(\d{1,4}/\d{4}/[\w\-]+|\d{1,4}/VBHN-[\w\-]+)", re.IGNORECASE | re.UNICODE)
LEAD_AMEND = re.compile(r"^\s*(sửa đổi,?\s*(bổ sung)?|bổ sung)", re.IGNORECASE)
LEAD_REPLACE = re.compile(r"^\s*thay thế", re.IGNORECASE)
LEAD_REPEAL = re.compile(r"^\s*bãi bỏ", re.IGNORECASE)
LEAD_GUIDE = re.compile(r"^\s*(hướng dẫn|quy định)", re.IGNORECASE)
BY_CLAUSE = re.compile(r"(đã được|được)\s+sửa đổi(,?\s*bổ sung)?(\s+một số điều)?\s+bởi", re.IGNORECASE)
APPENDIX = re.compile(r"(Phụ lục\s+[IVXLC\d]+[A-Za-z]?)\s+(?:ban hành\s+)?kèm theo\s*[^,;]{0,40}?\s*$", re.IGNORECASE)


def _title_body(title):
    return title.split(" — ", 1)[1] if " — " in title else title


def parse_title(so_hieu, title):
    """Trả về danh sách {target_so, rel_type, article_ref, evidence, source_so} (source_so = văn bản đứng làm chủ thể, mặc định chính văn bản)."""
    body = _title_body(title)
    own = norm_so_hieu(so_hieu)
    by = BY_CLAUSE.search(body)
    main_part = body[:by.start()] if by else body
    by_part = body[by.start():] if by else ""
    out, first_target = [], None
    if LEAD_REPLACE.match(main_part):
        rel_main = "Thay thế"
    elif LEAD_REPEAL.match(main_part):
        rel_main = "Bãi bỏ"
    elif LEAD_AMEND.match(main_part):
        rel_main = "Sửa đổi"
    elif LEAD_GUIDE.match(main_part):
        rel_main = "Hướng dẫn thi hành"
    else:
        rel_main = None
    for m in REF.finditer(main_part):
        ref = norm_so_hieu(m.group(1))
        if ref == own:
            continue
        pre = main_part[max(0, m.start() - 60):m.start()].lower()
        rel = rel_main
        if rel_main == "Hướng dẫn thi hành" and re.search(r"\btheo\s+(nghị quyết|nghị định|luật|thông tư)[^,;]*$", pre):
            rel = "Viện dẫn"
        if rel is None:
            rel = "Viện dẫn"
        aref = ""
        ap = APPENDIX.search(main_part[:m.start()])
        if ap and rel in ("Thay thế", "Bãi bỏ", "Sửa đổi", "Bổ sung"):
            aref = ap.group(1)
        out.append({"target_so": ref, "rel_type": rel, "article_ref": aref, "source_so": own,
                    "evidence": main_part[max(0, m.start() - 80):m.end() + 40].strip()})
        if first_target is None and rel in ("Sửa đổi", "Bổ sung", "Thay thế", "Bãi bỏ", "Hướng dẫn thi hành"):
            first_target = ref
    # "... Nghị định số A ... được sửa đổi, bổ sung bởi Nghị định số B và C" → B, C sửa đổi A
    if by_part and first_target:
        for m in REF.finditer(by_part):
            ref = norm_so_hieu(m.group(1))
            if ref in (own, first_target):
                continue
            out.append({"target_so": first_target, "rel_type": "Sửa đổi", "article_ref": "", "source_so": ref,
                        "evidence": ("… " + by_part[max(0, m.start() - 60):m.end() + 30]).strip()})
    return out


def derive(con, by="system"):
    """Tạo gợi ý quan hệ (idempotent). Trả về {created, existing, rejected_skipped, unresolved:[{doc_id,ref,...}]}."""
    con.row_factory = sqlite3.Row
    ids = {norm_so_hieu(r["so_hieu"]): r["id"] for r in con.execute("SELECT id, so_hieu FROM documents")}
    created = existing = skipped = 0
    unresolved = []
    for d in con.execute("SELECT id, so_hieu, title FROM documents ORDER BY id").fetchall():
        for c in parse_title(d["so_hieu"], d["title"]):
            src, tgt = ids.get(c["source_so"]), ids.get(c["target_so"])
            if tgt is None or src is None:
                missing = c["target_so"] if tgt is None else c["source_so"]
                unresolved.append({"doc_id": d["id"], "so_hieu": d["so_hieu"], "ref": missing, "rel_type": c["rel_type"], "evidence": c["evidence"]})
                continue
            if src == tgt:
                continue
            if con.execute("SELECT 1 FROM legal_relationship_rejections WHERE from_doc=? AND to_doc=? AND rel_type=? AND article_ref=?",
                           (src, tgt, c["rel_type"], c["article_ref"])).fetchone():
                skipped += 1
                continue
            if con.execute("SELECT 1 FROM document_relationships WHERE from_doc=? AND to_doc=? AND rel_type=? AND coalesce(article_ref,'')=?",
                           (src, tgt, c["rel_type"], c["article_ref"])).fetchone():
                existing += 1
                continue
            con.execute("""INSERT INTO document_relationships(from_doc,to_doc,rel_type,note,created_by,created_at,verified,basis,evidence,article_ref)
                           VALUES(?,?,?,?,?,?,0,'title-derived',?,?)""",
                        (src, tgt, c["rel_type"], "Gợi ý từ tiêu đề văn bản — chưa xác minh", by, now_iso(), c["evidence"], c["article_ref"] or None))
            created += 1
    con.commit()
    return {"created": created, "existing": existing, "rejected_skipped": skipped, "unresolved": unresolved}


def review_relationship(con, rel_id, decision, by, note=None):
    """accept → verified=1 (ghi người xác nhận). reject → chuyển sang bảng từ chối (giữ lịch sử, lần derive sau không gợi ý lại)."""
    con.row_factory = sqlite3.Row
    r = con.execute("SELECT * FROM document_relationships WHERE id=?", (rel_id,)).fetchone()
    if not r:
        raise ValueError("Không tìm thấy quan hệ")
    if decision == "accept":
        con.execute("UPDATE document_relationships SET verified=1, verified_by=?, verified_at=?, note=coalesce(?, note) WHERE id=?", (by, now_iso(), note, rel_id))
    elif decision == "reject":
        con.execute("""INSERT OR IGNORE INTO legal_relationship_rejections(from_doc,to_doc,rel_type,article_ref,evidence,rejected_by,rejected_at,note)
                       VALUES(?,?,?,?,?,?,?,?)""", (r["from_doc"], r["to_doc"], r["rel_type"], r["article_ref"] or "", r["evidence"], by, now_iso(), note))
        con.execute("DELETE FROM document_relationships WHERE id=?", (rel_id,))
    else:
        raise ValueError("decision phải là accept hoặc reject")
    con.commit()
