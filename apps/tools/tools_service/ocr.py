# -*- coding: utf-8 -*-
"""Trích văn bản từ MỘT tệp (PDF/ảnh) cho luồng AI/OCR của TaxFlow.

- PDF có lớp chữ: lấy trực tiếp bằng pdfplumber (nguồn "text-layer", độ tin cậy 1.0 — không phải đoán).
- Trang không có chữ (bản quét) và ảnh: nhận dạng bằng RapidOCR NẾU đã cài; nếu chưa cài thì ghi nhận rõ trang đó
  "chưa nhận dạng được" (source = "none"), KHÔNG bịa văn bản.
Kết quả ghi ra out/ocr.json; tệp nguồn do run_job xóa sau khi xong."""
import os

MIN_TEXT = 20                                   # ít hơn số ký tự này coi là trang không có lớp chữ
MAX_PAGES = int(os.environ.get("OCR_MAX_PAGES", "100"))
IMAGE_EXTS = (".png", ".jpg", ".jpeg", ".tif", ".tiff", ".bmp", ".webp")
_ENGINE = {"obj": None, "tried": False}


def _engine():
    if not _ENGINE["tried"]:
        _ENGINE["tried"] = True
        try:
            from rapidocr_onnxruntime import RapidOCR
            _ENGINE["obj"] = RapidOCR()
        except Exception:                        # noqa: BLE001 — thư viện chưa cài hoặc thiếu model
            _ENGINE["obj"] = None
    return _ENGINE["obj"]


def engine_name():
    return "rapidocr" if _engine() is not None else None


def _ocr_image(pil_image):
    """Trả về (text, confidence) hoặc None nếu chưa có engine."""
    eng = _engine()
    if eng is None:
        return None
    import numpy as np
    arr = np.array(pil_image.convert("RGB"))
    res, _ = eng(arr)
    if not res:
        return "", 0.0
    lines = []
    for box, text, score in res:
        ys = [p[1] for p in box]
        xs = [p[0] for p in box]
        lines.append((sum(ys) / 4.0, min(xs), str(text), float(score)))
    lines.sort(key=lambda t: (round(t[0] / 12.0), t[1]))        # gom các chữ cùng một dòng, rồi trái → phải
    rows, cur, cur_y = [], [], None
    for y, x, t, s in lines:
        if cur_y is not None and abs(y - cur_y) > 12:
            rows.append(" ".join(c[0] for c in cur)); cur = []
        cur.append((t, s)); cur_y = y
    if cur:
        rows.append(" ".join(c[0] for c in cur))
    conf = sum(l[3] for l in lines) / len(lines)
    return "\n".join(rows), round(conf, 4)


def run_ocr(inputs, out, log, progress, cancel, opts):
    from common import Cancelled
    in_dir = inputs[0]
    files = sorted(f for f in os.listdir(in_dir) if os.path.isfile(os.path.join(in_dir, f)))
    if len(files) != 1:
        raise RuntimeError("Mỗi lượt nhận dạng chỉ xử lý đúng một tệp.")
    name = files[0]
    path = os.path.join(in_dir, name)
    ext = os.path.splitext(name)[1].lower()
    pages, warnings, used = [], [], set()

    def check():
        if cancel():
            raise Cancelled()

    if ext == ".pdf":
        import pdfplumber
        with pdfplumber.open(path) as pdf:
            total = len(pdf.pages)
            if total > MAX_PAGES:
                warnings.append(f"Tệp có {total} trang, chỉ xử lý {MAX_PAGES} trang đầu.")
            n_do = min(total, MAX_PAGES)
            progress(0, n_do)
            for i in range(n_do):
                check()
                page = pdf.pages[i]
                text = (page.extract_text() or "").strip()
                if len(text) >= MIN_TEXT:
                    pages.append({"n": i + 1, "source": "text-layer", "confidence": 1.0, "text": text}); used.add("pdfplumber")
                else:
                    got = None
                    if _engine() is not None:
                        got = _ocr_image(page.to_image(resolution=200).original)
                    if got is None:
                        pages.append({"n": i + 1, "source": "none", "confidence": None, "text": text})
                        warnings.append(f"Trang {i + 1} là bản quét nhưng máy chủ chưa cài bộ nhận dạng (RapidOCR) — chưa có chữ.")
                    else:
                        pages.append({"n": i + 1, "source": "ocr", "confidence": got[1], "text": got[0]}); used.add("rapidocr")
                progress(i + 1, n_do)
                log(f"Trang {i + 1}/{n_do}: {pages[-1]['source']}")
    elif ext in IMAGE_EXTS:
        from PIL import Image
        Image.MAX_IMAGE_PIXELS = 120_000_000
        progress(0, 1)
        with Image.open(path) as im:
            got = _ocr_image(im)
        if got is None:
            pages.append({"n": 1, "source": "none", "confidence": None, "text": ""})
            warnings.append("Máy chủ chưa cài bộ nhận dạng ảnh (RapidOCR) — chưa có chữ.")
        else:
            pages.append({"n": 1, "source": "ocr", "confidence": got[1], "text": got[0]}); used.add("rapidocr")
        progress(1, 1)
    else:
        raise RuntimeError("Định dạng tệp không được hỗ trợ cho nhận dạng chữ.")

    confs = [p["confidence"] for p in pages if p["confidence"] is not None]
    import json
    with open(out, "w", encoding="utf-8") as f:
        json.dump({"engine": "+".join(sorted(used)) or "none", "pages": pages, "warnings": warnings,
                   "avgConfidence": round(sum(confs) / len(confs), 4) if confs else None}, f, ensure_ascii=False)
    got_n = sum(1 for p in pages if p["source"] != "none")
    return f"Đã lấy chữ từ {got_n}/{len(pages)} trang." + (f" ⚠ {len(warnings)} cảnh báo." if warnings else "")
