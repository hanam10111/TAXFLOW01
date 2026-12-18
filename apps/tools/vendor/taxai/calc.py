"""Bộ công thức tính thuế - kế toán. Mỗi công cụ: (1) tự đối chiếu tham số với nguyên văn trong cơ sở dữ liệu trước khi tính,
(2) trả đủ: dữ liệu đầu vào, công thức, các bước, căn cứ pháp lý, giả định. AI KHÔNG tự tính; mọi phép tính nằm ở đây."""
import re, sqlite3, datetime, calendar

def _norm(s): return re.sub(r"\s+", " ", s or "").strip().lower()
def verify(con, checks):
    """checks: [(so_hieu, art_no, evidence)]. Trả về danh sách mục không khớp."""
    miss = []; cache = {}
    for so, art, ev in checks:
        k = (so, art)
        if k not in cache:
            r = con.execute("SELECT a.body FROM articles a JOIN documents d ON d.id=a.doc_id WHERE d.so_hieu=? AND a.art_no=?", k).fetchone()
            cache[k] = _norm(r[0]) if r else None
        if cache[k] is None or _norm(ev) not in cache[k]: miss.append(f"{so}, Điều {art}: {ev[:70]}")
    return miss

def vnd(x): return f"{x:,.0f}".replace(",", ".") + " đồng"
def pct(x): return f"{x*100:g}%".replace(".", ",")
def need_num(d, k, lo=0.0, req=True):
    if d.get(k) in (None, ""):
        if req: raise ValueError(f"Thiếu {k}")
        return 0.0
    v = float(d[k])
    if v < lo: raise ValueError(f"{k} không hợp lệ")
    return v
def d_(s):
    try: return datetime.date.fromisoformat(s)
    except Exception: raise ValueError("Ngày phải có dạng YYYY-MM-DD")
def eom(y, m): return datetime.date(y, m, calendar.monthrange(y, m)[1])
def add_months(y, m, k):
    t = y * 12 + (m - 1) + k; return t // 12, t % 12 + 1

GT = "48/2024/QH15"; TN = "67/2025/QH15"; ND320 = "320/2025/NĐ-CP"; QLT = "108/2025/QH15"; ND252 = "252/2026/NĐ-CP"; ND125 = "125/2020/NĐ-CP"; KH = "12/VBHN-BTC"; DP = "16/VBHN-BTC"; TC = "109/2025/QH15"

# ---------------- GTGT: phương pháp khấu trừ ----------------
CHK_GTGT = [(GT, "9", "Mức thuế suất 0% áp dụng đối với hàng hóa, dịch vụ sau đây"), (GT, "9", "Mức thuế suất 5% áp dụng đối với hàng hóa, dịch vụ sau đây"),
            (GT, "9", "Mức thuế suất 10% áp dụng đối với hàng hóa, dịch vụ không quy định tại khoản 1 và khoản 2"),
            (GT, "11", "số thuế giá trị gia tăng đầu ra trừ số thuế giá trị gia tăng đầu vào được khấu trừ"),
            (GT, "14", "tính theo tỷ lệ % giữa doanh thu của hàng hóa, dịch vụ chịu thuế giá trị gia tăng so với tổng doanh thu hàng hóa, dịch vụ bán ra"),
            (GT, "14", "được khấu trừ vào tháng, quý tiếp theo")]
def gtgt_khau_tru(d):
    rows = d.get("sales") or []
    if not rows: raise ValueError("Cần ít nhất một dòng doanh thu bán ra")
    out_tax, steps = 0.0, []
    for r in rows:
        base = float(r["base"]); rate = float(r["rate"])
        if rate not in (0, 5, 10): raise ValueError("Thuế suất chỉ nhận 0, 5, 10 (%)")
        t = base * rate / 100; out_tax += t; steps.append(f"Thuế đầu ra: {vnd(base)} × {rate:g}% = {vnd(t)}")
    direct = need_num(d, "input_direct", req=False); shared = need_num(d, "input_shared", req=False)
    rev_t = need_num(d, "rev_taxable", req=False); rev_all = need_num(d, "rev_total", req=False)
    ratio = 0.0
    if shared > 0:
        if rev_all <= 0 or rev_t > rev_all: raise ValueError("Cần doanh thu chịu thuế ≤ tổng doanh thu > 0 để phân bổ thuế đầu vào dùng chung")
        ratio = rev_t / rev_all; steps.append(f"Tỷ lệ phân bổ đầu vào dùng chung = {vnd(rev_t)} / {vnd(rev_all)} = {ratio*100:.4f}%")
    ded = direct + shared * ratio; steps.append(f"Thuế đầu vào được khấu trừ = {vnd(direct)} + {vnd(shared)} × tỷ lệ = {vnd(ded)}")
    carry_in = need_num(d, "carry_in", req=False)
    net = out_tax - ded - carry_in
    steps.append(f"Thuế phải nộp = thuế đầu ra − đầu vào được khấu trừ − số còn được khấu trừ kỳ trước = {vnd(out_tax)} − {vnd(ded)} − {vnd(carry_in)} = {vnd(net)}")
    rows_out = [["Thuế GTGT đầu ra", vnd(out_tax)], ["Thuế GTGT đầu vào được khấu trừ", vnd(ded)], ["Số còn được khấu trừ kỳ trước", vnd(carry_in)]]
    if net >= 0: rows_out.append(["THUẾ GTGT PHẢI NỘP", vnd(net)])
    else: rows_out.append(["Số thuế đầu vào chưa khấu trừ hết (khấu trừ vào kỳ sau, hoặc xét điều kiện hoàn thuế)", vnd(-net)])
    return dict(rows=rows_out, steps=steps, formula="Thuế phải nộp = Thuế đầu ra − Thuế đầu vào được khấu trừ; đầu ra = giá tính thuế × thuế suất",
                basis=[f"Luật Thuế GTGT {GT}: Điều 9 (thuế suất 0%, 5%, 10%), Điều 11 khoản 1, Điều 14 khoản 1 điểm b, đ"],
                assumptions=["Giá tính thuế do bạn nhập; chưa kiểm tra điều kiện hóa đơn, chứng từ thanh toán không dùng tiền mặt của đầu vào (Điều 14 khoản 2)", "Đầu vào dùng chung phân bổ theo tỷ lệ doanh thu chịu thuế/tổng doanh thu"]), CHK_GTGT

# ---------------- GTGT: tính trực tiếp ----------------
CHK_TT = [(GT, "12", "Phân phối, cung cấp hàng hóa: 1%"), (GT, "12", "Dịch vụ, xây dựng không bao thầu nguyên vật liệu: 5%"),
          (GT, "12", "Sản xuất, vận tải, dịch vụ có gắn với hàng hóa, xây dựng có bao thầu nguyên vật liệu: 3%"), (GT, "12", "Hoạt động kinh doanh khác: 2%"),
          (GT, "12", "giá thanh toán của vàng, bạc, đá quý bán ra trừ giá thanh toán của vàng, bạc, đá quý mua vào tương ứng"),
          (GT, "12", "giá trị gia tăng nhân với thuế suất thuế giá trị gia tăng")]
