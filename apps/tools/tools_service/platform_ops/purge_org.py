# -*- coding: utf-8 -*-
"""Xóa dữ liệu CÁ NHÂN trong TaxAI của một tổ chức đã bị xóa vĩnh viễn ở TaxFlow.

API TaxFlow ghi tệp yêu cầu  <TOOLS_DATA>/purge/<orgId>.json ; worker đọc và xử lý (xóa xong mới bỏ tệp, lỗi thì thử lại sau).
Người dùng TaxAI của tổ chức được nhận ra qua khóa ngoài users.ext_key = "<orgId>:<userId>".
Nội dung tri thức dùng chung (văn bản, mẫu biểu, câu hỏi) không bị đụng tới."""
import logging
import os
import re
import sqlite3

log = logging.getLogger("tools.purge")
ORG_ID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")

# Thứ tự: bảng con trước. {u} = danh sách id người dùng của tổ chức.
STEPS = (
    ("ai_citations", "message_id IN (SELECT id FROM ai_messages WHERE conv_id IN (SELECT id FROM ai_conversations WHERE user_id IN ({u})))"),
    ("ai_messages", "conv_id IN (SELECT id FROM ai_conversations WHERE user_id IN ({u}))"),
    ("agent_tasks", "user_id IN ({u})"),
    ("ai_conversations", "user_id IN ({u})"),
    ("user_bookmarks", "user_id IN ({u})"),
    ("learning_progress", "user_id IN ({u})"),
    ("calc_runs", "user_id IN ({u})"),
    ("form_exports", "filing_id IN (SELECT id FROM form_filings WHERE user_id IN ({u}))"),
    ("form_filings", "user_id IN ({u})"),
    ("ac_attempts", "user_id IN ({u})"),
    ("ac_exams", "user_id IN ({u})"),
    ("audit_logs", "user_id IN ({u})"),
)


def purge_org(db_path, org_id):
    """Trả về số người dùng TaxAI đã xóa."""
    if not ORG_ID.match(org_id or ""):
        raise ValueError("Mã tổ chức không hợp lệ")
    con = sqlite3.connect(db_path, timeout=30)
    try:
        with con:       # một giao dịch: lỗi giữa chừng thì không xóa gì
            tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            if "users" not in tables or "ext_key" not in [r[1] for r in con.execute("PRAGMA table_info(users)")]:
                return 0
            ids = [r[0] for r in con.execute("SELECT id FROM users WHERE ext_key LIKE ?", (org_id + ":%",))]
            if not ids:
                return 0
            marks = ",".join("?" * len(ids))
            for table, where in STEPS:
                if table in tables:
                    clause = where.format(u=marks)
                    con.execute("DELETE FROM %s WHERE %s" % (table, clause), ids)
            if "system_events" in tables:
                con.execute("UPDATE system_events SET user_id=NULL, detail=NULL WHERE user_id IN (%s)" % marks, ids)
            con.execute("DELETE FROM users WHERE id IN (%s)" % marks, ids)
        return len(ids)
    finally:
        con.close()


def process_requests(data_dir):
    """Xử lý mọi yêu cầu đang chờ. Gọi định kỳ từ worker."""
    folder = os.path.join(data_dir, "purge")
    if not os.path.isdir(folder):
        return
    db = os.path.join(data_dir, "taxai", "taxai.db")
    for name in os.listdir(folder):
        if not name.endswith(".json"):
            continue
        try:
            n = purge_org(db, name[:-5]) if os.path.isfile(db) else 0
            os.remove(os.path.join(folder, name))
            log.info("Đã xóa %s tài khoản TaxAI của tổ chức %s", n, name[:-5])
        except Exception:      # noqa: BLE001
            log.exception("Chưa xóa được dữ liệu TaxAI (%s), sẽ thử lại", name)
