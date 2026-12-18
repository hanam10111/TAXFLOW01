# -*- coding: utf-8 -*-
"""Dashboard TaxAI (Đợt 5): mọi con số lấy trực tiếp từ cơ sở dữ liệu – không có số mẫu."""
import datetime
import sqlite3

from ..calc_engine import registry as calc_registry


def _one(con, sql, a=()):
    r = con.execute(sql, a).fetchone()
    return r[0] if r else 0


def _days_ago(n):
    return (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=n)).strftime("%Y-%m-%dT%H:%M:%SZ")


def compute(con, is_admin=False, uid=None, today=None):
    con.row_factory = sqlite3.Row
    today = today or datetime.date.today().isoformat()
    out = {"as_of": today}

    total = _one(con, "SELECT count(*) FROM documents")
    verified = _one(con, "SELECT count(*) FROM documents WHERE verified_at IS NOT NULL AND verified_at<>''")
    by_status = {r[0]: r[1] for r in con.execute("SELECT status, count(*) FROM documents GROUP BY status ORDER BY 2 DESC")}
    no_eff = _one(con, "SELECT count(*) FROM documents WHERE effective_date IS NULL OR effective_date=''")
    no_src = _one(con, "SELECT count(*) FROM documents WHERE source_url IS NULL OR source_url=''")
    recent = _one(con, "SELECT count(*) FROM documents WHERE ingested_at>=?", (_days_ago(30),)) if _has_col(con, "documents", "ingested_at") else None
    out["legal"] = {"total": total, "verified": verified, "unverified": total - verified, "by_status": by_status, "without_effective_date": no_eff,
                    "without_source": no_src, "recently_added_30d": recent,
                    "articles": _one(con, "SELECT count(*) FROM articles"), "relationships": _one(con, "SELECT count(*) FROM document_relationships")}

    # --- biểu mẫu ---
    out["forms"] = {"catalog_codes": _one(con, "SELECT count(DISTINCT code) FROM form_catalog"),
                    "templates": _one(con, "SELECT count(*) FROM form_templates"),
                    "templates_approved": _one(con, "SELECT count(*) FROM form_templates WHERE status='approved'"),
                    "templates_draft": _one(con, "SELECT count(*) FROM form_templates WHERE status='draft'"),
                    "filings": _one(con, "SELECT count(*) FROM form_filings"), "filings_final": _one(con, "SELECT count(*) FROM form_filings WHERE status='final'")}

    # --- công thức ---
    fl = calc_registry.listing(con)
    today_d = today
    in_use = [f for f in fl if (not f["valid_from"] or f["valid_from"] <= today_d) and (not f["valid_to"] or f["valid_to"] >= today_d)]
    out["formulas"] = {"versions": len(fl), "in_force_today": len(in_use), "approved": sum(1 for f in fl if f["approved_by"]),
                       "unapproved": sum(1 for f in fl if not f["approved_by"]), "drift": sum(1 for f in fl if f["drift"]),
                       "runs": _one(con, "SELECT count(*) FROM calc_runs")}

    # --- cảnh báo ---
    alerts = []

    def add(level, area, text, link=None):
        alerts.append({"level": level, "area": area, "text": text, "link": link})
    if total and verified == 0:
        add("warn", "legal", f"Chưa có văn bản nào được người xác minh (0/{total}). Câu trả lời pháp luật luôn kèm cảnh báo.", "#/legal")
    elif total - verified > 0:
        add("info", "legal", f"{total - verified}/{total} văn bản chưa được xác minh.", "#/legal")
    if no_eff:
        add("warn", "legal", f"{no_eff} văn bản thiếu ngày hiệu lực → hệ thống không xác định được hiệu lực tại ngày hỏi.", "#/legal")
    pend = _one(con, "SELECT count(*) FROM legal_date_suggestions WHERE state='pending'")
    if pend:
        add("info", "legal", f"{pend} gợi ý ngày hiệu lực đang chờ người duyệt.", "#/legal")
    dq = {r[0]: r[1] for r in con.execute("SELECT severity, count(*) FROM legal_dq_issues WHERE state='open' GROUP BY severity")}
    for sev, n in dq.items():
        if sev in ("error", "critical", "high"):
            add("bad", "legal", f"{n} lỗi dữ liệu pháp lý mức '{sev}' chưa xử lý.", "#/legal")
    out["legal"]["open_issues"] = dq
    if out["formulas"]["drift"]:
        add("bad", "formula", f"{out['formulas']['drift']} phiên bản công thức bị thay đổi mà không tăng phiên bản (bị chặn chạy).", "#/legal")
    if out["formulas"]["unapproved"]:
        add("warn", "formula", f"{out['formulas']['unapproved']}/{out['formulas']['versions']} phiên bản công thức chưa được duyệt → kết quả chỉ ở mức THAM KHẢO.", "#/platform?tab=formulas")
    if out["formulas"]["in_force_today"] == 0 and fl:
        add("bad", "formula", "Không có công thức nào còn hiệu lực tại ngày hôm nay.", "#/platform?tab=formulas")

    # --- AI & hoạt động ---
    modes = {r[0] or "?": r[1] for r in con.execute("SELECT mode, count(*) FROM ai_messages WHERE role='assistant' GROUP BY mode ORDER BY 2 DESC")}
    ans = sum(modes.values())
    out["ai"] = {"questions": _one(con, "SELECT count(*) FROM ai_messages WHERE role='user'"), "answers": ans, "by_mode": modes,
                 "questions_7d": _one(con, "SELECT count(*) FROM ai_messages WHERE role='user' AND created_at>=?", (_days_ago(7),)),
                 "no_basis": modes.get("no_basis", 0), "conversations": _one(con, "SELECT count(*) FROM ai_conversations"),
                 "agent_tasks": _one(con, "SELECT count(*) FROM agent_tasks"), "agent_failed": _one(con, "SELECT count(*) FROM agent_tasks WHERE status NOT IN ('ok','skipped')")}
    if is_admin:
        out["activity"] = [dict(r) for r in con.execute(
            "SELECT a.id, a.action, a.target, a.at, u.email FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 15")]
        out["users"] = {"total": _one(con, "SELECT count(*) FROM users"),
                        "by_role": {r[0]: r[1] for r in con.execute("SELECT role, count(*) FROM users GROUP BY role")}}
        ev = _one(con, "SELECT count(*) FROM system_events WHERE level='error' AND at>=?", (_days_ago(1),))
        out["system"] = {"errors_24h": ev}
        if ev:
            add("bad", "system", f"{ev} lỗi hệ thống trong 24 giờ qua.", "#/platform?tab=system")
    else:
        out["activity"] = [dict(r) for r in con.execute(
            "SELECT id, action, target, at FROM audit_logs WHERE user_id=? ORDER BY id DESC LIMIT 10", (uid,))] if uid else []
    out["alerts"] = alerts
    return out


def _has_col(con, table, col):
    return any(r[1] == col for r in con.execute(f"PRAGMA table_info({table})"))