def gtgt_truc_tiep(d):
    kind = d.get("kind"); steps = []
    if kind == "doanh_thu":
        RATES = {"b1": (1, "Phân phối, cung cấp hàng hóa"), "b2": (5, "Dịch vụ, xây dựng không bao thầu nguyên vật liệu"), "b3": (3, "Sản xuất, vận tải, dịch vụ gắn với hàng hóa, xây dựng có bao thầu nguyên vật liệu"), "b4": (2, "Hoạt động kinh doanh khác")}
        tot, rows = 0.0, []
        for k, (r, name) in RATES.items():
            v = need_num(d, k, req=False)
            if v: t = v * r / 100; tot += t; steps.append(f"{name}: {vnd(v)} × {r}% = {vnd(t)}"); rows.append([f"{name} ({r}%)", vnd(t)])
        if not rows: raise ValueError("Nhập doanh thu ít nhất một nhóm")
        rows.append(["THUẾ GTGT PHẢI NỘP", vnd(tot)])
        return dict(rows=rows, steps=steps, formula="Thuế GTGT = Doanh thu × tỷ lệ % theo nhóm ngành", basis=[f"Luật Thuế GTGT {GT}, Điều 12 khoản 2 điểm b"],
                    assumptions=["Chỉ áp dụng cho đối tượng tại điểm a khoản 2 Điều 12 (ví dụ doanh nghiệp doanh thu dưới 01 tỷ đồng, hộ, cá nhân kinh doanh)", "Nhóm ngành do bạn chọn; việc phân nhóm chi tiết theo hướng dẫn của Bộ Tài chính"]), CHK_TT
    sell = need_num(d, "sell"); buy = need_num(d, "buy"); rate = need_num(d, "rate")
    va = sell - buy; tax = max(0.0, va) * rate / 100
    return dict(rows=[["Giá trị gia tăng (bán ra − mua vào)", vnd(va)], ["THUẾ GTGT PHẢI NỘP", vnd(tax)]], steps=[f"Giá trị gia tăng = {vnd(sell)} − {vnd(buy)} = {vnd(va)}", f"Thuế = {vnd(max(va,0))} × {rate:g}% = {vnd(tax)}"],
                formula="Thuế = Giá trị gia tăng × thuế suất (vàng, bạc, đá quý)", basis=[f"Luật Thuế GTGT {GT}, Điều 12 khoản 1"], assumptions=["Thuế suất do bạn nhập theo quy định áp dụng cho vàng, bạc, đá quý"]), CHK_TT

# ---------------- GTGT: hoàn thuế hàng xuất khẩu ----------------
CHK_HOAN = [(GT, "15", "từ 300 triệu đồng trở lên thì được hoàn thuế giá trị gia tăng theo tháng, quý"), (GT, "15", "không vượt quá 10% doanh thu của hàng hóa, dịch vụ xuất khẩu của kỳ hoàn thuế")]
def gtgt_hoan_xk(d):
    unref = need_num(d, "unrefunded"); exp = need_num(d, "export_revenue")
    ok = unref >= 300e6; cap = exp * 0.10; ref = min(unref, cap) if ok else 0.0
    steps = [f"Điều kiện: thuế đầu vào chưa khấu trừ hết {vnd(unref)} {'≥' if ok else '<'} 300.000.000 đồng", f"Mức hoàn tối đa = 10% × doanh thu xuất khẩu = 10% × {vnd(exp)} = {vnd(cap)}", f"Số được hoàn = {vnd(ref)}; phần còn lại {vnd(unref-ref)} khấu trừ vào kỳ sau"]
    return dict(rows=[["Đủ ngưỡng 300 triệu đồng", "Có" if ok else "Chưa"], ["Số thuế được hoàn tối đa", vnd(ref)], ["Phần chuyển kỳ sau", vnd(unref - ref)]], steps=steps,
                formula="Hoàn = min(thuế đầu vào chưa khấu trừ hết; 10% × doanh thu hàng hóa, dịch vụ xuất khẩu), khi thuế đầu vào chưa khấu trừ hết ≥ 300 triệu đồng",
                basis=[f"Luật Thuế GTGT {GT}, Điều 15 khoản 1 điểm a, b"], assumptions=["Chỉ áp dụng cho trường hợp hoàn thuế hàng hóa, dịch vụ xuất khẩu; các điều kiện khác và trường hợp loại trừ tại Điều 15 chưa được kiểm tra", "Với cơ sở vừa xuất khẩu vừa bán nội địa, hãy nhập thuế đầu vào đã phân bổ cho hoạt động xuất khẩu"]), CHK_HOAN

# ---------------- TNDN ----------------
CHK_TNDN = [(TN, "10", "Thuế suất thuế thu nhập doanh nghiệp là 20%"), (TN, "10", "Thuế suất 15% áp dụng đối với doanh nghiệp có tổng doanh thu năm không quá 03 tỷ đồng"),
            (TN, "10", "Thuế suất 17% áp dụng đối với doanh nghiệp có tổng doanh thu năm từ trên 03 tỷ đồng đến không quá"), (ND320, "11", "50 tỷ đồng"),
            (TN, "10", "là tổng doanh thu của kỳ tính thuế thu nhập doanh nghiệp trước liền kề"), (ND320, "12", "được tính bằng thu nhập tính thuế nhân với"),
            (ND252, "24", "không được thấp hơn 80% số thuế, khoản thu khác phải nộp theo quyết toán"),
            ("320/2025/NĐ-CP", "11", "chia cho số tháng doanh nghiệp thực tế hoạt động sản xuất, kinh doanh trong kỳ tính thuế nhân với 12 tháng"), ("320/2025/NĐ-CP", "11", "doanh thu từ hoạt động tài chính và thu nhập khác trên Phụ lục")]
