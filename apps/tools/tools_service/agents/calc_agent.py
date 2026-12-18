# -*- coding: utf-8 -*-
"""Tax Calculation Agent: nhận diện công thức → đọc dữ kiện từ câu hỏi → HỎI LẠI nếu thiếu → gọi Calculation Engine (Decimal, có phiên bản) → giải thích từng bước.
AI/LLM KHÔNG tự tính: mọi con số đến từ Calculation Engine."""
import datetime
import re
from decimal import Decimal as Dc

from ..calc_engine import registry, runner
from ..calc_engine.money import InputError
from .text import dates, last_day, money_after, money_list, norm

# (formula_id, regex nhận diện trên chuỗi chuẩn hóa, có bộ đọc dữ kiện tự động?)
RULES = [
    ("tncn_khong_cu_tru", r"khong cu tru", False),
    ("tncn_bds", r"(chuyen nhuong|mua ban).{0,40}(bat dong san|quyen su dung dat|nha dat|\bdat\b)|bat dong san.{0,30}(tncn|thue)", False),
    ("tncn_khau_tru_10", r"khau tru 10|vang lai|khong ky hop dong|duoi 3 thang", False),
    ("tien_cham_nop", r"cham nop", True),
    ("gtgt_truc_tiep", r"(gtgt|gia tri gia tang).{0,60}truc tiep|truc tiep.{0,60}(gtgt|gia tri gia tang)", False),
    ("gtgt_khau_tru", r"(gtgt|gia tri gia tang).{0,80}khau tru|khau tru.{0,80}(gtgt|gia tri gia tang)", True),
    ("tncn_luong", r"(tncn|thu nhap ca nhan).{0,80}(luong|tien cong)|(luong|tien cong).{0,80}(tncn|thu nhap ca nhan)", True),
]


def detect(text):
    """Trả (formula_id, tự_đọc_được) hoặc None. Chỉ coi là yêu cầu TÍNH khi câu hỏi có số liệu (tiền/ngày)."""
    t = norm(text)
    if not (money_list(t) or dates(t)):
        # không có số liệu: chỉ coi là yêu cầu tính khi nói rõ "tính ..." (không phải hỏi cách tính/quy định) → sẽ HỎI LẠI dữ kiện
        if not re.search(r"\btinh\b|bao nhieu", t) or re.search(r"cach tinh|cong thuc|quy dinh|nhu the nao|la gi|the nao", t):
            return None
    for fid, rx, auto in RULES:
        if fid in registry.FORMULAS and re.search(rx, t):
            return fid, auto
    return None


def _year(t):
    m = re.search(r"(?:ky tinh thue|nam tinh thue|nam|thang \d{1,2}/|quy \d/)\s*(20\d{2})", t) or re.search(r"(?<!\d)(20\d{2})(?!\d)", t)
    return m.group(1) if m else None


def extract(fid, text):
    """Trả (inputs, needs, notes): needs = các câu hỏi lại khi thiếu dữ kiện BẮT BUỘC; notes = giả định đã dùng cho dữ kiện KHÔNG bắt buộc."""
    t = norm(text)
    notes, needs, inp = [], [], {}
    if fid == "tncn_luong":
        year_mode = bool(re.search(r"ca nam|ca nam|1 nam|mot nam|12 thang|quyet toan|thu nhap nam|luong nam|/nam", t))
        income = money_after(t, r"(luong|thu nhap|tien cong)(?! tinh)", 30)
        ins = money_after(t, r"(bao hiem|bhxh|bhyt|bhtn)", 25)
        if income is None:
            cand = [v for v, s, e in money_list(t) if ins is None or v != ins]
            income = cand[0] if len(cand) == 1 else None
        if income is None:
            needs.append("Thu nhập chịu thuế từ tiền lương, tiền công là bao nhiêu (ghi rõ đơn vị, ví dụ 30 triệu)?")
        else:
            inp["income"] = str(income)
        inp["mode"] = "year" if year_mode else "month"
        if not year_mode:
            notes.append("Thu nhập được hiểu là của MỘT THÁNG (bạn không nêu 'cả năm')")
        if ins is not None:
            inp["insurance"] = str(ins)
        else:
            notes.append("Bảo hiểm bắt buộc: không nêu → tính bằng 0")
        m = re.search(r"(\d+)\s*nguoi phu thuoc|phu thuoc[^0-9]{0,12}(\d+)", t)
        if m:
            inp["dependents"] = m.group(1) or m.group(2)
        elif re.search(r"khong co nguoi phu thuoc|khong nguoi phu thuoc", t):
            inp["dependents"] = "0"
        else:
            notes.append("Số người phụ thuộc: không nêu → tính bằng 0")
        y = _year(t)
        if y:
            inp["tax_year"] = y
        else:
            notes.append("Kỳ tính thuế: không nêu → hệ thống tạm dùng năm hiện tại và ghi nhãn KẾT QUẢ THAM KHẢO")
    elif fid == "tien_cham_nop":
        amt = money_after(t, r"(tien thue|so thue|thue phai nop|tien cham nop|so tien|thue)", 30)
        if amt is None:
            c = money_list(t)
            amt = c[0][0] if len(c) == 1 else None
        ds = dates(t)
        due = pay = None
        for d, pos in ds:
            before = t[max(0, pos - 28):pos]
            if re.search(r"han|den han|phai nop truoc", before) and due is None:
                due = d
            elif re.search(r"nop|thanh toan|tra", before) and pay is None:
                pay = d
        if amt is None:
            needs.append("Số tiền thuế nộp chậm là bao nhiêu?")
        else:
            inp["amount"] = str(amt)
        if due is None:
            needs.append("Hạn nộp thuế là ngày nào (dd/mm/yyyy)? Hãy ghi rõ 'hạn nộp ...'.")
        else:
            inp["due_date"] = due.isoformat()
        if pay is None:
            needs.append("Ngày thực nộp là ngày nào (dd/mm/yyyy)? Hãy ghi rõ 'nộp ngày ...'.")
        else:
            inp["pay_date"] = pay.isoformat()
    elif fid == "gtgt_khau_tru":
        base = money_after(t, r"(doanh thu|ban ra|gia tinh thue|doanh so)", 40)
        rate = None
        m = re.search(r"(?:thue suat)?\s*(\d{1,2})\s*%", t)
        if m:
            rate = m.group(1)
        inp_dir = money_after(t, r"(dau vao)", 35)
        if base is None:
            needs.append("Doanh thu (giá tính thuế) bán ra trong kỳ là bao nhiêu?")
        if rate is None:
            needs.append("Thuế suất GTGT áp dụng là bao nhiêu % (0, 5, 8 hoặc 10)? Tôi không tự giả định thuế suất.")
        if base is not None and rate is not None:
            inp["sales"] = [{"base": str(base), "rate": rate}]
        if inp_dir is not None:
            inp["input_direct"] = str(inp_dir)
        else:
            notes.append("Thuế GTGT đầu vào được khấu trừ: không nêu → tính bằng 0")
        carry = money_after(t, r"(ky truoc|con duoc khau tru)", 35)
        if carry is not None:
            inp["carry_in"] = str(carry)
        m = re.search(r"quy\s*([1-4])\s*[/\- ]\s*(20\d{2})", t)
        m2 = re.search(r"thang\s*(\d{1,2})\s*[/\- ]\s*(20\d{2})", t)
        if m:
            inp["period_end"] = last_day(int(m.group(2)), int(m.group(1)) * 3).isoformat()
        elif m2 and 1 <= int(m2.group(1)) <= 12:
            inp["period_end"] = last_day(int(m2.group(2)), int(m2.group(1))).isoformat()
        else:
            notes.append("Kỳ khai thuế: không nêu → tạm dùng ngày hôm nay để chọn phiên bản công thức (KẾT QUẢ THAM KHẢO)")
    return inp, needs, notes


