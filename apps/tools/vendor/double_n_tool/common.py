# -*- coding: utf-8 -*-
"""Tiện ích dùng chung: giải nén an toàn, cài đặt người dùng, ghi log, hủy tác vụ."""
import json
import logging
import os
import shutil
import subprocess
import sys
import zipfile
from logging.handlers import RotatingFileHandler

APP_NAME = "DOUBLE N TOOL"
APP_VERSION = "1.4.0"
ARCHIVE_EXT = (".zip", ".rar", ".7z")

# Thông tin liên hệ hỗ trợ hiển thị ở tab "Giới thiệu" (để trống = không hiển thị).
# Ví dụ: "Hotline 09xx xxx xxx · email@congty.vn"
SUPPORT_INFO = ""


class Cancelled(Exception):
    """Người dùng bấm Dừng."""


# ─── Thư mục dữ liệu người dùng ─────────────────────────────────────────────
def data_dir():
    base = os.environ.get("APPDATA") or os.path.join(os.path.expanduser("~"), ".config")
    d = os.path.join(base, "DoubleNTool")
    os.makedirs(d, exist_ok=True)
    return d


def resource_path(name):
    """Đường dẫn tài nguyên, chạy được cả khi đóng gói PyInstaller."""
    base = getattr(sys, "_MEIPASS", os.path.dirname(os.path.abspath(__file__)))
    return os.path.join(base, name)


# ─── Cài đặt ────────────────────────────────────────────────────────────────
_SETTINGS = os.path.join(data_dir(), "settings.json")


def load_settings():
    try:
        with open(_SETTINGS, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


def save_settings(d):
    try:
        with open(_SETTINGS, "w", encoding="utf-8") as f:
            json.dump(d, f, ensure_ascii=False, indent=2)
    except Exception:
        pass


# ─── Log ra file (để hỗ trợ khách hàng khi có lỗi) ──────────────────────────
def get_logger():
    lg = logging.getLogger("doublen")
    if not lg.handlers:
        lg.setLevel(logging.INFO)
        try:
            h = RotatingFileHandler(os.path.join(data_dir(), "app.log"), maxBytes=1_000_000,
                                    backupCount=2, encoding="utf-8")
            h.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
            lg.addHandler(h)
        except Exception:
            lg.addHandler(logging.NullHandler())
    return lg


# ─── Giải nén ───────────────────────────────────────────────────────────────
_NOWIN = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def find_extractor():
    for exe in ("7z", "7za", "7zz", "unrar", "unar"):
        p = shutil.which(exe)
        if p:
            return exe, p
    for p in (r"C:\Program Files\7-Zip\7z.exe", r"C:\Program Files (x86)\7-Zip\7z.exe",
              r"C:\Program Files\WinRAR\UnRAR.exe", "/Applications/Keka.app/Contents/Resources/keka7z"):
        if os.path.exists(p):
            return os.path.basename(p).lower(), p
    return None, None


def _safe_target(dest, name):
    """Chặn zip-slip: đường dẫn đích phải nằm trong thư mục giải nén."""
    name = name.replace("\\", "/").lstrip("/")
    target = os.path.normpath(os.path.join(dest, name))
    root = os.path.normpath(dest)
    if target != root and not target.startswith(root + os.sep):
        return None
    return target


class ExtractBudget:
    """Giới hạn tổng dung lượng/số file giải nén trong một lần chạy → chặn "bom nén" (file nhỏ bung ra hàng chục GB)
    và file nén lồng nhau vô hạn. Chỉnh bằng TOOLS_MAX_EXTRACT_MB (mặc định 4096), TOOLS_MAX_EXTRACT_FILES (mặc định 50000)."""
    def __init__(self):
        self.max_bytes = int(float(os.environ.get("TOOLS_MAX_EXTRACT_MB", "4096")) * 2**20)
        self.max_files = int(os.environ.get("TOOLS_MAX_EXTRACT_FILES", "50000"))
        self.bytes = 0
        self.files = 0

    def take(self, nbytes, nfiles):
        self.bytes += nbytes
        self.files += nfiles
        if self.bytes > self.max_bytes:
            raise ValueError(f"nội dung giải nén vượt giới hạn {self.max_bytes // 2**20} MB (nghi file nén bất thường)")
        if self.files > self.max_files:
            raise ValueError(f"số file giải nén vượt giới hạn {self.max_files} (nghi file nén bất thường)")


MAX_NEST = 4          # tối đa 4 tầng file nén lồng nhau


def _tree_size(d):
    n = f = 0
    for root, _, files in os.walk(d):
        for x in files:
            f += 1
            try:
                n += os.path.getsize(os.path.join(root, x))
            except OSError:
                pass
    return n, f


def extract_archive(path, dest, log=print, budget=None):
    os.makedirs(dest, exist_ok=True)
    if path.lower().endswith(".zip"):
        try:
            with zipfile.ZipFile(path) as z:
                if budget is not None:                       # kiểm tra TRƯỚC khi giải nén, theo kích thước khai báo trong file nén
                    infos = [i for i in z.infolist() if not i.is_dir()]
                    budget.take(sum(i.file_size for i in infos), len(infos))
                for info in z.infolist():
                    name = info.filename
                    if not info.flag_bits & 0x800:      # tên không phải UTF-8 -> sửa lỗi font tiếng Việt
                        try:
                            name = name.encode("cp437").decode("utf-8")
                        except Exception:
                            pass
                    target = _safe_target(dest, name)
                    if target is None:
                        log(f"  ! Bỏ qua đường dẫn không an toàn trong file nén: {name}")
                        continue
                    if info.is_dir() or name.endswith("/"):
                        os.makedirs(target, exist_ok=True)
                        continue
                    os.makedirs(os.path.dirname(target), exist_ok=True)
                    with z.open(info) as src, open(target, "wb") as out:
                        shutil.copyfileobj(src, out)
            return True
        except Exception as e:
            log(f"  ! Không giải nén được {os.path.basename(path)}: {e}")
            if budget is not None and isinstance(e, ValueError):
                shutil.rmtree(dest, ignore_errors=True)
            return False
    exe, exe_path = find_extractor()
    if not exe:
        log("  ! Cần cài 7-Zip để giải nén file .rar/.7z. Tải miễn phí: https://www.7-zip.org")
        return False
    if exe.startswith("7z") or exe == "keka7z":
        cmd = [exe_path, "x", "-y", f"-o{dest}", path]
    elif exe.startswith("unrar"):
        cmd = [exe_path, "x", "-y", path, dest + os.sep]
    else:
        cmd = [exe_path, "-f", "-o", dest, path]
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, errors="replace",
                           timeout=300, creationflags=_NOWIN)
    except Exception as e:
        log(f"  ! Lỗi giải nén {os.path.basename(path)}: {e}")
        return False
    if r.returncode != 0:
        log(f"  ! Lỗi giải nén {os.path.basename(path)}: {r.stderr.strip()[:200]}")
    if r.returncode == 0 and budget is not None:
        try:
            budget.take(*_tree_size(dest))
        except ValueError as e:
            shutil.rmtree(dest, ignore_errors=True)
            log(f"  ! Bỏ qua {os.path.basename(path)}: {e}")
            return False
    return r.returncode == 0


