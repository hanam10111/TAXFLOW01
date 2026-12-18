# -*- coding: utf-8 -*-
"""Phục vụ người học: chọn câu, ẩn đáp án, chấm điểm phía máy chủ, bài kiểm tra, thống kê điểm yếu."""
import datetime
import json
import random
import sqlite3

from ..legal_core.constants import now_iso
from . import bank, gen

LEARNER_KINDS = ("mcq", "multi", "cloze", "calc", "journal", "essay")
EXAM_KINDS = ("mcq", "multi", "cloze", "calc", "journal")        # tự luận không chấm tự động → không đưa vào bài kiểm tra tính điểm
WEAK_MIN_ATTEMPTS, WEAK_ACCURACY = 3, 0.6


def public(q, tr, rng=None, hide_basis=False):
    rng = rng or random.Random()
    d = {"id": q["id"], "kind": q["kind"], "kind_name": bank.KIND_NAMES[q["kind"]], "topic": q["topic"], "level": q["level"], "stem": q["stem"],
         "trust": tr, "source": q["source"]}
    if q["kind"] in ("mcq", "multi"):
        idx = list(range(len(q["options"])))
        rng.shuffle(idx)
        d["options"] = [{"i": i, "text": q["options"][i]} for i in idx]
    if q["kind"] == "calc":
        d["unit"] = (q["answer"] or {}).get("unit", "đồng")
    return d


def _candidates(con, uid, topic, kind, level, topics_in, limit):
    con.row_factory = sqlite3.Row
    sql = """SELECT q.*, (SELECT max(score) FROM ac_attempts a WHERE a.user_id=? AND a.question_id=q.id) best,
                    (SELECT count(*) FROM ac_attempts a WHERE a.user_id=? AND a.question_id=q.id) tries
             FROM ac_questions q WHERE q.status='approved'"""
    args = [uid, uid]
    if topic:
        sql += " AND q.topic=?"
        args.append(topic)
    if topics_in:
        sql += " AND q.topic IN (%s)" % ",".join("?" * len(topics_in))
        args += list(topics_in)
    if kind:
        sql += " AND q.kind=?"
        args.append(kind)
    if level:
        sql += " AND q.level=?"
        args.append(level)
    sql += " ORDER BY (best IS NOT NULL AND best>=1) ASC, tries ASC, random() LIMIT ?"
    return [bank.decode(r) | {"best": r["best"], "tries": r["tries"]} for r in con.execute(sql, (*args, limit))]


def pick(con, uid, n=10, topic=None, kind=None, level=None, include_reference=False, weak=False, as_of=None, kinds=None, rng=None):
    """Chọn câu phục vụ người học: chỉ câu đã duyệt, độ tin cậy ≠ bị chặn, và (mặc định) chỉ câu 'đã xác minh'."""
    rng = rng or random.Random()
    topics_in = None
    if weak:
        topics_in = [t["topic"] for t in weak_topics(con, uid)] or None
        if topics_in is None:
            return [], "Chưa xác định được chủ đề yếu (cần làm ít nhất %d câu mỗi chủ đề)." % WEAK_MIN_ATTEMPTS
    if kind in (None, "calc") and include_reference and not weak:
        have = con.execute("SELECT count(*) FROM ac_questions WHERE status='approved' AND kind='calc'" + (" AND topic=?" if topic else ""), ((topic,) if topic else ())).fetchone()[0]
        if have < n * 3 and (not topic or topic in gen.TOPIC.values()):
            fid = next((f for f, t in gen.TOPIC.items() if t == topic), None)
            gen.gen_calc(con, fid, n=max(3, n), rng=rng)           # bài tính thuế sinh vô hạn từ Calculation Engine
    cache, out, hidden = {}, [], 0
    for q in _candidates(con, uid, topic, kind, level, topics_in, n * 6):
        if kinds and q["kind"] not in kinds:
            continue
        tr = bank.trust(con, q, as_of, cache)
        if tr["level"] == "blocked" or (tr["level"] == "reference" and not include_reference):
            hidden += 1
            continue
        out.append((q, tr))
        if len(out) >= n:
            break
    note = None
    if not out:
        note = ("Chưa có câu hỏi phù hợp. " + ("Có %d câu nhưng nguồn/công thức chưa xác minh – bỏ chọn «chỉ nội dung đã xác minh» để luyện ở chế độ tham khảo." % hidden if hidden else ""))
    return [public(q, tr, rng) for q, tr in out], note