def render(res, notes):
    L = [f"KẾT QUẢ TÍNH CỦA HỆ THỐNG – {res['version_title']} (phiên bản {res['version']}, áp dụng {res['valid_from']} → {res['valid_to'] or 'nay'})", f"Nhãn: {res['label']}"]
    if res["label_reasons"]:
        L.append("Vì sao chưa phải kết quả đối chiếu: " + "; ".join(res["label_reasons"]) + ".")
    L.append("")
    L += [f"{i}. {s}" for i, s in enumerate(res["steps"], 1)]
    L.append("")
    L += [f"• {k}: {v}" for k, v in res["rows"]]
    L.append("")
    L.append("Công thức: " + res["formula"])
    L.append("Căn cứ: " + "; ".join(res["basis"]))
    L.append("Giả định đã dùng: " + "; ".join(list(notes) + list(res["assumptions"])))
    if res.get("exceptions"):
        L.append("Ngoại lệ KHÔNG xét: " + "; ".join(res["exceptions"]))
    L.append(f"(Lượt tính #{res.get('run_id')} đã được lưu, dùng được để tự điền biểu mẫu ở mục Lập biểu.)")
    return "\n".join(L)


def run(con, text, user_id, today=None):
    """Trả dict: status ∈ {none, needs_input, refused, ok, manual}; ..."""
    hit = detect(text)
    if not hit:
        return {"status": "none"}
    fid, auto = hit
    ver = registry.FORMULAS[fid][-1]
    if not auto:
        need = "; ".join(f"{n}{' (bắt buộc)' if r else ''}" for n, _d, r in ver.inputs)
        return {"status": "manual", "formula_id": fid, "text": f"Hệ thống có công thức \"{ver.title}\" (Calculation Engine, có phiên bản và căn cứ). Dạng số liệu này tôi chưa tự đọc từ câu hỏi được nên KHÔNG tính nhẩm. "
                f"Hãy mở mục Tiện ích, chọn công thức này và nhập các ô: {need}."}
    inp, needs, notes = extract(fid, text)
    if needs:
        return {"status": "needs_input", "formula_id": fid, "needs": needs, "inputs": inp,
                "text": f"Tôi sẽ tính bằng công thức \"{ver.title}\" nhưng còn thiếu dữ kiện, và tôi không tự giả định:\n" + "\n".join(f"- {n}" for n in needs)}
    try:
        res = runner.run(con, fid, inp, user_id, today=today)
    except runner.CalcRefused as e:
        return {"status": "refused", "formula_id": fid, "inputs": inp, "text": f"Calculation Engine từ chối tính: {e}"}
    except (InputError, ValueError) as e:
        return {"status": "refused", "formula_id": fid, "inputs": inp, "text": f"Dữ kiện không hợp lệ: {e}"}
    return {"status": "ok", "formula_id": fid, "inputs": inp, "result": res, "notes": notes, "run_id": res.get("run_id"), "text": render(res, notes)}
