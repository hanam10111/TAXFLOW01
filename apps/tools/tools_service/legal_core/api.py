# -*- coding: utf-8 -*-
"""API Legal Core gắn vào ứng dụng Flask của TaxAI (dùng chung phiên đăng nhập, vai trò và nhật ký thao tác của TaxAI)."""
import datetime
import difflib
import json
import re

from flask import Response, jsonify, request

from . import effect, quality, reconcile, relations
from .constants import UNVERIFIED, is_official_url


def register(app, vendor):
    need, audit, db = vendor.need, vendor.audit, vendor.db

    def today():
        return datetime.date.today().isoformat()

    def err(e, code=400):
        return jsonify(error=str(e)), code

    # ---------- tra cứu (mọi người dùng đã đăng nhập TaxFlow) ----------
    @app.get("/api/legal/effect")
    def legal_effect():
        try:
            return jsonify(effect.resolve(db(), int(request.args.get("doc", 0)), request.args.get("as_of") or today()))
        except (effect.LegalError, ValueError) as e:
            return err(e)

    @app.get("/api/legal/as-of")
    def legal_as_of():
        try:
            rows = effect.as_of_list(db(), request.args.get("date") or today(), request.args.get("kind"), request.args.get("field"),
                                     request.args.get("q"), request.args.get("state"))
        except effect.LegalError as e:
            return err(e)
        return jsonify(date=request.args.get("date") or today(), count=len(rows), items=rows)

    @app.get("/api/legal/timeline/<int:i>")
    def legal_timeline(i):
        try:
            return jsonify(effect.timeline(db(), i))
        except effect.LegalError as e:
            return err(e, 404)

    @app.get("/api/legal/compare")
    def legal_compare():
        """So sánh nguyên văn hai điều (vd. điều cũ và điều mới sửa đổi) theo từ."""
        try:
            a, b = int(request.args.get("a", 0)), int(request.args.get("b", 0))
        except ValueError:
            return err("Tham số không hợp lệ")
        rows = {r["id"]: r for r in db().execute("""SELECT a.id, a.art_no, a.body, d.so_hieu, d.status FROM articles a JOIN documents d ON d.id=a.doc_id
                                                   WHERE a.id IN (?,?)""", (a, b))}
        if a not in rows or b not in rows:
            return err("Không tìm thấy điều", 404)
        ta, tb = re.findall(r"\S+|\s+", rows[a]["body"] or ""), re.findall(r"\S+|\s+", rows[b]["body"] or "")
        sm = difflib.SequenceMatcher(None, ta, tb, autojunk=False)
        ops = [{"op": o, "a": "".join(ta[i1:i2]), "b": "".join(tb[j1:j2])} for o, i1, i2, j1, j2 in sm.get_opcodes()]
        return jsonify(a={k: rows[a][k] for k in ("id", "so_hieu", "art_no", "status")}, b={k: rows[b][k] for k in ("id", "so_hieu", "art_no", "status")},
                       similarity=round(sm.ratio(), 4), ops=ops)

    @app.get("/api/legal/dashboard")
    def legal_dashboard():
        con = db()
        by_state = {}
        for e in effect.as_of_list(con, today()):
            by_state[e["state"]] = by_state.get(e["state"], 0) + 1
        last = con.execute("SELECT id, finished_at FROM legal_dq_runs ORDER BY id DESC LIMIT 1").fetchone()
        return jsonify(date=today(), by_state=by_state, docs=con.execute("SELECT count(*) FROM documents").fetchone()[0],
                       verified=con.execute("SELECT count(*) FROM documents WHERE verification_state='VERIFIED'").fetchone()[0],
                       unconfirmed_relations=con.execute("SELECT count(*) FROM document_relationships WHERE verified=0").fetchone()[0],
                       quality=quality.summarize(con), last_run=dict(last) if last else None)

    # ---------- quản trị ----------
    @app.post("/api/admin/legal/verify/<int:i>")
    @need("legal_reviewer")
    def legal_verify(i):
        j = request.get_json(force=True) or {}
        if j.get("confirm_compared") is not True:
            return err("Cần xác nhận rõ: bạn đã đối chiếu văn bản với nguồn chính thức (confirm_compared=true)")
        try:
            effect.verify_document(db(), i, j.get("status"), j.get("official_source_url"), j.get("official_source_name"), vendor.me()["email"], j.get("note"))
        except effect.LegalError as e:
            return err(e)
        audit("verify_document", f"documents/{i}", json.dumps({k: j.get(k) for k in ("status", "official_source_url", "note")}, ensure_ascii=False))
        last = reconcile.list_runs(db(), i, 1)
        return jsonify(ok=1, reconcile_verdict=last[0]["verdict"] if last else None,
                       warning=None if last and last[0]["verdict"] == "KHOP_HOAN_TOAN" else "Văn bản này chưa có biên bản đối chiếu nguyên văn 'khớp hoàn toàn' với bản chính thức.")

    @app.post("/api/admin/legal/periods")
    @need("legal_reviewer")
    def legal_period_add():
        j = request.get_json(force=True) or {}
        try:
            pid = effect.add_period(db(), int(j.get("doc_id", 0)), j.get("valid_from"), j.get("valid_to"), j.get("status"), j.get("basis"),
                                    j.get("source_ref"), j.get("article_id"), bool(j.get("verified")), vendor.me()["email"])
        except (effect.LegalError, ValueError) as e:
            return err(e)
        audit("add_effect_period", f"periods/{pid}", json.dumps(j, ensure_ascii=False))
        return jsonify(id=pid)

    @app.post("/api/admin/legal/periods/<int:i>/supersede")
    @need("legal_reviewer")
    def legal_period_supersede(i):
        try:
            effect.supersede_period(db(), i, vendor.me()["email"], (request.get_json(force=True) or {}).get("reason"))
        except effect.LegalError as e:
            return err(e)
        audit("supersede_effect_period", f"periods/{i}")
        return jsonify(ok=1)

    @app.get("/api/admin/legal/periods/<int:doc>")
    @need("legal_reviewer")
    def legal_periods(doc):
        return jsonify([dict(r) for r in db().execute("SELECT * FROM legal_effect_periods WHERE doc_id=? ORDER BY valid_from, id", (doc,))])

    @app.get("/api/admin/legal/relationships")
    @need("legal_reviewer")
    def legal_rels():
        st = request.args.get("state", "unconfirmed")
        rows = db().execute("""SELECT r.id, r.rel_type, r.article_ref, r.basis, r.evidence, r.verified, f.so_hieu from_so, t.so_hieu to_so, r.from_doc, r.to_doc
                               FROM document_relationships r JOIN documents f ON f.id=r.from_doc JOIN documents t ON t.id=r.to_doc
                               WHERE r.verified=? ORDER BY r.id""", (0 if st == "unconfirmed" else 1,)).fetchall()
        return jsonify([dict(r) for r in rows])

    @app.post("/api/admin/legal/relationships/derive")
    @need("data_admin")
    def legal_rel_derive():
        r = relations.derive(db(), vendor.me()["email"])
        audit("derive_relationships", "relationships", f"created={r['created']} unresolved={len(r['unresolved'])}")
        return jsonify(created=r["created"], existing=r["existing"], rejected_skipped=r["rejected_skipped"], unresolved=r["unresolved"])

    @app.post("/api/admin/legal/relationships/<int:i>/review")
    @need("legal_reviewer")
    def legal_rel_review(i):
        j = request.get_json(force=True) or {}
        try:
            relations.review_relationship(db(), i, j.get("decision"), vendor.me()["email"], j.get("note"))
        except ValueError as e:
            return err(e)
        audit("review_relationship", f"rel/{i}", j.get("decision", ""))
        return jsonify(ok=1)

    @app.get("/api/admin/legal/quality")
    @need("legal_reviewer")
    def legal_quality():
        a = request.args
        return jsonify(summary=quality.summarize(db()),
                       issues=quality.list_issues(db(), a.get("state", "open"), a.get("severity"), a.get("code"), int(a["doc"]) if a.get("doc", "").isdigit() else None,
                                                  min(int(a.get("limit", 200)), 1000), int(a.get("offset", 0))), codes=quality.CODES)

    @app.post("/api/admin/legal/quality/run")
    @need("data_admin")
    def legal_quality_run():
        s = quality.run(db(), vendor.me()["email"])
        audit("quality_run", f"runs/{s['run_id']}", json.dumps(s["open_by_severity"]))
        return jsonify(s)

    @app.post("/api/admin/legal/quality/issues/<int:i>")
    @need("legal_reviewer")
    def legal_issue(i):
        j = request.get_json(force=True) or {}
        try:
            quality.set_issue_state(db(), i, j.get("state"), vendor.me()["email"], j.get("note"))
        except ValueError as e:
            return err(e)
        audit("quality_issue", f"issues/{i}", f"{j.get('state')}: {j.get('note')}")
        return jsonify(ok=1)

    @app.get("/api/admin/legal/quality/report.md")
    @need("legal_reviewer")
    def legal_quality_report():
        return Response(quality.report_markdown(db()), mimetype="text/markdown", headers={"Content-Disposition": "attachment; filename=bao-cao-chat-luong-du-lieu.md"})

    # ---------- đối chiếu với bản chính thức (Đợt 1b) ----------
    @app.post("/api/admin/legal/reconcile/<int:doc>")
    @need("legal_reviewer")
    def legal_reconcile(doc):
        j = request.get_json(silent=True) or {}
        try:
            r = reconcile.compare(db(), doc, j.get("official_text"), j.get("source_url"), j.get("source_name"), vendor.me()["email"])
        except reconcile.ReconcileError as e:
            return err(e)
        audit("reconcile_document", f"documents/{doc}", json.dumps({"run": r["id"], "verdict": r["verdict"], "url": j.get("source_url")}, ensure_ascii=False))
        return jsonify(r)

    @app.get("/api/admin/legal/reconcile/runs")
    @need("legal_reviewer")
    def legal_reconcile_runs():
        doc = request.args.get("doc")
        return jsonify(reconcile.list_runs(db(), int(doc) if doc and doc.isdigit() else None))

    @app.get("/api/admin/legal/reconcile/runs/<int:rid>")
    @need("legal_reviewer")
    def legal_reconcile_run(rid):
        try:
            return jsonify(reconcile.get_run(db(), rid))
        except reconcile.ReconcileError as e:
            return err(e, 404)

    @app.get("/api/admin/legal/reconcile/coverage")
    @need("legal_reviewer")
    def legal_reconcile_coverage():
        rows = reconcile.coverage(db())
        return jsonify(total=len(rows), reconciled_exact=sum(1 for r in rows if r["last_verdict"] == "KHOP_HOAN_TOAN"), items=rows,
                       articles_with_stray_headings=reconcile.heading_contamination(db()))

    @app.post("/api/admin/legal/dates/suggest")
    @need("legal_reviewer")
    def legal_dates_suggest():
        n = reconcile.suggest_dates(db())
        audit("suggest_effective_dates", "documents", f"new={n}")
        return jsonify(new=n, pending=len(reconcile.list_suggestions(db())))

    @app.get("/api/admin/legal/dates")
    @need("legal_reviewer")
    def legal_dates():
        return jsonify(reconcile.list_suggestions(db(), request.args.get("state", "pending")))

    @app.post("/api/admin/legal/dates/<int:sid>")
    @need("legal_reviewer")
    def legal_dates_decide(sid):
        j = request.get_json(silent=True) or {}
        if j.get("decision") not in ("accept", "reject"):
            return err("decision phải là accept hoặc reject")
        try:
            reconcile.decide_suggestion(db(), sid, j["decision"] == "accept", vendor.me()["email"], j.get("note"))
        except reconcile.ReconcileError as e:
            return err(e)
        audit("decide_effective_date", f"suggestions/{sid}", f"{j['decision']}: {j.get('note')}")
        return jsonify(ok=1)

    # ---------- chặn đường tắt của giao diện cũ: không thể gắn trạng thái hiệu lực nếu chưa có nguồn chính thức ----------
    def _guard_status():
        m = re.fullmatch(r"/api/admin/documents/(\d+)", request.path)
        if not m or request.method != "POST":
            return None
        j = request.get_json(silent=True) or {}
        st = j.get("status")
        if not st or st == UNVERIFIED:
            return None
        d = db().execute("SELECT status, official_source_url FROM documents WHERE id=?", (int(m.group(1)),)).fetchone()
        if d and st == d["status"]:
            return None
        if is_official_url(d["official_source_url"] if d else "") or is_official_url(j.get("source_url") or ""):
            return None
        return jsonify(error="Không thể gán trạng thái hiệu lực khi chưa có nguồn chính thức. Nhập đường dẫn từ vbpl.vn, *.gov.vn, chinhphu.vn hoặc quochoi.vn "
                             "(hoặc dùng 'Xác minh văn bản'), rồi lưu lại."), 409

    def _sync_verification(resp):
        m = re.fullmatch(r"/api/admin/documents/(\d+)", request.path)
        if m and request.method == "POST" and resp.status_code == 200:
            j = request.get_json(silent=True) or {}
            i = int(m.group(1))
            c = db()
            d = c.execute("SELECT status, source_url, official_source_url FROM documents WHERE id=?", (i,)).fetchone()
            if d:
                if j.get("source_url") and is_official_url(j["source_url"]) and not is_official_url(d["official_source_url"] or ""):
                    c.execute("UPDATE documents SET official_source_url=? WHERE id=?", (j["source_url"], i))
                ok = d["status"] != UNVERIFIED and (is_official_url(j.get("source_url") or "") or is_official_url(d["official_source_url"] or ""))
                c.execute("UPDATE documents SET verification_state=?, verified_by=CASE WHEN ? THEN ? ELSE NULL END WHERE id=?",
                          ("VERIFIED" if ok else "UNVERIFIED", ok, (vendor.me() or {}).get("email"), i))
                c.commit()
        return resp

    app.before_request_funcs.setdefault(None, []).append(_guard_status)
    app.after_request_funcs.setdefault(None, []).append(_sync_verification)
