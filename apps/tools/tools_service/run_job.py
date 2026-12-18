# -*- coding: utf-8 -*-
"""Chạy MỘT công việc trong tiến trình riêng:  python -m tools_service.run_job <thư mục job>

Đọc request.json, ghi status.json (tiến độ, nhật ký, kết quả). File nguồn bị xóa ngay khi xong (chỉ giữ kết quả)."""
import os
import shutil
import sys
import time
import traceback

from . import jobs, paths

MAX_LOG = 400


class State:
    def __init__(self, jdir, req):
        self.jdir = jdir
        self.f = os.path.join(jdir, "status.json")
        self.s = {"id": os.path.basename(jdir), "state": "running", "progress": {"done": 0, "total": 0}, "log": [],
                  "message": None, "error": None, "result": None, "startedAt": time.time(), "finishedAt": None, "pid": os.getpid()}
        self._last = 0.0
        self.flush(force=True)

    def flush(self, force=False):
        now = time.time()
        if force or now - self._last > 0.4:
            self._last = now
            paths.write_json(self.f, self.s)

    def log(self, msg=""):
        msg = str(msg).replace(self.jdir + os.sep, "").replace(self.jdir, "")      # không lộ đường dẫn máy chủ cho người dùng
        for line in msg.splitlines() or [""]:
            self.s["log"].append(line[:500])
        if len(self.s["log"]) > MAX_LOG:
            self.s["log"] = self.s["log"][:20] + ["… (lược bớt) …"] + self.s["log"][-(MAX_LOG - 21):]
        self.flush()

    def progress(self, done, total):
        self.s["progress"] = {"done": int(done), "total": int(total)}
        self.flush()


def main(jdir):
    try:                                       # giới hạn kích thước một file ghi ra (chống zip bomb làm đầy ổ đĩa)
        import resource
        lim = int(os.environ.get("TOOLS_MAX_FILE_MB", "2048")) * 1024 * 1024
        resource.setrlimit(resource.RLIMIT_FSIZE, (lim, lim))
    except Exception:
        pass
    req = paths.read_json(os.path.join(jdir, "request.json"), {})
    st = State(jdir, req)
    from common import Cancelled
    cancel_flag = os.path.join(jdir, "cancel")
    cancel = lambda: os.path.exists(cancel_flag)  # noqa: E731
    mode = req.get("mode")
    try:
        if mode not in jobs.MODES:
            raise RuntimeError("Chế độ không hợp lệ.")
        out_dir = os.path.join(jdir, "out")
        os.makedirs(out_dir, exist_ok=True)
        out = os.path.join(out_dir, "ocr.json" if mode == "ocr" else "result.xlsx")
        opts = dict(req.get("options") or {})
        fx = req.get("fxFile")
        if fx:
            real = os.path.realpath(fx)
            if not real.startswith(os.path.realpath(paths.JOBS) + os.sep) or not os.path.isfile(real):
                raise RuntimeError("File tỷ giá không hợp lệ hoặc đã bị xóa.")
            opts["fx_file"] = real
        in_dir = os.path.join(jdir, "in")
        msg = jobs.run_mode(mode, [in_dir], out, st.log, st.progress, cancel, opts)
        st.s.update(state="done", message=msg,
                    result={"file": os.path.basename(out), "name": jobs.MODES[mode][0], "size": os.path.getsize(out)})
    except Cancelled:
        st.s.update(state="cancelled", message="Đã dừng theo yêu cầu.")
    except Exception as e:  # noqa: BLE001
        st.log(f"✗ {e}")
        sys.stderr.write(traceback.format_exc())
        st.s.update(state="error", error=str(e) or e.__class__.__name__)
    finally:
        shutil.rmtree(os.path.join(jdir, "in"), ignore_errors=True)      # không giữ lại hồ sơ nguồn của khách
        st.s["finishedAt"] = time.time()
        st.flush(force=True)


if __name__ == "__main__":
    main(sys.argv[1])