def tndn(d):
    ti = float(d["taxable_income"]) if d.get("taxable_income") not in (None, "") else None
    if ti is None: raise ValueError("Thiếu thu nhập tính thuế")
    prev = need_num(d, "prev_revenue"); pm = need_num(d, "prev_months", req=False); note = ""
    if 0 < pm < 12: prev = prev / pm * 12; note = f"Năm trước liền kề hoạt động {pm:g} tháng: doanh thu quy đổi = doanh thu thực tế / {pm:g} × 12 = {vnd(prev)} (Nghị định 320/2025 Điều 11 khoản 4 điểm a)"
    if prev <= 3e9: rate, why = 0.15, "tổng doanh thu năm trước liền kề không quá 03 tỷ đồng"
    elif prev <= 50e9: rate, why = 0.17, "tổng doanh thu năm trước liền kề từ trên 03 tỷ đến không quá 50 tỷ đồng"
    else: rate, why = 0.20, "mức phổ thông (doanh thu trên 50 tỷ đồng)"
    tax = max(0.0, ti) * rate; paid = need_num(d, "provisional_paid", req=False); mn = tax * 0.8
    steps = ([note] if note else []) + [f"Thuế suất {pct(rate)}: {why}", f"Thuế TNDN = {vnd(max(ti,0))} × {pct(rate)} = {vnd(tax)}"]
    rows = [["Thuế suất áp dụng", pct(rate)], ["THUẾ TNDN PHẢI NỘP TRONG KỲ", vnd(tax)], ["Mức tạm nộp 04 quý tối thiểu (80%)", vnd(mn)]]
    if paid:
        rows.append(["Đã tạm nộp", vnd(paid)]); rows.append(["Còn phải nộp sau quyết toán" if tax >= paid else "Nộp thừa", vnd(abs(tax - paid))])
        if paid < mn: steps.append(f"Tổng tạm nộp {vnd(paid)} thấp hơn mức tối thiểu {vnd(mn)} → phát sinh tiền chậm nộp trên số nộp thiếu theo Điều 24 khoản 3 điểm b Nghị định 252/2026")
    return dict(rows=rows, steps=steps, formula="Thuế TNDN = Thu nhập tính thuế × thuế suất; thuế suất theo doanh thu năm trước liền kề (15% / 17% / 20%)",
                basis=[f"Luật Thuế TNDN {TN}, Điều 10 khoản 1, 2, 3", f"Nghị định {ND320}, Điều 11 và Điều 12", f"Nghị định {ND252}, Điều 24 khoản 3 điểm a, b"],
                assumptions=["Thu nhập tính thuế do bạn nhập (đã trừ chi phí không hợp lệ, thu nhập miễn thuế, lỗ chuyển...)", "Tổng doanh thu năm trước gồm doanh thu bán hàng, dịch vụ (sau giảm trừ), doanh thu tài chính và thu nhập khác (Nghị định 320/2025 Điều 11 khoản 4); công ty con hoặc có quan hệ liên kết với doanh nghiệp không đủ điều kiện thì không được 15%/17% (chưa kiểm tra tự động)", "Chưa tính các mức thuế suất đặc biệt (dầu khí, tài nguyên quý hiếm...) và ưu đãi thuế", "Chưa tính tiền chậm nộp bằng số"]), CHK_TNDN

# ---------------- Tiền chậm nộp ----------------
CHK_CN = [(QLT, "16", "Mức tính tiền chậm nộp bằng 0,03%/ngày tính trên số tiền thuế"), (ND252, "26", "Thời gian tính tiền chậm nộp được tính liên tục kể từ ngày tiếp theo liền kề của ngày cuối cùng của thời hạn nộp thuế"),
          (ND252, "26", "đến ngày liền kề trước ngày số tiền nợ thuế")]
def tien_cham_nop(d):
    amt = need_num(d, "amount"); due = d_(d["due_date"]); paid = d_(d["pay_date"])
    days = max(0, (paid - due).days - 1)
    fee = amt * 0.0003 * days
    return dict(rows=[["Số ngày tính chậm nộp", f"{days} ngày"], ["TIỀN CHẬM NỘP", vnd(fee)]],
                steps=[f"Tính từ ngày {(due+datetime.timedelta(days=1)).strftime('%d/%m/%Y')} đến ngày {(paid-datetime.timedelta(days=1)).strftime('%d/%m/%Y')} = {days} ngày", f"Tiền chậm nộp = {vnd(amt)} × 0,03% × {days} = {vnd(fee)}"],
                formula="Tiền chậm nộp = Số tiền thuế chậm nộp × 0,03% × số ngày chậm nộp (từ ngày liền sau hạn nộp đến ngày liền trước ngày nộp)", basis=[f"Luật Quản lý thuế {QLT}, Điều 16 khoản 2 điểm a", f"Nghị định {ND252}, Điều 26 khoản 1 điểm a"],
                assumptions=["Mức 0,03%/ngày theo Luật; Chính phủ có thể điều chỉnh (khoản 6 Điều 16)", "Chưa xét các trường hợp không tính tiền chậm nộp (Điều 26 khoản 3), gia hạn nộp thuế hoặc nộp từng phần"]), CHK_CN

# ---------------- Hạn nộp hồ sơ khai thuế ----------------
CHK_HAN = [(ND252, "10", "chậm nhất là ngày thứ 20 của tháng tiếp theo tháng phát sinh nghĩa vụ thuế"), (ND252, "10", "chậm nhất là ngày cuối cùng của tháng đầu của quý tiếp theo quý phát sinh nghĩa vụ thuế"),
           (ND252, "10", "chậm nhất là ngày cuối cùng của tháng đầu tiên của năm dương lịch tiếp theo hoặc của năm tài chính tiếp theo"), (ND252, "10", "chậm nhất là ngày thứ 10 kể từ ngày tiếp theo ngày phát sinh nghĩa vụ thuế"),
           (ND252, "10", "Chậm nhất là ngày cuối cùng của tháng thứ 03 kể từ ngày kết thúc kỳ quyết toán thuế"), (ND252, "10", "Chậm nhất là ngày thứ 45 kể từ ngày người nộp thuế có quyết định về việc chấm dứt hoạt động"),
           (ND252, "10", "Chậm nhất là ngày cuối cùng của tháng thứ 04 kể từ ngày kết thúc năm dương lịch đối với hồ sơ quyết toán")]
