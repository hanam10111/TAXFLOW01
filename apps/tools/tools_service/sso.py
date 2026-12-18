# -*- coding: utf-8 -*-
"""Cookie đăng nhập một lần (SSO) do API TaxFlow cấp cho TaxAI. Định dạng: base64url(JSON).HMAC-SHA256(hex).

Khóa = HMAC(JWT_SECRET, "taxflow-taxai-sso") — khác khóa JWT thật để lộ cookie này không dùng được cho việc khác."""
import base64
import hashlib
import hmac
import json
import os
import time


def key(secret=None):
    secret = secret or os.environ.get("JWT_SECRET", "")
    return hmac.new(secret.encode(), b"taxflow-taxai-sso", hashlib.sha256).digest()


def _b64(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def sign(payload, secret=None):
    body = _b64(json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode())
    return body + "." + hmac.new(key(secret), body.encode(), hashlib.sha256).hexdigest()


def verify(token, secret=None, now=None):
    """Trả về payload nếu hợp lệ và chưa hết hạn, ngược lại None."""
    try:
        body, mac = (token or "").split(".", 1)
        good = hmac.new(key(secret), body.encode(), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(mac, good):
            return None
        payload = json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))
        if not isinstance(payload, dict) or float(payload.get("e", 0)) < (now or time.time()):
            return None
        return payload
    except Exception:       # noqa: BLE001
        return None