def walk_collect(inputs, tmp, log, want_exts):
    """Gom file có đuôi trong want_exts từ thư mục / file nén (kể cả nén lồng nhau)."""
    found, queue, n = [], list(inputs), 0
    seen_arch = set()
    budget = ExtractBudget()
    depth = {}
    while queue:
        p = queue.pop(0)
        if os.path.isdir(p):
            for root, _, files in os.walk(p):
                for f in files:
                    if f.startswith("~$"):          # file tạm của Excel
                        continue
                    fp = os.path.join(root, f)
                    fl = f.lower()
                    if fl.endswith(want_exts):
                        found.append(fp)
                    elif fl.endswith(ARCHIVE_EXT):
                        queue.append(fp)
        elif os.path.basename(p).startswith("~$"):
            continue
        elif p.lower().endswith(want_exts):
            found.append(p)
        elif p.lower().endswith(ARCHIVE_EXT):
            key = os.path.abspath(p)
            if key in seen_arch:
                continue
            seen_arch.add(key)
            n += 1
            dest = os.path.join(tmp, f"a{n}")
            ap = os.path.abspath(p)
            d = max((v for k, v in depth.items() if ap.startswith(k + os.sep)), default=0)       # đang ở tầng lồng thứ mấy
            if d >= MAX_NEST:
                log(f"  ! Bỏ qua {os.path.basename(p)}: file nén lồng quá {MAX_NEST} tầng")
                continue
            log(f"Giải nén: {os.path.basename(p)}")
            if extract_archive(p, dest, log, budget):
                depth[os.path.abspath(dest)] = d + 1
                queue.append(dest)
    return sorted(set(found))