def han_khai(d):
    k = d.get("kind"); y = int(d.get("year") or 0); m = int(d.get("month") or 0); q = int(d.get("quarter") or 0)
    if k == "thang":
        if not (y and 1 <= m <= 12): raise ValueError("Nhập năm và tháng phát sinh")
        yy, mm = add_months(y, m, 1); dl = datetime.date(yy, mm, 20); rule = "ngày thứ 20 của tháng tiếp theo tháng phát sinh nghĩa vụ thuế (Điều 10 khoản 2)"
    elif k == "quy":
        if not (y and 1 <= q <= 4): raise ValueError("Nhập năm và quý")
        yy, mm = add_months(y, q * 3, 1); dl = eom(yy, mm); rule = "ngày cuối cùng của tháng đầu của quý tiếp theo (Điều 10 khoản 3)"
    elif k == "nam":
        if not y: raise ValueError("Nhập năm")
        dl = eom(y + 1, 1); rule = "ngày cuối cùng của tháng đầu tiên của năm dương lịch tiếp theo (Điều 10 khoản 4)"
    elif k == "tung_lan":
        ev = d_(d["event_date"]); dl = ev + datetime.timedelta(days=10); rule = "ngày thứ 10 kể từ ngày tiếp theo ngày phát sinh nghĩa vụ thuế (Điều 10 khoản 1)"
    elif k == "quyet_toan":
        if not y: raise ValueError("Nhập năm kết thúc kỳ quyết toán")
        dl = eom(y + 1, 3); rule = "ngày cuối cùng của tháng thứ 03 kể từ ngày kết thúc kỳ quyết toán (năm dương lịch) (Điều 10 khoản 5 điểm a)"
    elif k == "tncn_truc_tiep":
        if not y: raise ValueError("Nhập năm")
        dl = eom(y + 1, 4); rule = "ngày cuối cùng của tháng thứ 04 kể từ ngày kết thúc năm dương lịch, quyết toán TNCN trực tiếp từ tiền lương, tiền công (Điều 10 khoản 5 điểm c)"
    elif k == "cham_dut":
        ev = d_(d["event_date"]); dl = ev + datetime.timedelta(days=45); rule = "ngày thứ 45 kể từ ngày có quyết định chấm dứt hoạt động, giải thể, sáp nhập... (Điều 10 khoản 5 điểm b)"
    else: raise ValueError("Loại hồ sơ không hợp lệ")
    wd = ["Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy", "Chủ Nhật"][dl.weekday()]
    return dict(rows=[["HẠN NỘP HỒ SƠ KHAI THUẾ CHẬM NHẤT", f"{dl.strftime('%d/%m/%Y')} ({wd})"]], steps=[f"Quy tắc: {rule}"], formula="Xác định theo loại kỳ khai và quy định tại Điều 10 Nghị định 252/2026/NĐ-CP",
                basis=[f"Nghị định {ND252}, Điều 10"], assumptions=["Kỳ quyết toán được hiểu là năm dương lịch", "Chưa xét việc lùi hạn khi trùng ngày nghỉ (nếu có quy định riêng) và các trường hợp riêng: dầu khí, bất động sản, hộ kinh doanh (theo Nghị định 68/2026), hải quan", "Với 'ngày thứ N kể từ ngày...' tính ngày sự kiện + N ngày"]), CHK_HAN

# ---------------- Phạt chậm nộp hồ sơ khai thuế ----------------
CHK_PHAT13 = [(ND125, "13", "Phạt tiền từ 2.000.000 đồng đến 5.000.000 đồng đối với hành vi nộp hồ sơ khai thuế quá thời hạn từ 01"), (ND125, "13", "Phạt tiền từ 5.000.000 đồng đến 8.000.000 đồng đối với hành vi nộp hồ sơ khai thuế quá thời hạn quy định từ 31 ngày đến 60 ngày"),
              (ND125, "13", "Nộp hồ sơ khai thuế quá thời hạn quy định từ 61 ngày đến 90 ngày"), (ND125, "13", "Phạt tiền từ 15.000.000 đồng đến 25.000.000 đồng đối với hành vi nộp hồ sơ khai thuế quá thời hạn"),
              (ND125, "13", "Phạt cảnh cáo đối với hành vi nộp hồ sơ khai thuế quá thời hạn từ 01 ngày đến 05 ngày và có tình tiết")]
def phat_cham_ho_so(d):
    days = int(need_num(d, "days_late")); mitig = bool(d.get("mitigating")); nt = d.get("tax_due_nonzero", True); paid_before = bool(d.get("paid_before_inspection"))
    if days <= 0: raise ValueError("Số ngày quá hạn phải > 0")
    if days <= 5 and mitig: r, art = "Phạt cảnh cáo", "khoản 1"
    elif days <= 30: r, art = "Phạt tiền từ 2.000.000 đến 5.000.000 đồng", "khoản 2"
    elif days <= 60: r, art = "Phạt tiền từ 5.000.000 đến 8.000.000 đồng", "khoản 3"
    elif days <= 90: r, art = "Phạt tiền từ 8.000.000 đến 15.000.000 đồng", "khoản 4 điểm a"
    elif not nt: r, art = "Phạt tiền từ 8.000.000 đến 15.000.000 đồng (quá 90 ngày, không phát sinh thuế phải nộp)", "khoản 4 điểm b"
    elif paid_before: r, art = "Phạt tiền từ 15.000.000 đến 25.000.000 đồng (đã nộp đủ thuế, tiền chậm nộp trước khi bị kiểm tra, thanh tra hoặc lập biên bản; mức phạt tối đa còn bị giới hạn bởi số thuế phát sinh, xem Điều 13 khoản 5)", "khoản 5"
    else: r, art = "Không thuộc Điều 13: nộp sau 90 ngày, có phát sinh thuế và chưa nộp đủ trước khi bị kiểm tra là hành vi thuộc nhóm trốn thuế (Điều 17 khoản 1 điểm a)", "Điều 17"
    return dict(rows=[["Số ngày quá hạn", f"{days} ngày"], ["KẾT QUẢ", r], ["Căn cứ", f"Điều 13 Nghị định 125/2020 {art}" if art != "Điều 17" else art]], steps=[f"Quá hạn {days} ngày → {r}"],
                formula="Tra khung phạt theo số ngày nộp hồ sơ khai thuế quá hạn", basis=[f"Nghị định {ND125} (bản hợp nhất), Điều 13"], assumptions=["Chỉ tra khung phạt; mức phạt cụ thể trong khung do người có thẩm quyền quyết định", "Chưa xét tình tiết tăng nặng, giảm nhẹ ngoài điều kiện bạn chọn, thời hiệu xử phạt, và biện pháp khắc phục (buộc nộp tiền chậm nộp)"]), CHK_PHAT13

# ---------------- Phạt khai sai / trốn thuế ----------------
CHK_PHAT16 = [(ND125, "16", "Phạt 20% số tiền thuế khai thiếu hoặc số tiền thuế đã được miễn, giảm, hoàn cao hơn so với quy định"), (ND125, "17", "Phạt tiền 1 lần số thuế trốn"), (ND125, "17", "Phạt tiền 1,5 lần số tiền thuế trốn"),
              (ND125, "17", "Phạt tiền 2 lần số thuế trốn"), (ND125, "17", "Phạt tiền 2,5 lần số tiền thuế trốn"), (ND125, "17", "Phạt tiền 3 lần số tiền thuế trốn")]
