# -*- coding: utf-8 -*-
"""Các công thức đã chuyển sang Decimal, có phiên bản, thời gian áp dụng và căn cứ đối chiếu nguyên văn.
QUY TẮC: mọi con số pháp lý nằm trong `params` của phiên bản (để băm và phát hiện bị sửa); hàm tính chỉ đọc từ `params`."""
import datetime
from decimal import Decimal as Dc

from .money import D, I, InputError, date_, fmt_num, pct, round_vnd, vnd
from .registry import Version, register

# Ghi chú chung: các văn bản sửa đổi sau đây có trong cơ sở dữ liệu nhưng CHƯA được mô hình hóa trong công thức GTGT.
GTGT_UNMODELLED = ("Luật 149/2025/QH15 (sửa đổi Luật GTGT, hiệu lực 01/01/2026: ngưỡng doanh thu không chịu thuế, Điều 9 khoản 5, bãi bỏ Điều 12 khoản 3...) "
                   "và Luật 09/2026/QH16 CHƯA được mô hình hóa trong công thức này; kết quả có thể khác nếu kỳ tính thuế của bạn chịu ảnh hưởng của các văn bản đó.")

STD_ROUND = "Làm tròn đến 1 đồng (ROUND_HALF_UP) ở kết quả cuối: đây là quy ước của phần mềm, KHÔNG phải quy định pháp luật; áp dụng quy tắc làm tròn riêng (nếu có) cho hồ sơ chính thức."


def _tbl(rows):
    return [[Dc(a) if a is not None else None, Dc(b)] for a, b in rows]


def _progressive(taxable, table, unit):
    """Biểu lũy tiến từng phần. table: [(trần, thuế suất)], trần None = vô hạn; unit: số đồng của 1 đơn vị bảng (triệu đồng = 1.000.000)."""
    prev, tax, parts = Dc(0), Dc(0), []
    for cap, rate in table:
        cap_v = None if cap is None else Dc(cap) * unit
        hi = taxable if cap_v is None else min(taxable, cap_v)
        part = hi - prev
        if part > 0:
            parts.append({"from": prev, "to": hi, "amount": part, "rate": Dc(rate), "tax": part * Dc(rate)})
            tax += part * Dc(rate)
        if cap_v is None or taxable <= cap_v:
            break
        prev = cap_v
    return tax, parts


# ---------------------------------------------------------------- TNCN lương, tiền công (cá nhân cư trú)
def _tncn_luong(inp, ver):
    P = ver.params
    mode = inp.get("mode", "month")
    if mode not in ("month", "year"):
        raise InputError("mode chỉ nhận 'month' hoặc 'year'")
    income = D(inp.get("income"), "Thu nhập chịu thuế từ tiền lương, tiền công")
    ins = D(inp.get("insurance"), "Bảo hiểm bắt buộc", required=False)
    deps = I(inp.get("dependents"), "Số người phụ thuộc", 0, 50, required=False)
    months = I(inp.get("dependent_months"), "Số tháng tính giảm trừ người phụ thuộc", 0, 12, required=False) if mode == "year" and inp.get("dependent_months") not in (None, "") else 12
    unit = Dc(1000000)
    self_m, dep_m = Dc(P["self_month_million"]) * unit, Dc(P["dependent_month_million"]) * unit
    if mode == "month":
        self_d, dep_d = self_m, dep_m * deps
        table = _tbl(P["brackets_month"])
        label = "tháng"
    else:
        self_d, dep_d = self_m * 12, dep_m * deps * months
        table = _tbl(P["brackets_year"])
        label = "năm"
    taxable = max(Dc(0), income - ins - self_d - dep_d)
    tax_exact, parts = _progressive(taxable, table, unit)
    tax = round_vnd(tax_exact)
    steps = [f"Giảm trừ bản thân ({label}) = {vnd(self_d)}",
             f"Giảm trừ người phụ thuộc = {deps} người × {vnd(dep_m)}" + (f" × {months} tháng" if mode == "year" else "") + f" = {vnd(dep_d)}",
             f"Thu nhập tính thuế = {vnd(income)} − {vnd(ins)} − {vnd(self_d)} − {vnd(dep_d)} = {vnd(taxable)}" + (" (không âm: lấy 0)" if income - ins - self_d - dep_d < 0 else "")]
    for p in parts:
        steps.append(f"Phần từ {fmt_num(p['from'])} đến {fmt_num(p['to'])}: {vnd(p['amount'])} × {pct(p['rate'])} = {vnd(round_vnd(p['tax']))}")
    steps.append(f"Thuế TNCN phải nộp = {vnd(tax)}")
    rows = [["Thu nhập tính thuế", vnd(taxable)], ["THUẾ TNCN PHẢI NỘP", vnd(tax)], ["Thực nhận (thu nhập − bảo hiểm − thuế)", vnd(income - ins - tax)]]
    extra = []
    if mode == "year":
        extra.append(f"Người phụ thuộc được tính giảm trừ {months} tháng trong năm (bạn nhập; mặc định 12). Việc đăng ký người phụ thuộc theo từng tháng không được kiểm tra.")
    return dict(rows=rows, steps=steps, extra_assumptions=extra, values=dict(taxable=taxable, tax=tax, tax_exact=tax_exact, net=income - ins - tax, self_deduction=self_d, dep_deduction=dep_d,
                                                                            income=income, insurance=ins, dependents=deps, brackets=parts, mode=mode))


