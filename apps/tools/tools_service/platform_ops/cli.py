# -*- coding: utf-8 -*-
"""Dòng lệnh sao lưu / khôi phục TaxAI (dùng cho máy chủ & script sao lưu).
  python -m tools_service.platform_ops.cli backup                 tạo bản sao lưu (kiểm tra toàn vẹn)
  python -m tools_service.platform_ops.cli list                   liệt kê
  python -m tools_service.platform_ops.cli verify TÊN             kiểm tra một bản
  python -m tools_service.platform_ops.cli restore-test TÊN       khôi phục THỬ ra thư mục tạm (không đụng dữ liệu thật)
  python -m tools_service.platform_ops.cli export ĐÍCH.db         xuất bản chụp nhất quán ra một tệp (để sao lưu ra ngoài)
  python -m tools_service.platform_ops.cli restore TÊN_HOẶC_ĐƯỜNG_DẪN --yes     KHÔI PHỤC THẬT (dừng dịch vụ taxai trước!)
Thư mục dữ liệu lấy từ biến TOOLS_DATA (mặc định /data/tools)."""
import argparse
import json
import os
import shutil
import sqlite3
import sys

from ..legal_core import migrations as M
from . import backups


def paths():
    data = os.environ.get("TOOLS_DATA", "/data/tools")
    state = os.path.join(data, "taxai")
    return os.path.join(state, "taxai.db"), os.path.join(state, "backups")


def main(argv=None, out=print):
    ap = argparse.ArgumentParser(prog="taxai-backup")
    ap.add_argument("cmd", choices=["backup", "list", "verify", "restore-test", "export", "restore"])
    ap.add_argument("arg", nargs="?")
    ap.add_argument("--yes", action="store_true", help="xác nhận khôi phục thật")
    a = ap.parse_args(argv)
    db, bdir = paths()
    if not os.path.exists(db) and a.cmd != "restore":
        out(f"Không thấy cơ sở dữ liệu tại {db}")
        return 2
    if a.cmd == "backup":
        info = backups.create(db, bdir, "manual", "cli")
        out(json.dumps(info, ensure_ascii=False))
        return 0
    if a.cmd == "list":
        for b in backups.listing(db, bdir):
            out(f"{b['name']}  {b['size'] // 1024} KB  {b['mtime']}")
        return 0
    if a.cmd in ("verify", "restore-test"):
        if not a.arg:
            out("Thiếu tên bản sao lưu")
            return 2
        r = (backups.verify if a.cmd == "verify" else backups.restore_test)(db, bdir, a.arg)
        for c in r["checks"]:
            out(("  OK   " if c["ok"] else "  LỖI  ") + c["check"] + (f" – {c['detail']}" if c["detail"] else ""))
        out("KẾT QUẢ: " + ("ĐẠT" if r["ok"] else "KHÔNG ĐẠT"))
        return 0 if r["ok"] else 1
    if a.cmd == "export":
        if not a.arg:
            out("Thiếu đường dẫn đích")
            return 2
        tmp = a.arg + ".part"
        src = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
        dst = sqlite3.connect(tmp)
        try:
            src.backup(dst)
            if dst.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                raise RuntimeError("bản xuất không toàn vẹn")
        finally:
            src.close()
            dst.close()
        os.replace(tmp, a.arg)
        out(f"Đã xuất {a.arg} ({os.path.getsize(a.arg) // 1024} KB)")
        return 0
    if a.cmd == "restore":
        if not a.arg:
            out("Thiếu tên/đường dẫn bản sao lưu")
            return 2
        src = a.arg if os.path.isfile(a.arg) else os.path.join(bdir, a.arg)
        if not os.path.isfile(src):
            out(f"Không thấy bản sao lưu: {a.arg}")
            return 2
        if not a.yes:
            out("Khôi phục thật sẽ THAY cơ sở dữ liệu TaxAI hiện tại bằng bản sao lưu này (bản hiện tại được giữ lại với đuôi .before-restore).\n"
                "Hãy DỪNG dịch vụ taxai trước, rồi chạy lại lệnh kèm --yes.")
            return 3
        # kiểm tra bản sao lưu trước khi đụng vào dữ liệu thật
        chk = sqlite3.connect(f"file:{src}?mode=ro", uri=True)
        try:
            if chk.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                out("Bản sao lưu hỏng – KHÔNG khôi phục.")
                return 1
            for t in M.CORE_TABLES:
                chk.execute(f"SELECT 1 FROM {t} LIMIT 1")
        except sqlite3.Error as e:
            out(f"Bản sao lưu thiếu dữ liệu pháp luật lõi ({e}) – KHÔNG khôi phục.")
            return 1
        finally:
            chk.close()
        os.makedirs(os.path.dirname(db), exist_ok=True)
        keep = M.restore(src, db) if os.path.exists(db) else (shutil.copyfile(src, db) and None)
        out("Đã khôi phục." + (f" Bản cũ giữ tại: {keep}" if keep else "") + "\nKhởi động lại dịch vụ taxai; nếu bản sao lưu cũ hơn, cấu trúc sẽ tự được nâng cấp (có sao lưu trước).")
        return 0


if __name__ == "__main__":
    sys.exit(main())
