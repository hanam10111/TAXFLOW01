# -*- coding: utf-8 -*-
"""Các chế độ xử lý của DOUBLE N TOOL, gọi trực tiếp thư viện gốc (không dùng giao diện Tkinter).

Logic các hàm job_* lấy từ double_n_tool.py v1.4.0 (bản gốc phụ thuộc Tkinter nên không import được trên máy chủ)."""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
VENDOR = os.path.join(os.path.dirname(HERE), "vendor", "double_n_tool")
if VENDOR not in sys.path:
    sys.path.insert(0, VENDOR)

MODES = {
    # mode: (tên file kết quả gợi ý, đuôi file nguồn chấp nhận)
    "tokhai": ("THEO_DOI_HO_SO_XNK.xlsx", (".xlsx", ".xlsm", ".zip", ".rar", ".7z")),
    "fct": ("HoaDon_NhaThau_FCT.xlsx", (".pdf", ".zip", ".rar", ".7z")),
    "tygia": ("TyGia_NganHang.xlsx", (".pdf", ".xlsx", ".xlsm", ".csv", ".txt", ".zip", ".rar", ".7z")),
    "vat": ("BangKe_MuaVao_BanRa.xlsx", (".pdf", ".zip", ".rar", ".7z")),
    "basic": ("HoaDon_Meta.xlsx", (".pdf", ".zip", ".rar", ".7z")),
    "tax": ("HoaDon_Meta_KhaiThue.xlsx", (".pdf", ".zip", ".rar", ".7z")),
    # Nội bộ cho luồng AI/OCR của TaxFlow (API không cho người dùng gọi trực tiếp như một công cụ)
    "ocr": ("ocr.json", (".pdf", ".png", ".jpg", ".jpeg", ".tif", ".tiff", ".bmp", ".webp")),
}


def run_mode(mode, inputs, out, log, progress, cancel, opts):
    """Chạy một chế độ, trả về câu tóm tắt cho người dùng."""
    if mode == "tokhai":
        import to_khai
        r = to_khai.run_to_khai(inputs, out, log, progress, cancel)
        msg = f"Đã trích xuất {r['ok']} tờ khai — tổng trị giá {r['usd']:,.2f} USD."
        extra = []
        if r["duplicates"]:
            extra.append(f"{r['duplicates']} tờ khai trùng đã loại")
        if r["errors"]:
            extra.append(f"{r['errors']} file lỗi")
        if r["warnings"]:
            extra.append(f"{r['warnings']} cảnh báo thiếu dữ liệu")
        if extra:
            msg += "\n⚠ " + " · ".join(extra) + "\n→ Xem chi tiết ở sheet KIỂM TRA trong file Excel."
        return msg
    if mode == "fct":
        import invoice_any
        n = invoice_any.run_invoices(inputs, out, log, progress, cancel, opts.get("fx_file", ""), opts.get("fx_bank", ""))
        return f"Đã xử lý xong {n} chứng từ — mở sheet 'Cần rà soát' để kiểm tra các chứng từ độ tin cậy thấp."
    if mode == "tygia":
        import fx_any
        n = fx_any.run_fx(inputs, out, log, progress, cancel)
        return f"Đã trích xuất {n} bảng tỷ giá theo ngày — dùng sheet 'Tra cứu tỷ giá' để tra nhanh."
    if mode in ("vat", "basic", "tax"):
        import engine
        n = engine.run(inputs, out, mode, log, progress, opts.get("mst", ""), opts.get("kind", "auto"))
        return f"Đã xử lý xong {n} chứng từ."
    if mode == "ocr":
        from . import ocr
        return ocr.run_ocr(inputs, out, log, progress, cancel, opts)
    raise ValueError(f"Chế độ không hợp lệ: {mode}")