def phat_khai_sai(d):
    t = need_num(d, "tax_amount"); kind = d.get("kind")
    if kind == "khai_sai": f, art = 0.2, "Điều 16 khoản 1"
    else:
        f = {"1": 1.0, "1.5": 1.5, "2": 2.0, "2.5": 2.5, "3": 3.0}.get(str(d.get("multiplier")))
        if f is None: raise ValueError("Chọn hệ số 1; 1,5; 2; 2,5 hoặc 3")
        art = "Điều 17 khoản " + {1.0: "1", 1.5: "2", 2.0: "3", 2.5: "4", 3.0: "5"}[f]
    fine = t * f
    return dict(rows=[["Số thuế khai thiếu/trốn", vnd(t)], ["Hệ số phạt", f"{f:g} lần" if kind != "khai_sai" else "20%"], ["MỨC PHẠT TIỀN", vnd(fine)]], steps=[f"{vnd(t)} × {f:g} = {vnd(fine)}"],
                formula="Tiền phạt = Số thuế khai thiếu (hoặc trốn) × hệ số phạt", basis=[f"Nghị định {ND125} (bản hợp nhất), {art}"],
                assumptions=["Hệ số do bạn chọn: việc xác định hành vi là khai sai hay trốn thuế, và số tình tiết tăng nặng, giảm nhẹ quyết định hệ số, phải đối chiếu Điều 16, 17 và Điều 6", "Chưa gồm biện pháp khắc phục: nộp đủ thuế thiếu, tiền chậm nộp"]), CHK_PHAT16

# ---------------- Khấu hao TSCĐ ----------------
CHK_KH = [(KH, "13", "Phương pháp khấu hao đường thẳng"), (KH, "13", "Phương pháp khấu hao theo số dư giảm dần có điều chỉnh"), (KH, "13", "Phương pháp khấu hao theo số lượng, khối lượng sản phẩm"),
          (KH, "14", "Mức trích khấu hao trung bình hàng năm của tài sản cố định = Nguyên giá của tài sản cố định"), (KH, "14", "Mức trích khấu hao trung bình hàng tháng bằng số khấu hao phải trích cả năm chia cho 12 tháng"),
          (KH, "14", "Đến 4 năm (t ≤ 4 năm) 1,5"), (KH, "14", "Trên 4 đến 6 năm (4 năm < t ≤ 6 năm) 2,0"), (KH, "14", "Trên 6 năm (t > 6 năm) 2,5"),
          (KH, "14", "thì kể từ năm đó mức khấu hao được tính bằng giá trị còn lại của tài sản cố định chia cho số năm sử dụng còn lại của tài sản cố định")]
def khau_hao(d):
    m = d.get("method"); cost = need_num(d, "cost"); yrs = int(need_num(d, "years", req=m != "san_luong")) if m != "san_luong" else 0
    if m == "duong_thang":
        if yrs <= 0: raise ValueError("Thời gian trích khấu hao phải > 0")
        yearly = cost / yrs; rows = [["Mức khấu hao năm", vnd(yearly)], ["Mức khấu hao tháng", vnd(yearly / 12)]]
        sched = [[i + 1, yearly, cost - yearly * (i + 1)] for i in range(yrs)]
        return dict(rows=rows, table=dict(head=["Năm", "Khấu hao", "Giá trị còn lại"], rows=[[a, vnd(b), vnd(max(c, 0))] for a, b, c in sched]),
                    steps=[f"Mức khấu hao năm = {vnd(cost)} / {yrs} = {vnd(yearly)}", f"Mức khấu hao tháng = {vnd(yearly)} / 12 = {vnd(yearly/12)}"], formula="Khấu hao năm = Nguyên giá / Thời gian trích khấu hao; tháng = năm / 12",
                    basis=[f"Thông tư hợp nhất {KH} (Thông tư 45/2013 đã sửa đổi), Điều 13 và Phụ lục 2 mục I"], assumptions=["Chưa tính khấu hao theo ngày/tháng đưa vào sử dụng giữa năm; chưa kiểm tra khung thời gian tại Phụ lục 1; khấu hao nhanh không quá 2 lần mức đường thẳng (Điều 13 khoản 2 điểm a)"]), CHK_KH
    if m == "so_du_giam":
        if yrs <= 0: raise ValueError("Thời gian trích khấu hao phải > 0")
        hs = 1.5 if yrs <= 4 else 2.0 if yrs <= 6 else 2.5
        rem = cost; rows = []; switched = False
        for i in range(1, yrs + 1):
            left = yrs - i + 1; fast = rem * (1 / yrs) * hs; avg = rem / left
            if fast <= avg or switched: dep = avg; switched = True
            else: dep = fast
            rem -= dep; rows.append([i, vnd(dep), vnd(max(rem, 0))])
        return dict(rows=[["Hệ số điều chỉnh", f"{hs:g} lần"], ["Tỷ lệ khấu hao nhanh năm đầu", f"{100/yrs*hs:.2f}%"]], table=dict(head=["Năm", "Khấu hao", "Giá trị còn lại"], rows=rows),
                    steps=[f"Thời gian {yrs} năm → hệ số điều chỉnh {hs:g}", "Khấu hao năm = giá trị còn lại đầu năm × (1/số năm × hệ số); khi mức này ≤ giá trị còn lại / số năm còn lại thì chuyển sang chia đều phần còn lại"],
                    formula="Khấu hao năm = Giá trị còn lại × Tỷ lệ khấu hao nhanh; tỷ lệ nhanh = tỷ lệ đường thẳng × hệ số điều chỉnh (1,5 / 2,0 / 2,5)", basis=[f"Thông tư hợp nhất {KH}, Điều 13 và Phụ lục 2 mục II"],
                    assumptions=["Chỉ áp dụng cho tài sản đầu tư mới là máy móc, thiết bị, dụng cụ làm việc đo lường, thí nghiệm (Điều 13 khoản 2 điểm b)", "Công thức trong PDF là hình ảnh; kết quả đã đối chiếu khớp ví dụ trong chính văn bản (tài sản 50 triệu, 5 năm: 20; 12; 7,2; 5,4; 5,4 triệu)"]), CHK_KH
    if m == "san_luong":
        cap = need_num(d, "capacity_units"); made = need_num(d, "units_period")
        if cap <= 0: raise ValueError("Sản lượng theo công suất thiết kế phải > 0")
        per = cost / cap; dep = made * per
        return dict(rows=[["Mức khấu hao bình quân/đơn vị sản phẩm", f"{per:,.4f} đồng".replace(",", ".")], ["Khấu hao trong kỳ", vnd(dep)]], steps=[f"Mức bình quân/đơn vị = {vnd(cost)} / {cap:,.0f} = {per:.4f}", f"Khấu hao = {made:,.0f} × {per:.4f} = {vnd(dep)}"],
                    formula="Khấu hao trong kỳ = Sản lượng thực tế trong kỳ × (Nguyên giá / Sản lượng theo công suất thiết kế)", basis=[f"Thông tư hợp nhất {KH}, Điều 13 và Phụ lục 2 mục III"],
                    assumptions=["Công thức trong PDF là hình ảnh; kết quả đã đối chiếu khớp ví dụ trong văn bản (450 triệu / 2.400.000 m³ = 187,5 đồng/m³)", "Chỉ áp dụng cho máy móc, thiết bị đáp ứng đủ các điều kiện tại Điều 13 khoản 2 điểm c"]), CHK_KH
    raise ValueError("Chọn phương pháp khấu hao")