_T109 = "1 Đến 120 Đến 10 5 2 Trên 120 đến 360 Trên 10 đến 30 10 3 Trên 360 đến 720 Trên 30 đến 60 20 4 Trên 720 đến 1.200 Trên 60 đến 100 30 5 Trên 1.200 Trên 100 35"
_T04 = "1 Đến 60 Đến 5 5 2 Trên 60 đến 120 Trên 5 đến 10 10 3 Trên 120 đến 216 Trên 10 đến 18 15 4 Trên 216 đến 384 Trên 18 đến 32 20 5 Trên 384 đến 624 Trên 32 đến 52 25 6 Trên 624 đến 960 Trên 52 đến 80 30 7 Trên 960 Trên 80 35"
TNCN_INPUTS = (("income", "Thu nhập chịu thuế từ tiền lương, tiền công (đồng, theo tháng hoặc năm)", True), ("mode", "month | year", False), ("insurance", "Bảo hiểm bắt buộc (đồng)", False),
               ("dependents", "Số người phụ thuộc", False), ("dependent_months", "Số tháng tính giảm trừ người phụ thuộc (chỉ mode=year, mặc định 12)", False), ("tax_year", "Kỳ tính thuế (năm)", False))
TNCN_ASSUME = ("Cá nhân cư trú; chỉ có thu nhập tính thuế từ tiền lương, tiền công", "Khoản bảo hiểm bắt buộc là số bạn nhập (không kiểm tra mức trần)",
               "Chưa xét giảm trừ từ thiện, nhân đạo, quỹ hưu trí tự nguyện và các khoản miễn thuế", "Chưa kiểm tra điều kiện của người phụ thuộc (đối tượng, thu nhập, đăng ký)", STD_ROUND)

register(Version("tncn_luong", 1, "Thuế TNCN từ tiền lương, tiền công – kỳ tính thuế 2020–2025", "2020-01-01", "2025-12-31", "tax_year", "tax_year",
                 "Cá nhân cư trú; kỳ tính thuế từ 2020 đến 2025 (Luật 04/2007/QH12 + Nghị quyết 954/2020/UBTVQH14)", TNCN_INPUTS,
                 {"self_month_million": "11", "dependent_month_million": "4.4",
                  "brackets_month": [["5", "0.05"], ["10", "0.10"], ["18", "0.15"], ["32", "0.20"], ["52", "0.25"], ["80", "0.30"], [None, "0.35"]],
                  "brackets_year": [["60", "0.05"], ["120", "0.10"], ["216", "0.15"], ["384", "0.20"], ["624", "0.25"], ["960", "0.30"], [None, "0.35"]]},
                 (("04/2007/QH12", "22", _T04), ("954/2020/UBTVQH14", "1", "Mức giảm trừ đối với đối tượng nộp thuế là 11 triệu đồng/tháng (132 triệu đồng/năm)"),
                  ("954/2020/UBTVQH14", "1", "Mức giảm trừ đối với mỗi người phụ thuộc là 4,4 triệu đồng/tháng"), ("954/2020/UBTVQH14", "2", "áp dụng từ kỳ tính thuế năm 2020"),
                  ("110/2025/UBTVQH15", "2", "áp dụng từ kỳ tính thuế năm 2026")),
                 TNCN_ASSUME, ("Luật 109/2025/QH15 Điều 29 khoản 3: quy định cũ về tiền lương, tiền công của cá nhân cư trú hết hiệu lực từ kỳ tính thuế 2026 → kỳ 2026 trở đi dùng phiên bản 2",),
                 "Thu nhập tính thuế = Thu nhập − bảo hiểm − giảm trừ bản thân − giảm trừ người phụ thuộc; thuế = tổng theo biểu lũy tiến 7 bậc", _tncn_luong, "1"))
