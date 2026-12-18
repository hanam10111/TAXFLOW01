# -*- coding: utf-8 -*-
"""Chặn "bom nén" và file nén lồng vô hạn khi giải nén file người dùng tải lên (Đợt 5 – bảo mật)."""
import io
import os
import shutil
import sys
import tempfile
import unittest
import zipfile
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(os.path.dirname(HERE), "vendor", "double_n_tool")]
import common  # noqa: E402


def zip_bytes(files):
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w", zipfile.ZIP_DEFLATED) as z:
        for n, d in files.items():
            z.writestr(n, d)
    return b.getvalue()


class ArchiveLimits(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp()
        self.logs = []

    def tearDown(self):
        shutil.rmtree(self.d, ignore_errors=True)

    def run_walk(self, path, **env):
        tmp = os.path.join(self.d, "tmp")
        os.makedirs(tmp)
        with mock.patch.dict(os.environ, env):
            return common.walk_collect([path], tmp, self.logs.append, (".pdf",)), tmp

    def test_normal_zip_still_works(self):
        p = os.path.join(self.d, "ok.zip")
        open(p, "wb").write(zip_bytes({"a/x.pdf": b"%PDF-1.4 hello", "b/y.txt": b"t"}))
        found, _ = self.run_walk(p)
        self.assertEqual([os.path.basename(f) for f in found], ["x.pdf"])

    def test_zip_bomb_refused_before_extraction(self):
        p = os.path.join(self.d, "bomb.zip")
        open(p, "wb").write(zip_bytes({"big.pdf": b"\0" * (30 * 2**20)}))     # ~30 KB nén → 30 MB bung ra
        found, tmp = self.run_walk(p, TOOLS_MAX_EXTRACT_MB="10")
        self.assertEqual(found, [])
        self.assertTrue(any("vượt giới hạn" in l for l in self.logs), self.logs)
        self.assertEqual(sum(len(f) for _, _, f in os.walk(tmp)), 0)           # chưa ghi gì ra đĩa

    def test_too_many_files_refused(self):
        p = os.path.join(self.d, "many.zip")
        open(p, "wb").write(zip_bytes({f"f{i}.pdf": b"x" for i in range(60)}))
        found, _ = self.run_walk(p, TOOLS_MAX_EXTRACT_FILES="50")
        self.assertEqual(found, [])
        self.assertTrue(any("số file" in l for l in self.logs), self.logs)

    def test_budget_is_shared_across_nested_archives(self):
        inner = zip_bytes({"a.pdf": b"x" * (6 * 2**20)})
        outer = zip_bytes({"i1.zip": inner, "i2.zip": inner})
        p = os.path.join(self.d, "outer.zip")
        open(p, "wb").write(outer)
        found, _ = self.run_walk(p, TOOLS_MAX_EXTRACT_MB="10")                  # mỗi cái 6 MB: 1 cái qua, cái thứ 2 vượt tổng
        self.assertEqual(len(found), 1)
        self.assertTrue(any("vượt giới hạn" in l for l in self.logs), self.logs)

    def test_deep_nesting_refused(self):
        data = zip_bytes({"leaf.pdf": b"%PDF"})
        for i in range(7):
            data = zip_bytes({f"n{i}.zip": data})
        p = os.path.join(self.d, "deep.zip")
        open(p, "wb").write(data)
        found, _ = self.run_walk(p)
        self.assertEqual(found, [])
        self.assertTrue(any("lồng quá" in l for l in self.logs), self.logs)

    def test_path_traversal_entries_skipped(self):
        p = os.path.join(self.d, "evil.zip")
        open(p, "wb").write(zip_bytes({"../../evil.pdf": b"x", "ok.pdf": b"y"}))
        found, tmp = self.run_walk(p)
        self.assertEqual([os.path.basename(f) for f in found], ["ok.pdf"])
        self.assertFalse(os.path.exists(os.path.join(self.d, "evil.pdf")))


if __name__ == "__main__":
    unittest.main()
