# -*- coding: utf-8 -*-
"""Xác định lĩnh vực/yêu cầu (bước 2–3 của Master Agent). Quy tắc xác định, có thể giải thích được; không dùng AI để định tuyến."""
import re

from . import calc_agent
from .text import norm

FORM_CODE = re.compile(r"(?<![\w/])(\d{1,3}(?:[/\-][a-z][a-z0-9]*(?:[/\-][a-z0-9]+)*)+)(?![\w])")

TOOL_HINT = {
    "invoice": "Đọc, tổng hợp, đối chiếu hóa đơn/bảng kê phải tải file lên: dùng mục Công cụ → \"Bảng kê GTGT\", \"Hóa đơn nước ngoài\" hoặc \"Hóa đơn Meta\". Trợ lý hỏi đáp này không đọc file hóa đơn.",
    "document": "Phân loại/kiểm tra tính đầy đủ của hồ sơ, trích xuất nội dung file phải tải file lên: dùng mục Công cụ (Tờ khai hải quan, Bảng kê GTGT…). Trợ lý hỏi đáp này không đọc file.",
}


def classify(text):
    """Trả (intent, lý do, chi tiết). intent ∈ calc | form | invoice | accounting | document | legal."""
    t = norm(text)
    hit = calc_agent.detect(text)
    if hit:
        return "calc", f"Câu hỏi có số liệu và khớp công thức '{hit[0]}'", {"formula_id": hit[0], "auto": hit[1]}
    codes = [c.upper() for c in FORM_CODE.findall(t)]
    if codes or re.search(r"mau so \d|bieu mau|mau to khai|lap to khai|cau truc (cua )?(to khai|mau)|chi tieu (tren|cua|trong) (to khai|mau)|(to khai|mau).{0,25}gom (nhung )?(chi tieu|phu luc)", t):
        return "form", "Hỏi về mẫu/tờ khai/biểu mẫu", {"codes": codes}
    if re.search(r"hoa don", t) and re.search(r"\bdoc\b|trich xuat|xml|ocr|tong hop|bang ke|doi chieu|kiem tra|trung|bat thuong|tai len|\bfile\b", t) and not re.search(r"quy dinh|dieu kien|khi nao|nghi dinh|thong tu", t):
        return "invoice", "Yêu cầu xử lý hóa đơn (cần file)", {}
    if re.search(r"hach toan|dinh khoan|but toan|ket chuyen|tai khoan \d{3}|\b(no|co) tk\b", t):
        return "accounting", "Hỏi về hạch toán/kế toán", {}
    if re.search(r"phan loai (tai lieu|chung tu|ho so)|kiem tra (tinh )?day du (cua )?ho so|ho so (co )?(day du|thieu)|trich xuat noi dung", t):
        return "document", "Yêu cầu xử lý hồ sơ/tài liệu (cần file)", {}
    return "legal", "Câu hỏi tra cứu quy định (mặc định)", {}