register(Version("tncn_luong", 2, "Thuế TNCN từ tiền lương, tiền công – từ kỳ tính thuế 2026", "2026-01-01", None, "tax_year", "tax_year",
                 "Cá nhân cư trú; từ kỳ tính thuế 2026 (Luật 109/2025/QH15 + Nghị quyết 110/2025/UBTVQH15)", TNCN_INPUTS,
                 {"self_month_million": "15.5", "dependent_month_million": "6.2",
                  "brackets_month": [["10", "0.05"], ["30", "0.10"], ["60", "0.20"], ["100", "0.30"], [None, "0.35"]],
                  "brackets_year": [["120", "0.05"], ["360", "0.10"], ["720", "0.20"], ["1200", "0.30"], [None, "0.35"]]},
                 (("109/2025/QH15", "9", _T109), ("109/2025/QH15", "10", "Mức giảm trừ đối với người nộp thuế là 15,5 triệu đồng/tháng (186 triệu đồng/năm)"),
                  ("109/2025/QH15", "10", "Mức giảm trừ đối với mỗi người phụ thuộc là 6,2 triệu đồng/tháng"),
                  ("109/2025/QH15", "29", "áp dụng từ kỳ tính thuế năm 2026"), ("110/2025/UBTVQH15", "1", "Mức giảm trừ đối với đối tượng nộp thuế là 15,5 triệu đồng/tháng (186 triệu đồng/năm)")),
                 TNCN_ASSUME + ("Luật 109/2025/QH15 có hiệu lực 01/07/2026 nhưng quy định về tiền lương, tiền công của cá nhân cư trú áp dụng từ kỳ tính thuế 2026 (Điều 29 khoản 2). Cách khấu trừ tạm tính từng tháng trước 01/07/2026 chưa được mô hình hóa.",),
                 (), "Thu nhập tính thuế = Thu nhập − bảo hiểm − giảm trừ bản thân − giảm trừ người phụ thuộc; thuế = tổng theo biểu lũy tiến 5 bậc", _tncn_luong, "1"))


