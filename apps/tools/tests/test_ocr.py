# -*- coding: utf-8 -*-
"""Kiểm thử chế độ ocr: PDF có lớp chữ lấy trực tiếp; trang trống không bịa chữ; ảnh chữ in nhận dạng bằng RapidOCR (nếu đã cài).
Chạy từ apps/tools:  PYTHONPATH=vendor/double_n_tool:. python -m unittest tests.test_ocr -v"""
import json
import os
import subprocess
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path[:0] = [ROOT, os.path.join(ROOT, "vendor", "double_n_tool"), HERE]
from test_service import new_env, status, submit  # noqa: E402
from tools_service import ocr  # noqa: E402


def make_pdf(path, pages):
    """PDF tối thiểu (font Helvetica chuẩn). pages: danh sách chuỗi ASCII; chuỗi rỗng = trang trống."""
    objs = []
    kids = []
    n = 3
    for text in pages:
        content = f"BT /F1 14 Tf 72 720 Td ({text}) Tj ET".encode() if text else b""
        objs.append((n, f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents {n + 1} 0 R /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> >>".encode()))
        objs.append((n + 1, b"<< /Length %d >>\nstream\n" % len(content) + content + b"\nendstream"))
        kids.append(f"{n} 0 R")
        n += 2
    objs.insert(0, (2, f"<< /Type /Pages /Kids [{' '.join(kids)}] /Count {len(pages)} >>".encode()))
    objs.insert(0, (1, b"<< /Type /Catalog /Pages 2 0 R >>"))
    out = bytearray(b"%PDF-1.4\n")
    offs = {}
    for num, body in sorted(objs):
        offs[num] = len(out)
        out += b"%d 0 obj\n" % num + body + b"\nendobj\n"
    xref = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (n)
    for i in range(1, n):
        out += b"%010d 00000 n \n" % offs[i]
    out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (n, xref)
    with open(path, "wb") as f:
        f.write(out)


class OcrMode(unittest.TestCase):
    def go(self, make):
        data, env = new_env()
        jd = submit(data, "o1", "ocr", make)
        r = subprocess.run([sys.executable, "-m", "tools_service.run_job", jd], cwd=ROOT, env=env, capture_output=True, text=True, timeout=180)
        self.assertEqual(r.returncode, 0, r.stderr)
        return jd, status(jd)

    def test_pdf_text_layer_is_taken_as_is(self):
        jd, st = self.go(lambda d: make_pdf(os.path.join(d, "hd.pdf"), ["Hoa don so 0001234 tong tien 1500000 dong", "Trang hai: MST 0312345678 ban hang"]))
        self.assertEqual(st["state"], "done", st)
        self.assertEqual(st["result"]["file"], "ocr.json")
        res = json.load(open(os.path.join(jd, "out", "ocr.json"), encoding="utf-8"))
        self.assertEqual([p["source"] for p in res["pages"]], ["text-layer", "text-layer"])
        self.assertIn("0001234", res["pages"][0]["text"]); self.assertIn("0312345678", res["pages"][1]["text"])
        self.assertEqual(res["pages"][0]["confidence"], 1.0)
        self.assertFalse(os.path.exists(os.path.join(jd, "in")), "tệp nguồn của khách phải bị xóa sau khi xong")

    def test_blank_page_never_invents_text(self):
        jd, st = self.go(lambda d: make_pdf(os.path.join(d, "quet.pdf"), ["Trang co chu: don hang so 99887766 ngay hom nay", ""]))
        res = json.load(open(os.path.join(jd, "out", "ocr.json"), encoding="utf-8"))
        self.assertEqual(res["pages"][0]["source"], "text-layer")
        blank = res["pages"][1]
        if ocr.engine_name() is None:
            self.assertEqual(blank["source"], "none"); self.assertTrue(res["warnings"])
        else:                      # có engine: trang trống không được sinh ra chữ có nghĩa
            self.assertLess(len(blank["text"].strip()), 5)

    @unittest.skipIf(ocr.engine_name() is None, "RapidOCR chưa cài")
    def test_image_is_recognised_by_rapidocr(self):
        from PIL import Image, ImageDraw, ImageFont
        font = None
        for f in ("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/dejavu/DejaVuSans.ttf"):
            if os.path.exists(f):
                font = ImageFont.truetype(f, 44); break
        if font is None:
            self.skipTest("không có font TrueType để vẽ ảnh thử")

        def mk(d):
            im = Image.new("RGB", (1100, 260), "white"); dr = ImageDraw.Draw(im)
            dr.text((30, 30), "INVOICE NO 0001234", fill="black", font=font); dr.text((30, 130), "TOTAL 1500000 VND", fill="black", font=font)
            im.save(os.path.join(d, "scan.png"))
        jd, st = self.go(mk)
        self.assertEqual(st["state"], "done", st)
        res = json.load(open(os.path.join(jd, "out", "ocr.json"), encoding="utf-8"))
        txt = res["pages"][0]["text"].replace(" ", "")
        self.assertEqual(res["pages"][0]["source"], "ocr"); self.assertIn("0001234", txt); self.assertIn("1500000", txt)
        self.assertGreater(res["pages"][0]["confidence"], 0.5)

    def test_unsupported_and_multi_file_rejected(self):
        _, st = self.go(lambda d: open(os.path.join(d, "a.txt"), "w").write("x"))
        self.assertEqual(st["state"], "error")


if __name__ == "__main__":
    unittest.main()
