# -*- coding: utf-8 -*-
import datetime
import re
from urllib.parse import urlparse

STATUSES = ["Còn hiệu lực", "Có hiệu lực một phần", "Chưa có hiệu lực", "Hết hiệu lực toàn bộ", "Hết hiệu lực một phần",
            "Đã được thay thế", "Đã bị bãi bỏ", "Tạm ngưng hiệu lực", "Chưa xác minh"]
UNVERIFIED = "Chưa xác minh"
REL_TYPES = ["Sửa đổi", "Bổ sung", "Thay thế", "Bãi bỏ", "Hướng dẫn thi hành", "Hợp nhất", "Viện dẫn", "Liên quan"]
# Loại quan hệ làm thay đổi hiệu lực của văn bản đích (chỉ tính khi đã được xác minh)
EFFECT_RELS = ("Thay thế", "Bãi bỏ")

# Tên miền được coi là nguồn chính thức. So khớp đúng tên miền hoặc tên miền con (không so khớp theo chuỗi con).
OFFICIAL_DOMAINS = ("vbpl.vn", "phapluat.gov.vn", "chinhphu.vn", "quochoi.vn", "gov.vn")


def is_official_url(url):
    try:
        u = urlparse((url or "").strip())
    except ValueError:
        return False
    if u.scheme not in ("http", "https") or not u.hostname:
        return False
    h = u.hostname.lower().rstrip(".")
    return any(h == d or h.endswith("." + d) for d in OFFICIAL_DOMAINS)


def norm_so_hieu(s):
    s = re.sub(r"\s+", "", (s or "")).upper().replace("–", "-").replace("—", "-")
    return s


def parse_date(s):
    """YYYY-MM-DD hợp lệ -> date, ngược lại None."""
    if not s or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(s)):
        return None
    try:
        return datetime.date.fromisoformat(s)
    except ValueError:
        return None


def now_iso():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