# ---------------------------------------------------------------- GTGT khấu trừ
def _gtgt_khau_tru(inp, ver):
    rows_in = inp.get("sales")
    if not isinstance(rows_in, list) or not rows_in:
        raise InputError("Cần ít nhất một dòng doanh thu bán ra")
    if len(rows_in) > 500:
        raise InputError("Quá nhiều dòng doanh thu (tối đa 500)")
    allowed = {Dc(x) for x in ver.params["rates_percent"]}
    out, steps = Dc(0), []
    for i, r in enumerate(rows_in, 1):
        if not isinstance(r, dict):
            raise InputError(f"Dòng {i} không hợp lệ")
        base, rate = D(r.get("base"), f"Giá tính thuế dòng {i}"), D(r.get("rate"), f"Thuế suất dòng {i}")
        if rate not in allowed:
            raise InputError("Thuế suất chỉ nhận " + ", ".join(sorted(f"{x:f}" for x in allowed)) + " (%)")
        t = base * rate / 100
        out += t
        steps.append(f"Thuế đầu ra dòng {i}: {vnd(base)} × {pct(rate / 100)} = {vnd(round_vnd(t))}")
    direct = D(inp.get("input_direct"), "Thuế đầu vào dùng riêng", required=False)
    shared = D(inp.get("input_shared"), "Thuế đầu vào dùng chung", required=False)
    rev_t = D(inp.get("rev_taxable"), "Doanh thu chịu thuế", required=False)
    rev_all = D(inp.get("rev_total"), "Tổng doanh thu", required=False)
    ratio = Dc(0)
    if shared > 0:
        if rev_all <= 0 or rev_t > rev_all:
            raise InputError("Cần doanh thu chịu thuế ≤ tổng doanh thu > 0 để phân bổ thuế đầu vào dùng chung")
        ratio = rev_t / rev_all
        steps.append(f"Tỷ lệ phân bổ = {vnd(rev_t)} / {vnd(rev_all)} = {(ratio * 100):.4f}%")
    ded = direct + shared * ratio
    steps.append(f"Thuế đầu vào được khấu trừ = {vnd(direct)} + {vnd(shared)} × tỷ lệ = {vnd(round_vnd(ded))}")
    carry = D(inp.get("carry_in"), "Số còn được khấu trừ kỳ trước", required=False)
    net = round_vnd(out - ded - carry)
    steps.append(f"Thuế phải nộp = đầu ra − đầu vào được khấu trừ − số kỳ trước = {vnd(round_vnd(out))} − {vnd(round_vnd(ded))} − {vnd(carry)} = {vnd(net)}")
    rows = [["Thuế GTGT đầu ra", vnd(out)], ["Thuế GTGT đầu vào được khấu trừ", vnd(ded)], ["Số còn được khấu trừ kỳ trước", vnd(carry)]]
    rows.append(["THUẾ GTGT PHẢI NỘP", vnd(net)] if net >= 0 else ["Số thuế đầu vào chưa khấu trừ hết (khấu trừ kỳ sau, hoặc xét hoàn thuế)", vnd(-net)])
    return dict(rows=rows, steps=steps, extra_assumptions=[], values=dict(output_tax=round_vnd(out), deductible=round_vnd(ded), net=net, ratio=ratio))


register(Version("gtgt_khau_tru", 1, "Thuế GTGT – phương pháp khấu trừ", "2025-07-01", None, "date", "period_end",
                 "Cơ sở kinh doanh nộp thuế GTGT theo phương pháp khấu trừ; kỳ có ngày cuối từ 01/07/2025 (Luật 48/2024/QH15)",
                 (("sales", "Danh sách dòng bán ra [{base, rate}], rate ∈ 0|5|10", True), ("input_direct", "Thuế đầu vào dùng riêng", False), ("input_shared", "Thuế đầu vào dùng chung", False),
                  ("rev_taxable", "Doanh thu chịu thuế (để phân bổ)", False), ("rev_total", "Tổng doanh thu (để phân bổ)", False), ("carry_in", "Số còn được khấu trừ kỳ trước", False), ("period_end", "Ngày cuối kỳ khai thuế", False)),
                 {"rates_percent": ["0", "5", "10"]},
                 (("48/2024/QH15", "9", "Mức thuế suất 0% áp dụng đối với hàng hóa, dịch vụ sau đây"), ("48/2024/QH15", "9", "Mức thuế suất 5% áp dụng đối với hàng hóa, dịch vụ sau đây"),
                  ("48/2024/QH15", "9", "Mức thuế suất 10% áp dụng đối với hàng hóa, dịch vụ không quy định tại khoản 1 và khoản 2"),
                  ("48/2024/QH15", "11", "số thuế giá trị gia tăng đầu ra trừ số thuế giá trị gia tăng đầu vào được khấu trừ"),
                  ("48/2024/QH15", "14", "tính theo tỷ lệ % giữa doanh thu của hàng hóa, dịch vụ chịu thuế giá trị gia tăng so với tổng doanh thu hàng hóa, dịch vụ bán ra"),
                  ("48/2024/QH15", "14", "được khấu trừ vào tháng, quý tiếp theo"), ("48/2024/QH15", "18", "có hiệu lực thi hành từ ngày 01 tháng 7 năm 2025")),
                 ("Giá tính thuế và thuế suất do bạn nhập; việc áp thuế suất đúng cho từng hàng hóa, dịch vụ không được kiểm tra", "Chưa kiểm tra điều kiện hóa đơn, chứng từ thanh toán không dùng tiền mặt của đầu vào (Điều 14 khoản 2)",
                  "Đầu vào dùng chung phân bổ theo tỷ lệ doanh thu chịu thuế / tổng doanh thu", GTGT_UNMODELLED, STD_ROUND), (),
                 "Thuế phải nộp = Σ(giá tính thuế × thuế suất) − thuế đầu vào được khấu trừ − số còn được khấu trừ kỳ trước", _gtgt_khau_tru, "1"))


