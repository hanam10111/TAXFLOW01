# -*- coding: utf-8 -*-
import json
import os
import tempfile

DATA = os.environ.get("TOOLS_DATA", "/data/tools")
JOBS = os.path.join(DATA, "jobs")
RETENTION_DAYS = int(os.environ.get("TOOLS_RETENTION_DAYS", "14"))
JOB_TIMEOUT = int(os.environ.get("TOOLS_JOB_TIMEOUT", "3600"))
CONCURRENCY = int(os.environ.get("TOOLS_CONCURRENCY", "2"))


def job_dir(job_id):
    return os.path.join(JOBS, job_id)


def read_json(path, default=None):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


def write_json(path, obj):
    """Ghi nguyên tử (tmp + rename) để API đọc không bao giờ thấy file dở dang."""
    d = os.path.dirname(path)
    fd, tmp = tempfile.mkstemp(prefix=".tmp-", dir=d)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(obj, f, ensure_ascii=False)
        os.chmod(tmp, 0o644)
        os.replace(tmp, path)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise
