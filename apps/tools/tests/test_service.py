# -*- coding: utf-8 -*-
"""Kiểm thử dịch vụ công cụ: chạy job thật bằng thư viện gốc, qua hàng đợi thư mục như khi triển khai.
Chạy từ apps/tools:  PYTHONPATH=vendor/double_n_tool:. python -m unittest discover -s tests -v"""
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path[:0] = [ROOT, os.path.join(ROOT, "vendor", "double_n_tool"), HERE]

import openpyxl  # noqa: E402
from test_core import make_hq7x  # noqa: E402


def new_env():
    data = tempfile.mkdtemp(prefix="tools_")
    env = dict(os.environ, TOOLS_DATA=data, APPDATA=os.path.join(data, "state"), PYTHONPATH=os.pathsep.join(sys.path))
    os.makedirs(os.path.join(data, "jobs"))
    return data, env


def submit(data, jid, mode, make_inputs, options=None, extra=None):
    jd = os.path.join(data, "jobs", jid)
    os.makedirs(os.path.join(jd, "in"))
    make_inputs(os.path.join(jd, "in"))
    req = {"mode": mode, "options": options or {}, **(extra or {})}
    tmp = os.path.join(jd, "request.tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(req, f)
    os.replace(tmp, os.path.join(jd, "request.json"))
    return jd


def status(jd):
    with open(os.path.join(jd, "status.json"), encoding="utf-8") as f:
        return json.load(f)


class RunJob(unittest.TestCase):
    def run_job(self, data, env, jd):
        r = subprocess.run([sys.executable, "-m", "tools_service.run_job", jd], cwd=ROOT, env=env, capture_output=True, text=True, timeout=120)
        return r

    def test_tokhai_end_to_end(self):
        data, env = new_env()

        def inputs(d):
            make_hq7x(os.path.join(d, "a.xlsx"), so_tk="308592745330")
            make_hq7x(os.path.join(d, "b.xlsx"), so_tk="308592745331")
            make_hq7x(os.path.join(d, "dup.xlsx"), so_tk="308592745330")      # trùng số tờ khai
        jd = submit(data, "j1", "tokhai", inputs)
        r = self.run_job(data, env, jd)
        self.assertEqual(r.returncode, 0, r.stderr)
        st = status(jd)
        self.assertEqual(st["state"], "done", st)
        self.assertIn("2 tờ khai", st["message"])
        self.assertIn("1 tờ khai trùng", st["message"])
        out = os.path.join(jd, "out", "result.xlsx")
        self.assertTrue(os.path.isfile(out))
        wb = openpyxl.load_workbook(out)
        self.assertEqual(wb.sheetnames, ["THEO DÕI HỒ SƠ", "TỔNG HỢP", "KIỂM TRA"])
        self.assertFalse(os.path.exists(os.path.join(jd, "in")), "file nguồn phải bị xóa sau khi xong")
        self.assertEqual(st["result"]["name"], "THEO_DOI_HO_SO_XNK.xlsx")
        self.assertNotIn(data, "\n".join(st["log"]), "nhật ký không được lộ đường dẫn máy chủ")

    def test_error_is_reported_not_crash(self):
        data, env = new_env()
        jd = submit(data, "j2", "tokhai", lambda d: open(os.path.join(d, "x.txt"), "w").write("khong phai excel"))
        self.run_job(data, env, jd)
        st = status(jd)
        self.assertEqual(st["state"], "error")
        self.assertIn("Excel", st["error"])

    def test_invalid_mode_and_bad_fx_path(self):
        data, env = new_env()
        jd = submit(data, "j3", "hack", lambda d: None)
        self.run_job(data, env, jd)
        self.assertEqual(status(jd)["state"], "error")
        jd = submit(data, "j4", "fct", lambda d: None, extra={"fxFile": "/etc/passwd"})
        self.run_job(data, env, jd)
        st = status(jd)
        self.assertEqual(st["state"], "error")
        self.assertIn("tỷ giá", st["error"])

    def test_cancel(self):
        data, env = new_env()
        jd = submit(data, "j5", "tokhai", lambda d: make_hq7x(os.path.join(d, "a.xlsx")))
        open(os.path.join(jd, "cancel"), "w").close()
        self.run_job(data, env, jd)
        self.assertEqual(status(jd)["state"], "cancelled")


class Worker(unittest.TestCase):
    def test_worker_picks_up_job_and_cleans_expired(self):
        data, env = new_env()
        env["TOOLS_RETENTION_DAYS"] = "1"
        old = os.path.join(data, "jobs", "old")
        os.makedirs(old)
        with open(os.path.join(old, "status.json"), "w") as f:
            json.dump({"state": "done", "finishedAt": time.time() - 3 * 86400}, f)
        jd = submit(data, "w1", "tokhai", lambda d: make_hq7x(os.path.join(d, "a.xlsx")))
        p = subprocess.Popen([sys.executable, "-m", "tools_service.worker"], cwd=ROOT, env=env)
        try:
            for _ in range(60):
                time.sleep(0.5)
                if os.path.exists(os.path.join(jd, "status.json")) and status(jd).get("finishedAt"):
                    break
            st = status(jd)
            self.assertEqual(st["state"], "done", st)
            self.assertFalse(os.path.exists(old), "job hết hạn phải bị dọn")
        finally:
            p.kill()
            p.wait()

    def test_recover_marks_interrupted_job(self):
        data, env = new_env()
        jd = os.path.join(data, "jobs", "r1")
        os.makedirs(os.path.join(jd, "in"))
        with open(os.path.join(jd, "status.json"), "w") as f:
            json.dump({"state": "running", "log": []}, f)
        os.environ["TOOLS_DATA"] = data
        from tools_service import paths, worker
        paths.DATA, paths.JOBS = data, os.path.join(data, "jobs")
        worker.recover()
        self.assertEqual(status(jd)["state"], "error")
        self.assertFalse(os.path.exists(os.path.join(jd, "in")))


if __name__ == "__main__":
    unittest.main()