# ---------------------------------------------------------------- GTGT trực tiếp
def _gtgt_truc_tiep(inp, ver):
    P = ver.params
    kind = inp.get("kind")
    steps = []
    if kind == "doanh_thu":
        tot, rows = Dc(0), []
        for k, (r, name) in P["groups"].items():
            v = D(inp.get(k), f"Doanh thu nhóm {k}", required=False)
            if v:
                t = v * Dc(r) / 100
                tot += t
                steps.append(f"{name}: {vnd(v)} × {pct(Dc(r) / 100)} = {vnd(round_vnd(t))}")
                rows.append([f"{name} ({pct(Dc(r) / 100)})", vnd(t)])
        if not rows:
            raise InputError("Nhập doanh thu ít nhất một nhóm")
        tot = round_vnd(tot)
        rows.append(["THUẾ GTGT PHẢI NỘP", vnd(tot)])
        return dict(rows=rows, steps=steps, values=dict(tax=tot), extra_assumptions=["Chỉ áp dụng cho đối tượng tại điểm a khoản 2 Điều 12 (ví dụ doanh nghiệp doanh thu dưới 01 tỷ đồng, hộ, cá nhân kinh doanh)",
                                                                                       "Nhóm ngành do bạn chọn; việc phân nhóm chi tiết theo hướng dẫn của Bộ Tài chính"])
    if kind == "vang_bac":
        sell, buy, rate = D(inp.get("sell"), "Giá bán ra"), D(inp.get("buy"), "Giá mua vào"), D(inp.get("rate"), "Thuế suất (%)", hi=Dc(100))
        va = sell - buy
        tax = round_vnd(max(Dc(0), va) * rate / 100)
        steps = [f"Giá trị gia tăng = {vnd(sell)} − {vnd(buy)} = {vnd(va)}" + (" (âm: coi thuế = 0)" if va < 0 else ""), f"Thuế = {vnd(max(Dc(0), va))} × {pct(rate / 100)} = {vnd(tax)}"]
        return dict(rows=[["Giá trị gia tăng (bán ra − mua vào)", vnd(va)], ["THUẾ GTGT PHẢI NỘP", vnd(tax)]], steps=steps, values=dict(value_added=va, tax=tax),
                    extra_assumptions=["Thuế suất do bạn nhập theo quy định áp dụng cho vàng, bạc, đá quý (không tự động chọn)"])
    raise InputError("kind phải là 'doanh_thu' hoặc 'vang_bac'")


register(Version("gtgt_truc_tiep", 1, "Thuế GTGT – phương pháp tính trực tiếp", "2025-07-01", None, "date", "period_end",
                 "Đối tượng tại Điều 12 khoản 2 điểm a (tỷ lệ % trên doanh thu) hoặc hoạt động vàng, bạc, đá quý (trên giá trị gia tăng); kỳ từ 01/07/2025",
                 (("kind", "doanh_thu | vang_bac", True), ("b1..b4", "Doanh thu theo 4 nhóm (kind=doanh_thu)", False), ("sell/buy/rate", "Giá bán, giá mua, thuế suất % (kind=vang_bac)", False), ("period_end", "Ngày cuối kỳ", False)),
                 {"groups": {"b1": ["1", "Phân phối, cung cấp hàng hóa"], "b2": ["5", "Dịch vụ, xây dựng không bao thầu nguyên vật liệu"],
                             "b3": ["3", "Sản xuất, vận tải, dịch vụ gắn với hàng hóa, xây dựng có bao thầu nguyên vật liệu"], "b4": ["2", "Hoạt động kinh doanh khác"]}},
                 (("48/2024/QH15", "12", "Phân phối, cung cấp hàng hóa: 1%"), ("48/2024/QH15", "12", "Dịch vụ, xây dựng không bao thầu nguyên vật liệu: 5%"),
                  ("48/2024/QH15", "12", "Sản xuất, vận tải, dịch vụ có gắn với hàng hóa, xây dựng có bao thầu nguyên vật liệu: 3%"), ("48/2024/QH15", "12", "Hoạt động kinh doanh khác: 2%"),
                  ("48/2024/QH15", "12", "giá thanh toán của vàng, bạc, đá quý bán ra trừ giá thanh toán của vàng, bạc, đá quý mua vào tương ứng"),
                  ("48/2024/QH15", "12", "giá trị gia tăng nhân với thuế suất thuế giá trị gia tăng")),
                 (GTGT_UNMODELLED, STD_ROUND), (), "doanh_thu: Σ doanh thu nhóm × tỷ lệ %; vang_bac: (giá bán − giá mua) × thuế suất", _gtgt_truc_tiep, "1"))


# ---------------------------------------------------------------- Tiền chậm nộp
def _cham_nop(inp, ver):
    amt = D(inp.get("amount"), "Số tiền thuế chậm nộp")
    due, paid = date_(inp.get("due_date"), "due_date"), date_(inp.get("pay_date"), "pay_date")
    days = max(0, (paid - due).days - 1)
    fee = round_vnd(amt * Dc(ver.params["rate_per_day"]) * days)
    one = datetime.timedelta(days=1)
    steps = [(f"Tính từ ngày {(due + one):%d/%m/%Y} đến ngày {(paid - one):%d/%m/%Y} = {days} ngày" if days else "Nộp trong hạn hoặc nộp đúng ngày liền sau hạn: không phát sinh ngày tính chậm nộp"),
             f"Tiền chậm nộp = {vnd(amt)} × 0,03% × {days} = {vnd(fee)}"]
    return dict(rows=[["Số ngày tính chậm nộp", f"{days} ngày"], ["TIỀN CHẬM NỘP", vnd(fee)]], steps=steps, values=dict(days=days, fee=fee), extra_assumptions=[])


register(Version("tien_cham_nop", 1, "Tiền chậm nộp (0,03%/ngày)", "2026-07-01", None, "date", "pay_date",
                 "Luật Quản lý thuế 108/2025/QH15 có hiệu lực từ 01/07/2026; ngày nộp tiền từ 01/07/2026",
                 (("amount", "Số tiền thuế chậm nộp", True), ("due_date", "Hạn nộp (YYYY-MM-DD)", True), ("pay_date", "Ngày nộp (YYYY-MM-DD)", True)), {"rate_per_day": "0.0003"},
                 (("108/2025/QH15", "16", "Mức tính tiền chậm nộp bằng 0,03%/ngày tính trên số tiền thuế"),
                  ("252/2026/NĐ-CP", "26", "Thời gian tính tiền chậm nộp được tính liên tục kể từ ngày tiếp theo liền kề của ngày cuối cùng của thời hạn nộp thuế"),
                  ("252/2026/NĐ-CP", "26", "đến ngày liền kề trước ngày số tiền nợ thuế"), ("108/2025/QH15", "52", "Luật này có hiệu lực thi hành từ ngày 01 tháng 7 năm 2026")),
                 ("Mức 0,03%/ngày theo Luật; Chính phủ có thể điều chỉnh (Điều 16 khoản 6)", "Chưa xét trường hợp không tính tiền chậm nộp (Điều 26 khoản 3), gia hạn hoặc nộp từng phần",
                  "Phiên bản áp dụng theo NGÀY NỘP TIỀN; khoản nợ phát sinh trước 01/07/2026 có thể chịu quy định chuyển tiếp chưa được mô hình hóa", STD_ROUND), (),
                 "Tiền chậm nộp = số tiền × 0,03% × số ngày (từ ngày liền sau hạn nộp đến ngày liền trước ngày nộp)", _cham_nop, "1"))


# ---------------------------------------------------------------- TNCN cá nhân không cư trú (lương)
def _khong_cu_tru(inp, ver):
    inc = D(inp.get("income"), "Tiền lương, tiền công nhận được do làm việc tại Việt Nam")
    tax = round_vnd(inc * Dc(ver.params["rate"]))
    return dict(rows=[["Tiền lương, tiền công nhận được do làm việc tại Việt Nam", vnd(inc)], ["THUẾ TNCN (20%)", vnd(tax)]], steps=[f"{vnd(inc)} × 20% = {vnd(tax)}"], values=dict(tax=tax), extra_assumptions=[])


register(Version("tncn_khong_cu_tru", 1, "Thuế TNCN – tiền lương, tiền công của cá nhân không cư trú", "2026-07-01", None, "date", "ref_date",
                 "Cá nhân không cư trú; thu nhập từ tiền lương, tiền công; kỳ từ 01/07/2026 (Luật 109/2025/QH15)", (("income", "Tổng tiền lương, tiền công", True), ("ref_date", "Ngày tham chiếu (ngày chi trả)", False)), {"rate": "0.20"},
                 (("109/2025/QH15", "21", "nhân (x) với thuế suất 20%, không phân biệt nơi trả thu nhập"), ("109/2025/QH15", "29", "Luật này có hiệu lực thi hành từ ngày 01 tháng 7 năm 2026")),
                 ("Chỉ cho cá nhân không cư trú, thu nhập từ tiền lương, tiền công", "Không phân biệt nơi trả thu nhập", "Việc xác định cư trú/không cư trú do bạn thực hiện", STD_ROUND), (),
                 "Thuế = tổng tiền lương, tiền công nhận được do làm việc tại Việt Nam × 20%", _khong_cu_tru, "1"))


# ---------------------------------------------------------------- TNCN chuyển nhượng BĐS
def _bds(inp, ver):
    price = D(inp.get("price"), "Giá chuyển nhượng")
    table = D(inp.get("land_table_price"), "Giá theo bảng giá đất", required=False)
    kind = inp.get("kind", "dat")
    if kind not in ("dat", "khac"):
        raise InputError("kind chỉ nhận 'dat' (quyền sử dụng đất) hoặc 'khac' (bất động sản khác)")
    base, steps = price, [f"Giá chuyển nhượng ghi trên hợp đồng: {vnd(price)}"]
    if kind == "dat" and table > price:
        base = table
        steps.append(f"Giá hợp đồng thấp hơn giá theo bảng giá đất ({vnd(table)}) nên lấy giá theo bảng giá đất (Điều 57 khoản 2)")
    tax = round_vnd(base * Dc(ver.params["rate"]))
    steps.append(f"Thuế TNCN = {vnd(base)} × 2% = {vnd(tax)}")
    return dict(rows=[["Giá tính thuế", vnd(base)], ["THUẾ TNCN PHẢI NỘP (2%)", vnd(tax)]], steps=steps, values=dict(base=base, tax=tax),
                extra_assumptions=["Trường hợp có nhà, công trình gắn liền với đất cần tách giá từng phần theo Điều 57 khoản 3 nên chưa tính tự động"])


register(Version("tncn_bds", 1, "Thuế TNCN – chuyển nhượng quyền sử dụng đất (cá nhân cư trú)", "2026-07-01", None, "date", "ref_date",
                 "Cá nhân cư trú chuyển nhượng quyền sử dụng đất; từ 01/07/2026 (Nghị định 253/2026/NĐ-CP)", (("price", "Giá ghi trên hợp đồng", True), ("land_table_price", "Giá theo bảng giá đất (nếu có)", False), ("kind", "dat", False), ("ref_date", "Ngày chuyển nhượng", False)),
                 {"rate": "0.02"}, (("253/2026/NĐ-CP", "57", "nhân (x) với thuế suất 2%"), ("253/2026/NĐ-CP", "57", "thì giá chuyển nhượng đất là giá đất theo bảng giá đất"),
                  ("253/2026/NĐ-CP", "69", "Nghị định này có hiệu lực thi hành từ ngày 01 tháng 7 năm 2026")),
                 ("Cá nhân cư trú; chỉ chuyển nhượng quyền sử dụng đất", "Bảng giá đất (đã nhân hệ số điều chỉnh nếu có) do bạn nhập", "Chưa xét các trường hợp được miễn thuế", STD_ROUND), (),
                 "Thuế = giá chuyển nhượng × 2%; nếu giá hợp đồng < giá bảng giá đất thì lấy giá bảng giá đất", _bds, "1"))