# ---------------- Dự phòng ----------------
CHK_DP = [(DP, "6", "30% giá trị đối với khoản nợ phải thu quá hạn từ 6 tháng đến dưới 1 năm"), (DP, "6", "50% giá trị đối với khoản nợ phải thu quá hạn từ 1 năm đến dưới 2 năm"),
          (DP, "6", "70% giá trị đối với khoản nợ phải thu quá hạn từ 2 năm đến dưới 3 năm"), (DP, "6", "100% giá trị đối với khoản nợ phải thu từ 3 năm trở lên"),
          (DP, "6", "30% giá trị đối với khoản nợ phải thu quá hạn từ 3 tháng đến dưới 6 tháng"), (DP, "6", "50% giá trị đối với khoản nợ phải thu quá hạn từ 6 tháng đến dưới 9 tháng"),
          (DP, "6", "70% giá trị đối với khoản nợ phải thu quá hạn từ 9 tháng đến dưới 12 tháng"), (DP, "6", "100% giá trị đối với khoản nợ phải thu từ 12 tháng trở lên"),
          (DP, "6", "trích lập bổ sung số chênh lệch đó và ghi nhận vào chi phí trong kỳ")]
def du_phong_no(d):
    items = d.get("debts") or []
    if not items: raise ValueError("Nhập ít nhất một khoản nợ")
    telecom = bool(d.get("telecom_retail")); prev = need_num(d, "prev_balance", req=False); total = 0.0; table = []
    for it in items:
        amt = float(it["amount"]); mo = float(it["months_overdue"])
        if telecom: rate = 0.3 if 3 <= mo < 6 else 0.5 if 6 <= mo < 9 else 0.7 if 9 <= mo < 12 else 1.0 if mo >= 12 else 0.0
        else: rate = 0.3 if 6 <= mo < 12 else 0.5 if 12 <= mo < 24 else 0.7 if 24 <= mo < 36 else 1.0 if mo >= 36 else 0.0
        p = amt * rate; total += p; table.append([it.get("name") or "Khoản nợ", vnd(amt), f"{mo:g} tháng", pct(rate), vnd(p)])
    diff = total - prev
    rows = [["Dự phòng phải trích lập", vnd(total)], ["Số dư dự phòng đã trích năm trước", vnd(prev)]]
    if diff > 0: rows.append(["TRÍCH LẬP BỔ SUNG (ghi vào chi phí)", vnd(diff)])
    elif diff < 0: rows.append(["HOÀN NHẬP phần chênh lệch", vnd(-diff)])
    else: rows.append(["Không trích lập bổ sung", vnd(0)])
    return dict(rows=rows, table=dict(head=["Khoản nợ", "Giá trị", "Quá hạn", "Tỷ lệ", "Dự phòng"], rows=table), steps=[f"Tổng dự phòng = {vnd(total)}; so với số dư năm trước {vnd(prev)} → chênh lệch {vnd(diff)}"],
                formula="Dự phòng = Σ (giá trị nợ × tỷ lệ theo thời gian quá hạn); bổ sung hoặc hoàn nhập theo chênh lệch với số dư đã trích", basis=[f"Thông tư hợp nhất {DP}, Điều 6 khoản 2 điểm a, b và khoản 3"],
                assumptions=["Thời gian quá hạn tính theo thời hạn trả nợ gốc ban đầu, không tính gia hạn; khoản nợ phải đủ chứng từ và căn cứ khó đòi (khoản 1)", "Chưa xử lý nợ chưa đến hạn nhưng có bằng chứng khó thu hồi (khoản 2 điểm c): doanh nghiệp tự dự kiến mức tổn thất", "Chưa kiểm tra điều kiện bổ sung dự phòng từng khoản"]), CHK_DP

CHK_HTK = [(DP, "4", "Giá trị thuần có thể thực hiện được của hàng tồn kho do doanh nghiệp tự xác định là giá bán ước tính"), (DP, "4", "Lượng hàng tồn kho thực tế tại")]
def du_phong_htk(d):
    items = d.get("items") or []
    if not items: raise ValueError("Nhập ít nhất một mặt hàng")
    prev = need_num(d, "prev_balance", req=False); total = 0.0; table = []
    for it in items:
        q_ = float(it["qty"]); cost = float(it["cost"]); nrv = float(it["nrv"]); p = max(0.0, q_ * (cost - nrv)); total += p
        table.append([it.get("name") or "Mặt hàng", f"{q_:,.2f}", vnd(cost), vnd(nrv), vnd(p)])
    diff = total - prev
    rows = [["Dự phòng giảm giá HTK phải trích lập", vnd(total)], ["Số dư đã trích năm trước", vnd(prev)], ["TRÍCH LẬP BỔ SUNG" if diff > 0 else "HOÀN NHẬP" if diff < 0 else "Không thay đổi", vnd(abs(diff))]]
    return dict(rows=rows, table=dict(head=["Mặt hàng", "Số lượng", "Giá gốc/đv", "Giá trị thuần có thể thực hiện/đv", "Dự phòng"], rows=table), steps=[f"Mỗi mặt hàng: số lượng × (giá gốc − giá trị thuần có thể thực hiện), không âm. Tổng = {vnd(total)}"],
                formula="Dự phòng = Lượng hàng tồn kho thực tế × (Giá gốc theo sổ kế toán − Giá trị thuần có thể thực hiện được)", basis=[f"Thông tư hợp nhất {DP}, Điều 4 khoản 2, 3"],
                assumptions=["Giá trị thuần có thể thực hiện được do bạn nhập (giá bán ước tính trừ chi phí hoàn thành và tiêu thụ ước tính)", "Hàng tồn kho phải thuộc quyền sở hữu và có chứng từ hợp pháp (khoản 1)"]), CHK_HTK

# ---------------- TNCN không cư trú ----------------
CHK_NCT = [(TC, "21", "nhân (x) với thuế suất 20%")]
def tncn_khong_cu_tru(d):
    inc = need_num(d, "income"); tax = inc * 0.2
    return dict(rows=[["Tiền lương, tiền công nhận được do làm việc tại Việt Nam", vnd(inc)], ["THUẾ TNCN (20%)", vnd(tax)]], steps=[f"{vnd(inc)} × 20% = {vnd(tax)}"],
                formula="Thuế TNCN = Tổng tiền lương, tiền công nhận được do làm việc tại Việt Nam × 20%", basis=[f"Luật Thuế TNCN {TC}, Điều 21"], assumptions=["Chỉ cho cá nhân không cư trú, thu nhập từ tiền lương, tiền công", "Không phân biệt nơi trả thu nhập"]), CHK_NCT