def weak_topics(con, uid):
    con.row_factory = sqlite3.Row
    rows = con.execute("""SELECT q.topic, count(*) n, avg(a.score) acc FROM ac_attempts a JOIN ac_questions q ON q.id=a.question_id
                          WHERE a.user_id=? AND a.graded_by='auto' AND q.topic IS NOT NULL GROUP BY q.topic HAVING count(*)>=? AND avg(a.score)<? ORDER BY acc""",
                       (uid, WEAK_MIN_ATTEMPTS, WEAK_ACCURACY)).fetchall()
    return [{"topic": r["topic"], "attempts": r["n"], "accuracy": round(r["acc"], 3)} for r in rows]


def answer(con, uid, qid, ans, exam_id=None, ms=None, self_score=None, as_of=None):
    q = bank.row(con, qid)
    if not q or q["status"] != "approved":
        raise bank.AcademyError("Không tìm thấy câu hỏi.")
    tr = bank.trust(con, q, as_of)
    if tr["level"] == "blocked":
        raise bank.AcademyError("Câu hỏi này tạm ngừng sử dụng: " + "; ".join(tr["reasons"]))
    exam = None
    if exam_id:
        con.row_factory = sqlite3.Row
        exam = con.execute("SELECT * FROM ac_exams WHERE id=? AND user_id=?", (exam_id, uid)).fetchone()
        if not exam or exam["finished_at"]:
            raise bank.AcademyError("Bài kiểm tra không tồn tại hoặc đã nộp.")
        if qid not in json.loads(exam["qids_json"]):
            raise bank.AcademyError("Câu này không thuộc bài kiểm tra.")
        if con.execute("SELECT 1 FROM ac_attempts WHERE exam_id=? AND question_id=?", (exam_id, qid)).fetchone():
            raise bank.AcademyError("Bạn đã trả lời câu này trong bài kiểm tra (không được sửa).")
    score, reveal = bank.grade(q, ans)
    graded_by = "auto"
    if q["kind"] == "essay":
        if self_score is None:
            return {"needs_self_grade": True, "reveal": reveal, "explanation": q["explanation"], "kind": "essay"}
        try:
            score = min(1.0, max(0.0, float(self_score)))
        except (TypeError, ValueError):
            raise bank.AcademyError("Điểm tự đánh giá phải từ 0 đến 1.")
        graded_by = "self"
    con.execute("INSERT INTO ac_attempts(user_id,question_id,exam_id,answer_json,score,graded_by,trust,ms,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
                (uid, qid, exam_id, json.dumps(ans, ensure_ascii=False), score, graded_by, tr["level"], ms, now_iso()))
    con.commit()
    out = {"score": score, "correct": score >= 0.999, "graded_by": graded_by, "kind": q["kind"], "trust": tr}
    if not exam_id:                     # trong bài kiểm tra: chưa tiết lộ đáp án cho tới khi nộp bài
        out["reveal"] = reveal
        out["explanation"] = q["explanation"]
        out["basis"] = basis_view(con, q)
    return out


def basis_view(con, q):
    out = []
    for b in q["basis"]:
        body = bank.article_body(con, b["so_hieu"], b["art_no"]) or ""
        out.append({"so_hieu": b["so_hieu"], "art_no": b["art_no"], "excerpt": body[:600], "evidence": b.get("evidence")})
    return out


# ---------------- bài kiểm tra ----------------
def start_exam(con, uid, n=10, topic=None, include_reference=False, as_of=None, rng=None):
    qs, note = pick(con, uid, n=n, topic=topic, include_reference=include_reference, as_of=as_of, kinds=EXAM_KINDS, rng=rng)
    if not qs:
        raise bank.AcademyError(note or "Chưa có câu hỏi phù hợp để tạo bài kiểm tra.")
    cur = con.execute("INSERT INTO ac_exams(user_id,topic,qids_json,created_at,total) VALUES(?,?,?,?,?)", (uid, topic, json.dumps([q["id"] for q in qs]), now_iso(), len(qs)))
    con.commit()
    return {"exam_id": cur.lastrowid, "questions": qs, "total": len(qs)}