# ---------------------------------------------------------------- TNCN khấu trừ 10%
def _kt10(inp, ver):
    amt = D(inp.get("amount"), "Thu nhập chi trả/lần")
    ctr = inp.get("contract", "khong")
    if ctr == "tu3":
        raise InputError("Hợp đồng từ 03 tháng trở lên khấu trừ theo biểu lũy tiến từng phần: dùng công cụ tính thuế TNCN từ tiền lương")
    if ctr not in ("khong", "duoi3"):
        raise InputError("contract chỉ nhận 'khong', 'duoi3' hoặc 'tu3'")
    req = inp.get("requested") in (True, "true", "1", 1)
    thr = Dc(ver.params["threshold"])
    if amt >= thr:
        w, why = amt * Dc(ver.params["rate"]), "mức chi trả từ 05 triệu đồng/lần trở lên: phải khấu trừ 10%"
    elif req:
        w, why = amt * Dc(ver.params["rate"]), "dưới 05 triệu đồng/lần nhưng cá nhân có yêu cầu: khấu trừ 10%"
    else:
        w, why = Dc(0), "dưới 05 triệu đồng/lần và cá nhân không yêu cầu: không bắt buộc khấu trừ"
    w = round_vnd(w)
    return dict(rows=[["Thu nhập chi trả/lần", vnd(amt)], ["THUẾ TNCN KHẤU TRỪ", vnd(w)], ["Thực nhận", vnd(amt - w)]], steps=[why, f"Thuế khấu trừ = {vnd(w)}" if w else "Không khấu trừ"],
                values=dict(withheld=w, net=amt - w), extra_assumptions=[])


register(Version("tncn_khau_tru_10", 1, "Thuế TNCN khấu trừ 10% (không ký HĐLĐ hoặc dưới 3 tháng)", "2026-07-01", None, "date", "ref_date",
                 "Cá nhân cư trú không ký hợp đồng lao động hoặc dưới 03 tháng; từ 01/07/2026 (Nghị định 253/2026/NĐ-CP)",
                 (("amount", "Thu nhập chi trả mỗi lần", True), ("contract", "khong | duoi3 | tu3", False), ("requested", "Cá nhân yêu cầu khấu trừ", False), ("ref_date", "Ngày chi trả", False)),
                 {"threshold": "5000000", "rate": "0.10"},
                 (("253/2026/NĐ-CP", "50", "mà mức chi trả thu nhập từ 05 triệu đồng/lần trở lên thì"), ("253/2026/NĐ-CP", "50", "theo tỷ lệ 10% trên thu nhập trước khi trả thu nhập cho cá nhân"),
                  ("253/2026/NĐ-CP", "50", "được khấu trừ thuế theo tỷ lệ 10% khi cá nhân có yêu cầu"), ("253/2026/NĐ-CP", "69", "Nghị định này có hiệu lực thi hành từ ngày 01 tháng 7 năm 2026")),
                 ("Cá nhân cư trú không ký hợp đồng lao động hoặc ký dưới 03 tháng", "Chưa xét bản cam kết thu nhập chưa đến mức phải nộp thuế (Điều 50 khoản 2)", STD_ROUND),
                 ("Nghị định 253/2026/NĐ-CP Điều 69 khoản 1 điểm a: quy định về tiền lương, tiền công của cá nhân cư trú áp dụng từ kỳ tính thuế 2026. Chưa xác minh việc áp dụng cho khoản chi trả từ 01/01 đến 30/06/2026 nên công cụ KHÔNG tính cho ngày chi trả trước 01/07/2026.",),
                 "Khấu trừ 10% khi chi trả ≥ 5.000.000 đồng/lần (hoặc dưới mức đó nhưng cá nhân yêu cầu)", _kt10, "1"))