# ---------------- TNCN: chuyển nhượng bất động sản; khấu trừ 10% ----------------
ND253 = "253/2026/NĐ-CP"
CHK_BDS = [(ND253, "57", "nhân (x) với thuế suất 2%"), (ND253, "57", "thì giá chuyển nhượng đất là giá đất theo bảng giá đất")]
def tncn_bds(d):
    price = need_num(d, "price"); table = need_num(d, "land_table_price", req=False); kind = d.get("kind", "dat")
    base = price; steps = [f"Giá chuyển nhượng ghi trên hợp đồng: {vnd(price)}"]
    if kind == "dat" and table > price:
        base = table; steps.append(f"Giá hợp đồng thấp hơn giá theo bảng giá đất ({vnd(table)}) nên lấy giá theo bảng giá đất (Điều 57 khoản 2)")
    tax = base * 0.02; steps.append(f"Thuế TNCN = {vnd(base)} × 2% = {vnd(tax)}")
    return dict(rows=[["Giá tính thuế", vnd(base)], ["THUẾ TNCN PHẢI NỘP (2%)", vnd(tax)]], steps=steps, formula="Thuế TNCN = Giá chuyển nhượng × 2% (cá nhân cư trú)",
                basis=[f"Nghị định {ND253}, Điều 57 khoản 1, 2"], assumptions=["Cá nhân cư trú chuyển nhượng bất động sản", "Chọn loại 'đất' khi chỉ chuyển nhượng quyền sử dụng đất; trường hợp có nhà, công trình gắn liền với đất cần xác định giá từng phần theo khoản 3 Điều 57 nên chưa tính tự động", "Chưa xét các trường hợp được miễn thuế (Điều 18 đến 20 Nghị định)"]), CHK_BDS

CHK_KT10 = [(ND253, "50", "mà mức chi trả thu nhập từ 05 triệu đồng/lần trở lên thì"), (ND253, "50", "theo tỷ lệ 10% trên thu nhập trước khi trả thu nhập cho cá nhân"), (ND253, "50", "được khấu trừ thuế theo tỷ lệ 10% khi cá nhân có yêu cầu"),
            (ND253, "50", "kể cả trường hợp cá nhân ký hợp đồng từ 03 tháng trở lên tại nhiều nơi")]
def tncn_khau_tru_10(d):
    amt = need_num(d, "amount"); ctr = d.get("contract", "khong"); req = bool(d.get("requested"))
    if ctr == "tu3": raise ValueError("Hợp đồng từ 03 tháng trở lên khấu trừ theo biểu lũy tiến từng phần: dùng công cụ tính thuế TNCN từ tiền lương")
    if amt >= 5e6: w, why = amt * 0.10, "mức chi trả từ 05 triệu đồng/lần trở lên: phải khấu trừ 10%"
    elif req: w, why = amt * 0.10, "dưới 05 triệu đồng/lần nhưng cá nhân có yêu cầu: khấu trừ 10%"
    else: w, why = 0.0, "dưới 05 triệu đồng/lần và cá nhân không yêu cầu: không bắt buộc khấu trừ"
    return dict(rows=[["Thu nhập chi trả/lần", vnd(amt)], ["THUẾ TNCN KHẤU TRỪ", vnd(w)], ["Thực nhận", vnd(amt - w)]], steps=[why, f"Thuế khấu trừ = {vnd(amt)} × 10% = {vnd(amt*.1)}" if w else "Không khấu trừ"],
                formula="Khấu trừ 10% trên thu nhập trước khi trả, khi chi trả từ 05 triệu đồng/lần (hoặc dưới mức đó nhưng cá nhân yêu cầu)", basis=[f"Nghị định {ND253}, Điều 50 khoản 2"],
                assumptions=["Cá nhân cư trú không ký hợp đồng lao động hoặc ký hợp đồng dưới 03 tháng", "Chưa xét trường hợp cá nhân có cam kết thu nhập chưa đến mức phải nộp thuế (Điều 50 khoản 2)"]), CHK_KT10


# ---------------- GTGT: xác định phương pháp tính thuế ----------------
ND181 = "181/2025/NĐ-CP"
CHK_PP = [(ND181, "21", "từ 01 tỷ đồng trở lên, trừ hộ, cá nhân sản xuất, kinh doanh"), (ND181, "21", "chia (:) số tháng hoạt động sản xuất, kinh doanh và nhân với (x) 12 tháng"),
          (ND181, "21", "Thời gian áp dụng ổn định phương pháp tính thuế là 02 năm liên tục"), (ND181, "21", "dưới 01 tỷ đồng đã thực hiện đầy đủ chế độ kế toán, sổ sách")]
def gtgt_phuong_phap(d):
    rev = need_num(d, "revenue"); months = need_num(d, "months", req=False); ho = bool(d.get("household")); full = bool(d.get("full_accounting", True)); steps = []
    est = rev
    if 0 < months < 12: est = rev / months * 12; steps.append(f"Hoạt động {months:g} tháng: doanh thu ước tính cả năm = {vnd(rev)} / {months:g} × 12 = {vnd(est)} (Điều 21 khoản 1 điểm b)")
    if ho: res, why = "Không thuộc Điều 21 (hộ, cá nhân sản xuất, kinh doanh)", "Hộ, cá nhân kinh doanh bị loại trừ khỏi phương pháp khấu trừ theo Điều 21; thực hiện theo quy định riêng (Nghị định 68/2026/NĐ-CP)"
    elif est >= 1e9 and full: res, why = "PHƯƠNG PHÁP KHẤU TRỪ THUẾ", f"Doanh thu {vnd(est)} từ 01 tỷ đồng trở lên và thực hiện đầy đủ chế độ kế toán, hóa đơn, chứng từ → khấu trừ"
    elif est >= 1e9: res, why = "CHƯA ĐỦ ĐIỀU KIỆN KHẤU TRỪ", "Doanh thu từ 01 tỷ đồng nhưng chưa thực hiện đầy đủ chế độ kế toán, hóa đơn, chứng từ nên chưa đáp ứng Điều 21"
    elif full: res, why = "TÍNH TRỰC TIẾP THEO DOANH THU (hoặc tự nguyện đăng ký khấu trừ)", f"Doanh thu {vnd(est)} dưới 01 tỷ đồng; được tự nguyện áp dụng khấu trừ nếu đã thực hiện đầy đủ chế độ kế toán, sổ sách, hóa đơn, chứng từ (khoản 2 điểm a)"
    else: res, why = "TÍNH TRỰC TIẾP THEO DOANH THU", f"Doanh thu {vnd(est)} dưới 01 tỷ đồng và chưa thực hiện đầy đủ chế độ kế toán"
    steps.append(why)
    return dict(rows=[["Doanh thu dùng để xác định", vnd(est)], ["KẾT QUẢ", res], ["Thời gian áp dụng ổn định", "02 năm liên tục"]], steps=steps,
                formula="Khấu trừ nếu doanh thu hằng năm ≥ 01 tỷ đồng (trừ hộ, cá nhân) và thực hiện đầy đủ chế độ kế toán, hóa đơn, chứng từ; kỳ doanh thu: tờ khai từ tháng 11 năm trước đến hết tháng 10 năm hiện tại",
                basis=[f"Nghị định {ND181}, Điều 21 khoản 1, 2"], assumptions=["Doanh thu là chỉ tiêu 'Tổng doanh thu hàng hóa, dịch vụ bán ra chịu thuế GTGT' trên các tờ khai của kỳ xác định", "Chưa xét trường hợp doanh nghiệp mới thành lập từ dự án đầu tư (điểm b khoản 2), tạm nghỉ kinh doanh (điểm c khoản 1) và các trường hợp bắt buộc/tự nguyện khác"]), CHK_PP


