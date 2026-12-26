# -*- coding: utf-8 -*-
"""Vòng lặp nhận việc: quét thư mục jobs/, mỗi job có request.json mà chưa có status.json thì nhận và chạy
trong một tiến trình con (lỗi/hết bộ nhớ khi đọc PDF chỉ làm hỏng đúng job đó). Không cần cổng mạng.

Chạy:  python -m tools_service.worker"""
import logging
import os
import shutil
import subprocess
import sys
import time

from . import paths
from .platform_ops import purge_org

log = logging.getLogger("tools.worker")
CANCEL_GRACE = 60          # giây: sau khi có yêu cầu dừng mà tiến trình vẫn chạy thì buộc dừng


def claim(jdir):
    """Nhận job nguyên tử: tạo status.json bằng O_EXCL; ai tạo được trước thì chạy."""
    try:
        fd = os.open(os.path.join(jdir, "status.json"), os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o644)
    except FileExistsError:
        return False
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write('{"state":"running","progress":{"done":0,"total":0},"log":[],"message":null,"error":null,"result":null}')
    return True


def recover():
    """Khởi động lại giữa chừng: job đang 'running' mà không còn tiến trình → đánh dấu lỗi để người dùng chạy lại."""
    if not os.path.isdir(paths.JOBS):
        return
    for name in os.listdir(paths.JOBS):
        jd = paths.job_dir(name)
        st = paths.read_json(os.path.join(jd, "status.json"))
        if st and st.get("state") == "running" and not st.get("finishedAt"):
            st.update(state="error", error="Bị gián đoạn do dịch vụ khởi động lại. Hãy chạy lại.", finishedAt=time.time())
            shutil.rmtree(os.path.join(jd, "in"), ignore_errors=True)
            paths.write_json(os.path.join(jd, "status.json"), st)


def cleanup():
    """Xóa job đã hết hạn lưu trữ."""
    if not os.path.isdir(paths.JOBS):
        return
    limit = time.time() - paths.RETENTION_DAYS * 86400
    for name in os.listdir(paths.JOBS):
        jd = paths.job_dir(name)
        try:
            st = paths.read_json(os.path.join(jd, "status.json"), {}) or {}
            ref = st.get("finishedAt") or os.path.getmtime(jd)
            finished = bool(st.get("finishedAt")) or not st       # chưa có status = chưa từng chạy (job mồ côi)
            if finished and ref < limit:
                shutil.rmtree(jd, ignore_errors=True)
        except Exception:      # noqa: BLE001
            pass


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    os.makedirs(paths.JOBS, exist_ok=True)
    recover()
    running = {}        # job_id -> (Popen, started)
    last_clean = 0.0
    last_purge = 0.0
    log.info("Worker sẵn sàng (đồng thời tối đa %s, lưu kết quả %s ngày)", paths.CONCURRENCY, paths.RETENTION_DAYS)
    while True:
        now = time.time()
        for jid, (p, t0) in list(running.items()):
            jd = paths.job_dir(jid)
            code = p.poll()
            if code is not None:
                if code != 0:
                    st = paths.read_json(os.path.join(jd, "status.json"), {}) or {}
                    if st.get("state") == "running":
                        st.update(state="error", error="Tiến trình xử lý bị dừng đột ngột (có thể hết bộ nhớ hoặc file quá lớn).", finishedAt=now)
                        shutil.rmtree(os.path.join(jd, "in"), ignore_errors=True)
                        paths.write_json(os.path.join(jd, "status.json"), st)
                del running[jid]
                continue
            cf = os.path.join(jd, "cancel")
            too_long = now - t0 > paths.JOB_TIMEOUT
            force_cancel = os.path.exists(cf) and now - os.path.getmtime(cf) > CANCEL_GRACE
            if too_long or force_cancel:
                p.kill()
                p.wait()
                st = paths.read_json(os.path.join(jd, "status.json"), {}) or {}
                st.update(state="cancelled" if force_cancel else "error", finishedAt=now,
                          error=None if force_cancel else "Quá thời gian xử lý tối đa.", message="Đã dừng." if force_cancel else None)
                shutil.rmtree(os.path.join(jd, "in"), ignore_errors=True)
                paths.write_json(os.path.join(jd, "status.json"), st)
                del running[jid]
        if len(running) < paths.CONCURRENCY and os.path.isdir(paths.JOBS):
            pending = []
            for name in os.listdir(paths.JOBS):
                jd = paths.job_dir(name)
                rq = os.path.join(jd, "request.json")
                if name not in running and os.path.isfile(rq) and not os.path.exists(os.path.join(jd, "status.json")):
                    pending.append((os.path.getmtime(rq), name))
            for _, name in sorted(pending):
                if len(running) >= paths.CONCURRENCY:
                    break
                jd = paths.job_dir(name)
                if os.path.exists(os.path.join(jd, "cancel")):        # hủy khi còn xếp hàng
                    paths.write_json(os.path.join(jd, "status.json"), {"state": "cancelled", "progress": {"done": 0, "total": 0}, "log": [], "message": "Đã hủy trước khi chạy.", "error": None, "result": None, "finishedAt": time.time()})
                    shutil.rmtree(os.path.join(jd, "in"), ignore_errors=True)
                    continue
                if claim(jd):
                    log.info("Chạy job %s", name)
                    running[name] = (subprocess.Popen([sys.executable, "-m", "tools_service.run_job", jd], cwd=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), now)
        if now - last_purge > 30:
            last_purge = now
            purge_org.process_requests(paths.DATA)
        if now - last_clean > 3600:
            last_clean = now
            cleanup()
        time.sleep(1)


if __name__ == "__main__":
    main()
