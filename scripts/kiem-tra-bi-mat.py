#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Quét gói mã nguồn / gói cài đặt để tìm bí mật bị lộ: khóa API, khóa riêng, mật khẩu gán cứng, tệp .env/.pem, và
tài khoản người dùng nằm sẵn trong cơ sở dữ liệu đóng gói kèm.
Dùng:  python3 scripts/kiem-tra-bi-mat.py [đường_dẫn ...]      (mặc định: các tệp git đang theo dõi; nhận cả thư mục và .zip)
Mã thoát: 0 = sạch, 1 = có phát hiện."""
import gzip
import io
import os
import re
import sqlite3
import subprocess
import sys
import tempfile
import zipfile

SKIP_EXT = {".png", ".jpg", ".jpeg", ".gif", ".ico", ".woff", ".woff2", ".ttf", ".otf", ".pdf", ".xlsx", ".onnx", ".zip", ".mp4", ".svg"}
BAD_NAMES = re.compile(r"(^|/)(\.env|\.env\.(?!example|sample)[^/]+|id_rsa|id_ed25519|[^/]+\.pem|[^/]+\.p12|[^/]+\.pfx|\.secret|[^/]+\.secret|credentials\.json|service-account[^/]*\.json)$")
PATTERNS = [
    ("Khóa riêng (private key)", re.compile(r"-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----")),
    ("Khóa Google/Gemini API", re.compile(r"AIza[0-9A-Za-z_\-]{35}")),
    ("Khóa Anthropic/OpenAI API", re.compile(r"\bsk-(?:ant-)?[A-Za-z0-9_\-]{24,}")),
    ("Khóa AWS", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("Token GitHub", re.compile(r"\bgh[pousr]_[A-Za-z0-9]{30,}")),
    ("Token Slack", re.compile(r"\bxox[abprs]-[A-Za-z0-9\-]{10,}")),
    ("Chuỗi kết nối có mật khẩu", re.compile(r"\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp)://[^\s:/@'\"]+:(?!\$|<|\{|%|change|example|password|user|\*)[^\s@'\"]{4,}@")),
    ("Mật khẩu/bí mật gán cứng", re.compile(r"""(?i)\b(?:password|passwd|secret|api[_-]?key|token)\b["']?\s*[:=]\s*["']([^"'\s$<{]{10,})["']""")),
]
PLACEHOLDER = re.compile(r"(?i)(change|example|placeholder|your[-_]|xxxx|\*{3,}|dummy|sample|test|fake|todo|<|\$\{|secret-here|replace|đổi|doi-)")


def scan_text(name, text, out):
    for lineno, line in enumerate(text.splitlines(), 1):
        if len(line) > 4000:
            continue
        for label, rx in PATTERNS:
            m = rx.search(line)
            if not m:
                continue
            val = m.group(1) if m.groups() else m.group(0)
            if PLACEHOLDER.search(val) or PLACEHOLDER.search(line) and label.startswith("Mật khẩu"):
                continue
            out.append((name, lineno, label, val[:4] + "…(" + str(len(val)) + " ký tự)"))


def scan_sqlite(name, data, out):
    """Cơ sở dữ liệu đóng kèm không được chứa tài khoản người dùng thật/mật khẩu băm."""
    with tempfile.NamedTemporaryFile(suffix=".db", delete=False) as f:
        f.write(data)
        path = f.name
    try:
        con = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
        try:
            tabs = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            if "users" in tabs:
                n = con.execute("SELECT count(*) FROM users").fetchone()[0]
                if n:
                    out.append((name, 0, "CSDL đóng kèm chứa tài khoản người dùng", f"{n} tài khoản"))
            for t, what in (("ai_messages", "hội thoại AI"), ("ai_conversations", "hội thoại AI"), ("user_bookmarks", "dấu trang"), ("audit_logs", "nhật ký thao tác")):
                if t in tabs:
                    n = con.execute(f"SELECT count(*) FROM {t}").fetchone()[0]
                    if n:
                        out.append((name, 0, f"CSDL đóng kèm chứa {what}", f"{n} bản ghi trong {t}"))
        finally:
            con.close()
    except sqlite3.Error:
        pass
    finally:
        os.remove(path)


def scan_blob(name, data, out):
    low = name.lower()
    if BAD_NAMES.search(name.replace("\\", "/")):
        out.append((name, 0, "Tệp không được đóng gói (bí mật/khóa)", os.path.basename(name)))
        return
    ext = os.path.splitext(low)[1]
    if low.endswith(".db.gz"):
        try:
            data = gzip.decompress(data)
        except OSError:
            return
        scan_sqlite(name, data, out)
        return
    if low.endswith((".db", ".sqlite", ".sqlite3")) or data[:15] == b"SQLite format 3":
        scan_sqlite(name, data, out)
        return
    if ext in SKIP_EXT or b"\x00" in data[:2048]:
        return
    scan_text(name, data.decode("utf-8", "replace"), out)


def scan_path(path, out, prefix=""):
    if os.path.isdir(path):
        for root, dirs, files in os.walk(path):
            dirs[:] = [d for d in dirs if d not in (".git", "node_modules", ".next", "__pycache__", ".venv", "dist")]
            for f in files:
                scan_path(os.path.join(root, f), out)
    elif path.lower().endswith(".zip"):
        with zipfile.ZipFile(path) as z:
            for i in z.infolist():
                if not i.is_dir() and i.file_size < 80 * 2**20:
                    scan_blob(f"{os.path.basename(path)}!{i.filename}", z.read(i), out)
    else:
        try:
            if os.path.getsize(path) < 80 * 2**20:
                with open(path, "rb") as fh:
                    scan_blob(path, fh.read(), out)
        except OSError:
            pass


def tracked_files():
    r = subprocess.run(["git", "ls-files"], capture_output=True, text=True)
    return [l for l in r.stdout.splitlines() if l]


def load_allow(path=None):
    path = path or os.path.join(os.path.dirname(os.path.abspath(__file__)), "kiem-tra-bi-mat.allow")
    rules = []
    if os.path.exists(path):
        for ln in open(path, encoding="utf-8"):
            ln = ln.strip()
            if ln and not ln.startswith("#") and "|" in ln:
                a, _, why = ln.partition("|")
                rules.append((a.strip(), why.strip()))
    return rules


def apply_allow(findings, rules):
    """Bỏ qua phát hiện nằm trong tệp đã được liệt kê rõ lý do. Không áp dụng cho khóa riêng/khóa API thật hay tệp bí mật."""
    keep, skipped = [], []
    for f in findings:
        name, ln, label, ex = f
        strict = label.startswith(("Khóa", "Token", "Tệp không", "CSDL đóng kèm"))
        why = None if strict else next((w for a, w in rules if name.replace("\\", "/").endswith(a)), None)
        (skipped if why else keep).append((f, why))
    return [k for k, _ in keep], skipped


def main(argv):
    targets = argv or tracked_files()
    if not targets:
        print("Không có gì để quét.")
        return 0
    out = []
    for t in targets:
        scan_path(t, out)
    out, skipped = apply_allow(out, load_allow())
    for (name, ln, label, ex), why in skipped:
        print(f"bỏ qua (có lý do)  {label}: {name}:{ln}  — {why}")
    for name, ln, label, ex in out:
        print(f"PHÁT HIỆN  {label}: {name}{':' + str(ln) if ln else ''}  [{ex}]")
    print(f"\nĐã quét {len(targets)} mục: {'SẠCH' if not out else str(len(out)) + ' phát hiện cần xử lý'}")
    return 1 if out else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