# ---------------- Hóa đơn điện tử: hạn lập hóa đơn, xử lý sự cố ----------------
ND254 = "254/2026/NĐ-CP"
CHK_HD = [(ND254, "9", "chậm nhất không quá ngày 07 của tháng sau tháng phát sinh việc cung cấp dịch vụ hoặc không quá 07 ngày kể từ ngày kết thúc kỳ quy ước"),
          (ND254, "9", "chậm nhất không quá ngày làm việc tiếp theo kể từ ngày hàng hóa được thông quan"),
          (ND254, "14", "Trong vòng 02 ngày làm việc kể từ ngày Cục Thuế có thông báo Hệ thống thông tin quản lý thuế hoạt động trở lại bình thường"),
          (ND254, "14", "Trong vòng 03 ngày làm việc kể từ ngày sự cố được khắc phục, người bán được thực hiện việc lập và gửi hóa đơn điện tử tới cơ quan thuế")]
def add_workdays(d0, n):
    d = d0
    while n > 0:
        d += datetime.timedelta(days=1)
        if d.weekday() < 5: n -= 1
    return d
def han_lap_hoa_don(d):
    k = d.get("kind"); wd = ["Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy", "Chủ Nhật"]
    if k == "doi_soat_thang":
        y = int(need_num(d, "year")); m = int(need_num(d, "month")); yy, mm = add_months(y, m, 1); dl = datetime.date(yy, mm, 7); rule = "chậm nhất ngày 07 của tháng sau tháng phát sinh việc cung cấp dịch vụ (Điều 9 khoản 4 điểm a)"; art = "Điều 9 khoản 4 điểm a"
    elif k == "doi_soat_ky":
        dl = d_(d["period_end"]) + datetime.timedelta(days=7); rule = "chậm nhất không quá 07 ngày kể từ ngày kết thúc kỳ quy ước (Điều 9 khoản 4 điểm a)"; art = "Điều 9 khoản 4 điểm a"
    elif k == "xuat_khau":
        dl = add_workdays(d_(d["event_date"]), 1); rule = "chậm nhất không quá ngày làm việc tiếp theo kể từ ngày hàng hóa được thông quan (Điều 9 khoản 1)"; art = "Điều 9 khoản 1"
    elif k == "he_thong_thue":
        dl = add_workdays(d_(d["event_date"]), 2); rule = "trong vòng 02 ngày làm việc kể từ ngày Cục Thuế thông báo hệ thống hoạt động bình thường trở lại (Điều 14 khoản 4)"; art = "Điều 14 khoản 4"
    elif k == "bat_kha_khang":
        dl = add_workdays(d_(d["event_date"]), 3); rule = "trong vòng 03 ngày làm việc kể từ ngày sự cố được khắc phục (Điều 14 khoản 5 điểm a)"; art = "Điều 14 khoản 5 điểm a"
    else: raise ValueError("Loại tình huống không hợp lệ")
    return dict(rows=[["HẠN LẬP VÀ GỬI HÓA ĐƠN CHẬM NHẤT", f"{dl.strftime('%d/%m/%Y')} ({wd[dl.weekday()]})"]], steps=[f"Quy tắc: {rule}"], formula="Xác định theo tình huống tại Điều 9 và Điều 14 Nghị định 254/2026/NĐ-CP",
                basis=[f"Nghị định {ND254}, {art}"], assumptions=["Ngày làm việc được tính là từ thứ Hai đến thứ Sáu; chưa loại trừ ngày nghỉ lễ, tết, nghỉ bù", "Chỉ áp dụng cho các tình huống nêu; thời điểm lập hóa đơn chung là thời điểm chuyển giao quyền sở hữu hoặc hoàn thành dịch vụ (Điều 9 khoản 1, 2)"]), CHK_HD

REGISTRY = {"gtgt_khau_tru": gtgt_khau_tru, "gtgt_truc_tiep": gtgt_truc_tiep, "gtgt_hoan_xk": gtgt_hoan_xk, "tndn": tndn, "cham_nop": tien_cham_nop, "han_khai": han_khai,
            "phat_cham_ho_so": phat_cham_ho_so, "phat_khai_sai": phat_khai_sai, "khau_hao": khau_hao, "du_phong_no": du_phong_no, "du_phong_htk": du_phong_htk, "tncn_khong_cu_tru": tncn_khong_cu_tru, "tncn_bds": tncn_bds, "gtgt_phuong_phap": gtgt_phuong_phap, "han_lap_hoa_don": han_lap_hoa_don, "tncn_khau_tru_10": tncn_khau_tru_10}
def _missing_docs(con, checks):
    have = {r[0] for r in con.execute("SELECT so_hieu FROM documents")}
    return sorted({so for so, _, _ in checks if so not in have})

def run(con, name, data):
    fn = REGISTRY.get(name)
    if not fn: raise KeyError(name)
    res, checks = fn(data)
    nodoc = _missing_docs(con, checks)
    if nodoc:
        return dict(error="Công cụ tạm dừng: cơ sở dữ liệu chưa có văn bản căn cứ " + ", ".join(nodoc) +
                    ". Cần bổ sung văn bản này vào danh mục nguồn rồi nạp lại để công cụ đối chiếu nguyên văn trước khi tính."), 409
    miss = verify(con, checks)
    if miss: return dict(error="Tham số không khớp văn bản trong cơ sở dữ liệu; công cụ từ chối tính. Cần quản trị viên kiểm tra: " + "; ".join(miss[:3])), 409
    return res, 200
