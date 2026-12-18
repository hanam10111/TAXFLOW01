# -*- coding: utf-8 -*-
"""Dòng lệnh: python -m tools_service.legal_core.cli <migrate|derive|quality|report|restore> --db taxai.db [...]"""
import argparse
import json
import os
import sqlite3
import sys

from . import migrations, quality, relations


def main(argv=None):
    ap = argparse.ArgumentParser(prog="legal_core")
    ap.add_argument("cmd", choices=["migrate", "derive", "quality", "report", "restore"])
    ap.add_argument("--db", required=True)
    ap.add_argument("--backup-dir")
    ap.add_argument("--from-backup")
    a = ap.parse_args(argv)
    bdir = a.backup_dir or os.path.join(os.path.dirname(os.path.abspath(a.db)), "backups")
    if a.cmd == "restore":
        if not a.from_backup:
            sys.exit("Cần --from-backup")
        print("Đã khôi phục. Bản hiện tại giữ tại:", migrations.restore(a.from_backup, a.db))
        return
    if a.cmd == "migrate":
        print(json.dumps(migrations.migrate(a.db, bdir), ensure_ascii=False, indent=1))
        return
    con = sqlite3.connect(a.db)
    con.row_factory = sqlite3.Row
    if a.cmd == "derive":
        r = relations.derive(con, "cli")
        r["unresolved"] = len(r["unresolved"])
        print(json.dumps(r, ensure_ascii=False))
    elif a.cmd == "quality":
        print(json.dumps(quality.run(con, "cli"), ensure_ascii=False, indent=1))
    else:
        print(quality.report_markdown(con))


if __name__ == "__main__":
    main()