def finish_exam(con, uid, exam_id):
    con.row_factory = sqlite3.Row
    ex = con.execute("SELECT * FROM ac_exams WHERE id=? AND user_id=?", (exam_id, uid)).fetchone()
    if not ex:
        raise bank.AcademyError("Không tìm thấy bài kiểm tra.")
    qids = json.loads(ex["qids_json"])
    att = {r["question_id"]: r for r in con.execute("SELECT * FROM ac_attempts WHERE exam_id=?", (exam_id,))}
    review, total_score = [], 0.0
    for qid in qids:
        q = bank.row(con, qid)
        a = att.get(qid)
        sc = a["score"] if a else 0.0
        total_score += sc
        _, reveal = bank.grade(q, None)
        review.append({"id": qid, "stem": q["stem"], "kind": q["kind"], "answered": bool(a), "score": sc, "your_answer": json.loads(a["answer_json"]) if a else None,
                       "reveal": reveal, "explanation": q["explanation"], "basis": basis_view(con, q)})
    if not ex["finished_at"]:
        con.execute("UPDATE ac_exams SET finished_at=?, score=? WHERE id=?", (now_iso(), total_score, exam_id))
        con.commit()
    return {"exam_id": exam_id, "score": round(total_score, 2), "total": len(qids), "percent": round(100 * total_score / len(qids), 1) if qids else 0, "review": review,
            "already_finished": bool(ex["finished_at"])}


# ---------------- thống kê ----------------
def user_stats(con, uid):
    con.row_factory = sqlite3.Row
    one = lambda sql, a=(): con.execute(sql, a).fetchone()
    auto = one("SELECT count(*) n, coalesce(avg(score),0) acc FROM ac_attempts WHERE user_id=? AND graded_by='auto'", (uid,))
    selfg = one("SELECT count(*) n, coalesce(avg(score),0) acc FROM ac_attempts WHERE user_id=? AND graded_by='self'", (uid,))
    by_topic = [{"topic": r["topic"] or "Khác", "attempts": r["n"], "accuracy": round(r["acc"], 3)} for r in con.execute(
        """SELECT q.topic, count(*) n, avg(a.score) acc FROM ac_attempts a JOIN ac_questions q ON q.id=a.question_id WHERE a.user_id=? AND a.graded_by='auto' GROUP BY q.topic ORDER BY acc""", (uid,))]
    by_kind = [{"kind": r["kind"], "name": bank.KIND_NAMES[r["kind"]], "attempts": r["n"], "accuracy": round(r["acc"], 3)} for r in con.execute(
        """SELECT q.kind, count(*) n, avg(a.score) acc FROM ac_attempts a JOIN ac_questions q ON q.id=a.question_id WHERE a.user_id=? AND a.graded_by='auto' GROUP BY q.kind""", (uid,))]
    recent = [dict(r) for r in con.execute(
        """SELECT a.created_at, a.score, a.graded_by, a.trust, q.kind, substr(q.stem,1,110) stem FROM ac_attempts a JOIN ac_questions q ON q.id=a.question_id
           WHERE a.user_id=? ORDER BY a.id DESC LIMIT 15""", (uid,))]
    exams = [dict(r) for r in con.execute("SELECT id, topic, created_at, finished_at, score, total FROM ac_exams WHERE user_id=? AND finished_at IS NOT NULL ORDER BY id DESC LIMIT 10", (uid,))]
    days = sorted({r[0] for r in con.execute("SELECT substr(created_at,1,10) FROM ac_attempts WHERE user_id=?", (uid,))}, reverse=True)
    streak, d = 0, datetime.date.today()
    if days and days[0] == d.isoformat():
        pass
    elif days and days[0] == (d - datetime.timedelta(days=1)).isoformat():
        d -= datetime.timedelta(days=1)
    else:
        d = None
    while d and d.isoformat() in days:
        streak += 1
        d -= datetime.timedelta(days=1)
    return {"attempts": auto["n"], "accuracy": round(auto["acc"], 3), "self_graded": {"attempts": selfg["n"], "avg": round(selfg["acc"], 3)},
            "by_topic": by_topic, "by_kind": by_kind, "weak_topics": weak_topics(con, uid), "recent": recent, "exams": exams, "streak_days": streak,
            "note": "Chỉ tính các câu chấm tự động; tự luận do bạn tự đánh giá nên tách riêng."}
