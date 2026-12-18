# -*- coding: utf-8 -*-
"""API TaxAI Academy, gắn vào ứng dụng Flask của TaxAI."""
import datetime
import json
import os
import random
import sqlite3

from flask import jsonify, request

from ..legal_core import effect
from . import bank, gen, serve

JSON_ERR = "Dữ liệu gửi lên không hợp lệ"


def register(app, vendor, db_path, legacy_path=None):
    me, need, audit, db = vendor.me, vendor.need, vendor.audit, vendor.db

    def _login():
        u = me()
        return u, (None if u else (jsonify(error="Cần đăng nhập"), 401))

    def _con():
        c = db()
        c.row_factory = sqlite3.Row
        return c

    def _body():
        j = request.get_json(silent=True)
        return j if isinstance(j, dict) else {}

    def err(e, code=400):
        return jsonify(error=str(e)), code

    if legacy_path:
        with sqlite3.connect(db_path, timeout=30) as c:
            c.row_factory = sqlite3.Row
            bank.import_legacy(c, legacy_path)

    # ---------------- người học ----------------
    @app.get("/api/academy/overview")
    def ac_overview():
        u, bad = _login()
        if bad:
            return bad
        c = _con()
        cache, cnt = {}, {"verified": 0, "reference": 0, "blocked": 0}
        by_kind, by_topic = {}, {}
        for r in c.execute("SELECT * FROM ac_questions WHERE status='approved'"):
            q = bank.decode(r)
            tr = bank.trust(c, q, None, cache)
            cnt[tr["level"]] += 1
            if tr["level"] != "blocked":
                by_kind[q["kind"]] = by_kind.get(q["kind"], 0) + 1
                by_topic[q["topic"] or "Khác"] = by_topic.get(q["topic"] or "Khác", 0) + 1
        verified_docs = c.execute("SELECT count(*) FROM documents WHERE verification_state='VERIFIED'").fetchone()[0]
        total_docs = c.execute("SELECT count(*) FROM documents").fetchone()[0]
        pending = c.execute("SELECT count(*) FROM ac_questions WHERE status IN ('draft','review')").fetchone()[0]
        return jsonify(available=cnt, by_kind={bank.KIND_NAMES[k]: v for k, v in by_kind.items()}, by_topic=by_topic, kinds=bank.KIND_NAMES,
                       verified_docs=verified_docs, total_docs=total_docs, pending_review=pending if vendor.ROLES.index(u["role"]) >= 1 else None,
                       topics=sorted({t for t, _ in [(x[1], 0) for x in vendor.COURSES if x[1]]}),
                       note=("Chưa có văn bản nào được xác minh: các câu hỏi dựa trên văn bản/công thức chưa xác minh chỉ ở mức THAM KHẢO." if not verified_docs else None))

    @app.get("/api/academy/curriculum")
    def ac_curriculum():
        u, bad = _login()
        if bad:
            return bad
        c = _con()
        out = []
        for title, field in vendor.COURSES:
            if field:
                docs = c.execute("SELECT count(*) FROM documents WHERE fields LIKE ?", (f'%"{field}"%',)).fetchone()[0]
                arts = c.execute("SELECT count(DISTINCT a.id) FROM articles a JOIN documents d ON d.id=a.doc_id WHERE d.fields LIKE ?", (f'%"{field}"%',)).fetchone()[0]
                ver = c.execute("SELECT count(*) FROM documents WHERE fields LIKE ? AND verification_state='VERIFIED'", (f'%"{field}"%',)).fetchone()[0]
            else:
                docs = c.execute("SELECT count(*) FROM documents").fetchone()[0]
                arts = c.execute("SELECT count(*) FROM articles").fetchone()[0]
                ver = c.execute("SELECT count(*) FROM documents WHERE verification_state='VERIFIED'").fetchone()[0]
            qn = c.execute("SELECT count(*) FROM ac_questions WHERE status='approved'" + (" AND topic=?" if field else ""), ((field,) if field else ())).fetchone()[0]
            out.append({"title": title, "field": field, "documents": docs, "articles": arts, "verified_documents": ver, "questions": qn})
        return jsonify(courses=out, note="Giáo trình được xây trực tiếp từ nguyên văn văn bản pháp luật trong hệ thống (không có nội dung tự viết thêm). Nội dung giảng giải do chuyên viên soạn sẽ hiện ở đây khi được bổ sung và duyệt.")

    @app.get("/api/academy/course")
    def ac_course():
        u, bad = _login()
        if bad:
            return bad
        field = request.args.get("field")
        c = _con()
        sql = "SELECT id, so_hieu, title, kind, verification_state, effective_date FROM documents"
        args = []
        if field:
            sql += " WHERE fields LIKE ?"
            args.append(f'%"{field}"%')
        docs = []
        today = datetime.date.today().isoformat()
        for d in c.execute(sql + " ORDER BY seq", args).fetchall():
            try:
                ef = effect.resolve(c, d["id"], today)
                lab = ef["label"]
            except Exception:                         # noqa: BLE001
                lab = "Không xác định được"
            arts = [dict(a) for a in c.execute("SELECT id, art_no, title FROM articles WHERE doc_id=? AND art_no NOT LIKE 'PL%' ORDER BY id LIMIT 400", (d["id"],))]
            docs.append({"id": d["id"], "so_hieu": d["so_hieu"], "title": d["title"][:200], "kind": d["kind"], "verified": d["verification_state"] == "VERIFIED", "effect_label": lab, "articles": arts})
        return jsonify(field=field, documents=docs)

    @app.get("/api/academy/lesson/<int:aid>")
    def ac_lesson(aid):
        u, bad = _login()
        if bad:
            return bad
        c = _con()
        a = c.execute("SELECT a.id, a.art_no, a.title, a.body, a.doc_id, d.so_hieu, d.title doc_title, d.verification_state, d.source_url FROM articles a JOIN documents d ON d.id=a.doc_id WHERE a.id=?", (aid,)).fetchone()
        if not a:
            return err("Không tìm thấy điều khoản", 404)
        try:
            ef = effect.resolve(c, a["doc_id"], datetime.date.today().isoformat())
            eff = {"label": ef["label"], "state": ef["state"], "verified": ef["verified"], "warnings": ef["warnings"]}
        except Exception:                             # noqa: BLE001
            eff = {"label": "Không xác định được", "state": "KHONG_XAC_DINH", "verified": False, "warnings": []}
        qn = 0
        for r in c.execute("SELECT basis_json FROM ac_questions WHERE status='approved'"):
            if any(b.get("so_hieu") == a["so_hieu"] and str(b.get("art_no")) == str(a["art_no"]) for b in json.loads(r[0] or "[]")):
                qn += 1
        return jsonify(article={"id": a["id"], "art_no": a["art_no"], "title": a["title"], "body": a["body"]}, document={"id": a["doc_id"], "so_hieu": a["so_hieu"], "title": a["doc_title"],
                       "verified": a["verification_state"] == "VERIFIED"}, effect=eff, questions=qn)

    @app.post("/api/academy/practice")
    def ac_practice():
        u, bad = _login()
        if bad:
            return bad
        j = _body()
        try:
            n = max(1, min(30, int(j.get("n", 10))))
        except (TypeError, ValueError):
            return err(JSON_ERR)
        qs, note = serve.pick(_con(), u["id"], n=n, topic=j.get("topic") or None, kind=j.get("kind") or None, level=j.get("level") or None,
                              include_reference=bool(j.get("include_reference")), weak=bool(j.get("weak")))
        return jsonify(questions=qs, note=note)

    @app.post("/api/academy/answer")
    def ac_answer():
        u, bad = _login()
        if bad:
            return bad
        j = _body()
        try:
            return jsonify(serve.answer(_con(), u["id"], int(j.get("question_id")), j.get("answer"), exam_id=j.get("exam_id"), ms=j.get("ms"), self_score=j.get("self_score")))
        except (bank.AcademyError, TypeError, ValueError) as e:
            return err(e)

    @app.post("/api/academy/exams")
    def ac_exam_start():
        u, bad = _login()
        if bad:
            return bad
        j = _body()
        try:
            return jsonify(serve.start_exam(_con(), u["id"], n=max(1, min(30, int(j.get("n", 10)))), topic=j.get("topic") or None, include_reference=bool(j.get("include_reference"))))
        except (bank.AcademyError, TypeError, ValueError) as e:
            return err(e)

    @app.post("/api/academy/exams/<int:eid>/finish")
    def ac_exam_finish(eid):
        u, bad = _login()
        if bad:
            return bad
        try:
            return jsonify(serve.finish_exam(_con(), u["id"], eid))
        except bank.AcademyError as e:
            return err(e, 404)

    @app.get("/api/academy/stats")
    def ac_stats():
        u, bad = _login()
        if bad:
            return bad
        return jsonify(serve.user_stats(_con(), u["id"]))

    # ---------------- soạn / duyệt (legal_reviewer trở lên) ----------------
    def _qfull(c, qid):
        q = bank.row(c, qid)
        if not q:
            return None
        q["trust"] = bank.trust(c, q)
        q["basis_view"] = serve.basis_view(c, q)
        q["history"] = [dict(r) for r in c.execute("SELECT event, by_user, note, at FROM ac_reviews WHERE question_id=? ORDER BY id", (qid,))]
        q["problems"] = bank.validate(c, q)
        return q

    @app.get("/api/academy/admin/summary")
    @need("legal_reviewer")
    def ac_a_summary():
        c = _con()
        by_status = {r[0]: r[1] for r in c.execute("SELECT status, count(*) FROM ac_questions GROUP BY status")}
        by_source = {r[0]: r[1] for r in c.execute("SELECT source, count(*) FROM ac_questions GROUP BY source")}
        hard = [dict(r) for r in c.execute("""SELECT q.id, substr(q.stem,1,120) stem, q.kind, count(*) n, avg(a.score) acc FROM ac_attempts a JOIN ac_questions q ON q.id=a.question_id
                                              WHERE a.graded_by='auto' GROUP BY q.id HAVING count(*)>=5 AND avg(a.score)<0.3 ORDER BY acc LIMIT 20""")]
        return jsonify(by_status=by_status, by_source=by_source, flagged_hard=hard, four_eyes=not bank.self_approve_allowed(),
                       note="Câu có tỷ lệ đúng rất thấp (<30% sau ≥5 lượt) được nêu để chuyên viên kiểm tra lại đáp án.")

    @app.get("/api/academy/admin/questions")
    @need("legal_reviewer")
    def ac_a_list():
        c = _con()
        sql, args = "SELECT id, kind, topic, level, substr(stem,1,160) stem, source, status, author, reviewer, auto_check_json FROM ac_questions WHERE 1=1", []
        for k, col in (("status", "status"), ("kind", "kind"), ("source", "source"), ("topic", "topic")):
            if request.args.get(k):
                sql += f" AND {col}=?"
                args.append(request.args[k])
        if request.args.get("q"):
            sql += " AND stem LIKE ?"
            args.append("%" + request.args["q"] + "%")
        if request.args.get("problems") == "1":
            sql += " AND auto_check_json<>'[]'"
        try:
            lim, off = min(200, int(request.args.get("limit", 50))), max(0, int(request.args.get("offset", 0)))
        except ValueError:
            lim, off = 50, 0
        total = c.execute("SELECT count(*) FROM (" + sql + ")", args).fetchone()[0]
        rows = [dict(r) | {"problems": len(json.loads(r["auto_check_json"] or "[]"))} for r in c.execute(sql + " ORDER BY id DESC LIMIT ? OFFSET ?", (*args, lim, off))]
        for r in rows:
            r.pop("auto_check_json", None)
        return jsonify(total=total, items=rows)

    @app.get("/api/academy/admin/questions/<int:qid>")
    @need("legal_reviewer")
    def ac_a_get(qid):
        q = _qfull(_con(), qid)
        return jsonify(q) if q else err("Không tìm thấy", 404)

    @app.post("/api/academy/admin/questions")
    @need("legal_reviewer")
    def ac_a_create():
        j = _body()
        try:
            qid = bank.create(_con(), j, me()["email"])
        except bank.AcademyError as e:
            return err(e)
        audit("academy.create", f"ac_questions/{qid}")
        return jsonify(id=qid)

    @app.post("/api/academy/admin/questions/<int:qid>")
    @need("legal_reviewer")
    def ac_a_update(qid):
        try:
            bank.update(_con(), qid, _body(), me()["email"])
        except bank.AcademyError as e:
            return err(e)
        audit("academy.update", f"ac_questions/{qid}")
        return jsonify(ok=True)

    def _action(fn, qid, *a):
        try:
            fn(_con(), qid, me()["email"], *a)
        except bank.AcademyError as e:
            return err(e)
        audit("academy." + fn.__name__, f"ac_questions/{qid}", (a[0] if a and a[0] else "")[:200])
        return jsonify(ok=True)

    @app.post("/api/academy/admin/questions/<int:qid>/submit")
    @need("legal_reviewer")
    def ac_a_submit(qid):
        return _action(bank.submit, qid)

    @app.post("/api/academy/admin/questions/<int:qid>/approve")
    @need("legal_reviewer")
    def ac_a_approve(qid):
        return _action(bank.approve, qid, (_body().get("note") or "").strip() or None)

    @app.post("/api/academy/admin/questions/<int:qid>/reject")
    @need("legal_reviewer")
    def ac_a_reject(qid):
        return _action(bank.reject, qid, _body().get("note"))

    @app.post("/api/academy/admin/questions/<int:qid>/retire")
    @need("legal_reviewer")
    def ac_a_retire(qid):
        return _action(bank.retire, qid, _body().get("note"))

    @app.post("/api/academy/admin/bulk-approve")
    @need("legal_reviewer")
    def ac_a_bulk():
        j = _body()
        ids = j.get("ids")
        note = (j.get("note") or "").strip()
        if not isinstance(ids, list) or not ids or len(ids) > 50 or not all(isinstance(i, int) for i in ids):
            return err("Chọn từ 1 đến 50 câu.")
        if not note or j.get("confirm_read") is not True:
            return err("Bắt buộc ghi chú và xác nhận bạn ĐÃ ĐỌC từng câu cùng điều khoản căn cứ (confirm_read).")
        res = {}
        for i in ids:
            try:
                bank.approve(_con(), i, me()["email"], note)
                res[str(i)] = "ok"
            except bank.AcademyError as e:
                res[str(i)] = str(e)
        audit("academy.bulk_approve", f"{sum(1 for v in res.values() if v == 'ok')}/{len(ids)} câu", note[:200])
        return jsonify(results=res)

    @app.post("/api/academy/admin/generate")
    @need("legal_reviewer")
    def ac_a_generate():
        j = _body()
        try:
            n = max(1, min(50, int(j.get("n", 10))))
        except (TypeError, ValueError):
            return err(JSON_ERR)
        if j.get("kind") == "cloze":
            made, note = gen.gen_cloze(_con(), n, field=j.get("field") or None)
            audit("academy.generate", "cloze", f"{made}")
            return jsonify(created=made, note=note)
        if j.get("kind") == "calc":
            if j.get("formula_id") and j["formula_id"] not in gen.FORMULAS:
                return err("Công thức này chưa hỗ trợ sinh bài tập.")
            ids = gen.gen_calc(_con(), j.get("formula_id"), n)
            audit("academy.generate", "calc", f"{len(ids)}")
            return jsonify(created=len(ids), note=None)
        return err("kind phải là cloze hoặc calc")
