# -*- coding: utf-8 -*-
"""Kiểm thử cổng SSO của TaxAI. Cần: JWT_SECRET, TOOLS_DATA (thư mục tạm).  Mất vài giây để nạp CSDL luật (20 MB nén)."""
import os
import sys
import tempfile
import time
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
os.environ["TOOLS_DATA"] = tempfile.mkdtemp(prefix="taxai_")
os.environ["JWT_SECRET"] = "x" * 40
sys.path[:0] = [ROOT]

from werkzeug.test import Client  # noqa: E402

from tools_service import sso  # noqa: E402
from tools_service.taxai_host import application  # noqa: E402


def tok(k="org1:u1", em="a@x.vn", r="user", e=None):
    return sso.sign({"k": k, "em": em, "r": r, "e": e or time.time() + 600})


class SsoGate(unittest.TestCase):
    def client(self, token=None):
        c = Client(application)
        if token:
            c.set_cookie("taxai_sso", token, domain="localhost", path="/taxai")
        return c

    def test_verify(self):
        self.assertIsNotNone(sso.verify(tok()))
        self.assertIsNone(sso.verify(tok(e=time.time() - 5)))
        t = tok()
        self.assertIsNone(sso.verify(t[:-2] + "00"))
        self.assertIsNone(sso.verify("rác"))
        self.assertIsNone(sso.verify(sso.sign({"k": "a", "e": time.time() + 99}, secret="khác" * 10)))

    def test_requires_cookie(self):
        c = self.client()
        r = c.get("/taxai/")
        self.assertEqual(r.status_code, 401)
        r = c.get("/taxai/api/stats")
        self.assertEqual(r.status_code, 401)
        self.assertEqual(c.get("/healthz").status_code, 200)
        self.assertEqual(c.get("/").status_code, 404)

    def test_no_trailing_slash_does_not_redirect(self):
        r = self.client(tok()).get("/taxai")
        self.assertEqual(r.status_code, 200)

    def test_index_paths_rewritten(self):
        r = self.client(tok()).get("/taxai/")
        self.assertEqual(r.status_code, 200)
        html = r.get_data(as_text=True)
        self.assertIn("/taxai/api/", html)
        self.assertNotRegex(html, r"""["'`]/api/""")
        self.assertNotRegex(html, r"""["'`]/templates/""")

    def test_api_and_user_isolation(self):
        a, b = self.client(tok("o:a", "a@x.vn")), self.client(tok("o:b", "b@x.vn", r="admin"))
        self.assertEqual(a.get("/taxai/api/me").get_json()["email"], "a@x.vn")
        self.assertEqual(b.get("/taxai/api/me").get_json()["role"], "data_admin")
        st = a.get("/taxai/api/stats")
        self.assertEqual(st.status_code, 200)
        self.assertEqual(st.get_json()["docs"], 97)
        # a hỏi → hội thoại của a; b (kể cả quản trị) không đọc được
        r = a.post("/taxai/api/ask", json={"question": "Thuế suất GTGT phổ biến là bao nhiêu?"})
        self.assertEqual(r.status_code, 200, r.get_data(as_text=True)[:300])
        conv = r.get_json()["conv_id"]
        self.assertEqual(a.get(f"/taxai/api/conversations/{conv}").status_code, 200)
        self.assertEqual(b.get(f"/taxai/api/conversations/{conv}").status_code, 404)

    def test_local_auth_blocked_and_same_email_other_org(self):
        c = self.client(tok("o:c", "c@x.vn"))
        self.assertEqual(c.post("/taxai/api/register", json={"email": "z@x.vn", "password": "12345678"}).status_code, 403)
        self.assertEqual(c.post("/taxai/api/login", json={"email": "admin@local", "password": "x"}).status_code, 403)
        d = self.client(tok("o2:c", "c@x.vn"))               # cùng email ở tổ chức khác: tài khoản riêng
        e1 = c.get("/taxai/api/me").get_json()
        e2 = d.get("/taxai/api/me").get_json()
        self.assertNotEqual(e1["id"], e2["id"])

    def test_calc_and_template_download(self):
        c = self.client(tok())
        self.assertEqual(c.get("/taxai/api/templates").status_code, 200)
        self.assertEqual(c.get("/taxai/templates/01_Bang_tinh_thue_TNCN_tien_luong.xlsx").status_code, 200)
        self.assertEqual(c.get("/taxai/templates/../app.py").status_code, 404)


if __name__ == "__main__":
    unittest.main()
