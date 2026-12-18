"""Sinh câu hỏi trắc nghiệm TÍNH TOÁN không giới hạn, từ dễ đến khó. Đáp án tính bằng công thức xác định (cùng tham số đã được calc.py đối chiếu với nguyên văn);
phương án sai là các lỗi thường gặp (quên giảm trừ, sai thuế suất, lệch ngày...). Mỗi câu có lời giải từng bước và căn cứ."""
import random, datetime, calendar, re
LEVELS = ["Dễ", "Trung bình", "Khó"]
def money(x):
    return f"{round(x):,.0f}".replace(",", ".") + " đồng"
def dstr(d): return d.strftime("%d/%m/%Y")
def eom(y, m): return datetime.date(y, m, calendar.monthrange(y, m)[1])
def add_months(y, m, k):
    t = y * 12 + (m - 1) + k; return t // 12, t % 12 + 1
def tr(x): return f"{x:g}".replace(".", ",") + " triệu đồng"

CTX = {}
def dec(t): return re.sub(r"(?<=\d)\.(?=\d{1,2}(?!\d))", ",", t) if isinstance(t, str) else t
def build(field, level, q, correct, wrongs, explain, doc, art, fmt):
    meta = dict(CTX); CTX.clear()
    c = fmt(correct); opts = []
    for w in wrongs:
        t = fmt(w)
        if t != c and t not in opts: opts.append(t)
    tries = 0
    while len(opts) < 3 and tries < 30 and not isinstance(correct, str):
        tries += 1
        if isinstance(correct, datetime.date): w = correct + datetime.timedelta(days=random.choice([-7, -3, -2, -1, 1, 2, 3, 7, 10, 30]))
        else: w = correct * random.choice([0.5, 0.75, 0.8, 0.9, 1.1, 1.2, 1.5, 2]) if correct else random.choice([1e5, 2e5, 5e5])
        t = fmt(w)
        if t != c and t not in opts: opts.append(t)
    opts = [dec(o) for o in opts[:3] + [c]]; random.shuffle(opts); c = dec(c)
    return dict(field=field, level=level, question=dec(q), options=opts, answer=opts.index(c), explain=dec(explain), doc=doc, art=art, meta=meta)

# ---------- TNCN ----------
BR = [(10e6, .05), (30e6, .10), (60e6, .20), (100e6, .30), (float("inf"), .35)]
def tncn_tax(ttt, br=BR):
    tax, prev = 0.0, 0.0
    for cap, r in br:
        part = max(0.0, min(ttt, cap) - prev); tax += part * r; prev = cap
        if ttt <= cap: break
    return tax
def tncn_ttt(inc, ins, dep): return max(0.0, inc - ins - 15.5e6 - 6.2e6 * dep)
def g_tncn(level):
    D, A = "109/2025/QH15", "9"; F = "Thuế TNCN"
    if level == "Dễ":
        x = random.randint(17, 32); inc = x * 1e6; c = inc - 15.5e6
        q = f"Cá nhân cư trú có thu nhập chịu thuế từ tiền lương {x} triệu đồng/tháng, không đóng bảo hiểm được trừ và không có người phụ thuộc. Thu nhập tính thuế TNCN trong tháng là bao nhiêu?"
        return build(F, level, q, c, [inc, inc - 6.2e6, inc - 21.7e6, inc - 15.5e6 - 6.2e6 + 1e6], f"Thu nhập tính thuế = {x} − 15,5 (giảm trừ bản thân) = {c/1e6:g} triệu đồng. Căn cứ Điều 8 khoản 2 và Điều 10 khoản 1 Luật Thuế TNCN 109/2025/QH15.", D, "10", money)
    if level == "Trung bình":
        inc = random.randint(22, 45) * 1e6; ins = random.choice([1.5, 2.1, 2.6, 3.15]) * 1e6; dep = random.choice([0, 1, 2])
        t = tncn_tax(tncn_ttt(inc, ins, dep)); CTX.update(k='tncn', inc=inc, ins=ins, dep=dep)
        q = f"Cá nhân cư trú có thu nhập chịu thuế từ tiền lương {inc/1e6:g} triệu đồng/tháng, bảo hiểm bắt buộc được trừ {ins/1e6:g} triệu đồng, {dep} người phụ thuộc. Thuế TNCN phải nộp trong tháng là bao nhiêu?"
        w = [tncn_tax(tncn_ttt(inc, 0, dep)), tncn_tax(tncn_ttt(inc, ins, 0)), tncn_ttt(inc, ins, dep) * .10, tncn_tax(tncn_ttt(inc, ins, dep + 1))]
        return build(F, level, q, t, w, f"Thu nhập tính thuế = {inc/1e6:g} − {ins/1e6:g} − 15,5 − 6,2 × {dep} = {tncn_ttt(inc, ins, dep)/1e6:.4g} triệu đồng; áp biểu lũy tiến từng phần (5% đến 10 triệu, 10% từ trên 10 đến 30 triệu, 20% từ trên 30 đến 60 triệu...) được {money(t)}. Căn cứ Điều 8, 9, 10.", D, A, money)
    inc = random.randint(75, 170) * 1e6; ins = random.choice([3.15, 4.2, 5.25, 6.3]) * 1e6; dep = random.choice([1, 2, 3])
    ttt = tncn_ttt(inc, ins, dep); t = tncn_tax(ttt); CTX.update(k='tncn', inc=inc, ins=ins, dep=dep)
    top = 0.35 if ttt > 100e6 else 0.30 if ttt > 60e6 else 0.20 if ttt > 30e6 else 0.10 if ttt > 10e6 else .05
    q = f"Cá nhân cư trú có thu nhập chịu thuế từ tiền lương {inc/1e6:g} triệu đồng/tháng, bảo hiểm bắt buộc được trừ {ins/1e6:g} triệu đồng, {dep} người phụ thuộc. Số thuế TNCN phải khấu trừ trong tháng là bao nhiêu?"
    w = [ttt * top, tncn_tax(tncn_ttt(inc, ins, 0)), tncn_tax(tncn_ttt(inc, 0, dep)), tncn_tax(max(0, inc - 15.5e6 - ins))]
    steps = []; prev = 0.0
    for cap, r in BR:
        part = max(0.0, min(ttt, cap) - prev)
        if part > 0: steps.append(f"{part/1e6:.4g} triệu × {int(r*100)}% = {money(part*r)}")
        prev = cap
        if ttt <= cap: break
    return build(F, level, q, t, w, f"Thu nhập tính thuế = {inc/1e6:g} − {ins/1e6:g} − 15,5 − 6,2 × {dep} = {ttt/1e6:.4g} triệu đồng. Tính lũy tiến từng phần: " + "; ".join(steps) + f". Tổng = {money(t)}. Phương án áp một thuế suất cho toàn bộ thu nhập là sai vì biểu thuế lũy tiến từng phần (Điều 9).", D, A, money)

def g_tncn_nct(level):
    inc = random.randint(15, 90) * 1e6
    return build("Thuế TNCN", "Dễ", f"Cá nhân không cư trú nhận tiền lương {inc/1e6:g} triệu đồng do làm việc tại Việt Nam. Thuế TNCN phải nộp theo Luật 109/2025/QH15 là bao nhiêu?", inc * .2, [inc * .1, inc * .05, tncn_tax(tncn_ttt(inc, 0, 0)), inc * .15], f"Cá nhân không cư trú: thuế = tổng tiền lương, tiền công nhận được do làm việc tại Việt Nam × 20% = {money(inc*.2)} (Điều 21), không áp biểu lũy tiến và không có giảm trừ gia cảnh.", "109/2025/QH15", "21", money)

# ---------- Tiền chậm nộp ----------
def g_chamnop(level):
    F = "Quản lý thuế"; D = "108/2025/QH15"; A = "16"
    base = datetime.date(2026, random.randint(1, 11), random.randint(1, 28)); k = random.randint(6, 45); pay = base + datetime.timedelta(days=k); days = k - 1
    if level == "Dễ":
        q = f"Hạn nộp thuế là ngày {dstr(base)}, người nộp thuế nộp ngày {dstr(pay)}. Theo cách tính (từ ngày liền sau hạn nộp đến ngày liền trước ngày nộp), số ngày tính tiền chậm nộp là bao nhiêu?"
        return build(F, level, q, days, [k, k + 1, k - 2, k + 2], f"Tính từ {dstr(base+datetime.timedelta(days=1))} đến {dstr(pay-datetime.timedelta(days=1))} = {days} ngày (Điều 26 Nghị định 252/2026/NĐ-CP).", D, A, lambda x: f"{int(x)} ngày")
    amt = random.choice([40, 60, 80, 100, 150, 240, 350, 500]) * 1e6
    fee = amt * 0.0003 * days
    if level == "Trung bình":
        CTX.update(k='cn', amt=amt, due=base, pay=pay)
        q = f"Doanh nghiệp nộp chậm {amt/1e6:g} triệu đồng tiền thuế: hạn nộp {dstr(base)}, ngày nộp {dstr(pay)}. Mức tính tiền chậm nộp 0,03%/ngày. Tiền chậm nộp là bao nhiêu?"
        return build(F, level, q, fee, [amt * 0.0003 * k, amt * 0.0003 * (k + 1), amt * 0.003 * days, amt * 0.0005 * days], f"Số ngày = {days}. Tiền chậm nộp = {money(amt)} × 0,03% × {days} = {money(fee)} (Điều 16 khoản 2 Luật Quản lý thuế; Điều 26 Nghị định 252/2026).", D, A, money)
    amt2 = random.choice([75, 120, 260, 480, 900]) * 1e6; late = datetime.date(2026, random.randint(3, 6), random.randint(25, 28)); pay2 = late + datetime.timedelta(days=random.randint(35, 70)); d2 = (pay2 - late).days - 1
    fee2 = amt2 * 0.0003 * d2; CTX.update(k='cn2', amt=amt2, due=late, pay=pay2)
    q = f"Doanh nghiệp còn nợ thuế {amt2/1e6:g} triệu đồng, hạn nộp {dstr(late)}, nộp toàn bộ vào ngày {dstr(pay2)}. Tổng số tiền doanh nghiệp phải nộp (thuế + tiền chậm nộp 0,03%/ngày) là bao nhiêu? (Giả định không thuộc trường hợp được miễn tiền chậm nộp.)"
    return build(F, level, q, amt2 + fee2, [amt2 + amt2 * 0.0003 * (d2 + 1), amt2 + amt2 * 0.0003 * (d2 + 2), amt2 + amt2 * 0.003 * d2, amt2 + fee2 * 2], f"Số ngày chậm = ({dstr(pay2)} − {dstr(late)}) − 1 = {d2} ngày. Tiền chậm nộp = {money(amt2)} × 0,03% × {d2} = {money(fee2)}. Tổng phải nộp = {money(amt2 + fee2)}.", D, A, money)

# ---------- Hạn nộp hồ sơ ----------
def g_han(level):
    F = "Quản lý thuế"; D = "252/2026/NĐ-CP"; A = "10"; y = 2026 + random.randint(0, 1)
    if level == "Dễ":
        m = random.randint(1, 12); yy, mm = add_months(y, m, 1); c = datetime.date(yy, mm, 20); CTX.update(k='han', kind='thang', year=y, month=m)
        return build(F, level, f"Hồ sơ khai thuế theo THÁNG của tháng {m}/{y} phải nộp chậm nhất vào ngày nào?", c, [eom(yy, mm), datetime.date(yy, mm, 10), datetime.date(yy, mm, 30 if mm != 2 else 28), add_months(y, m, 2) and datetime.date(*add_months(y, m, 2), 20)], f"Khai theo tháng: chậm nhất là ngày thứ 20 của tháng tiếp theo tháng phát sinh nghĩa vụ thuế, tức {dstr(c)} (Điều 10 khoản 2 Nghị định 252/2026).", D, A, dstr)
    if level == "Trung bình":
        qn = random.randint(1, 4); yy, mm = add_months(y, qn * 3, 1); c = eom(yy, mm); CTX.update(k='han', kind='quy', year=y, quarter=qn)
        return build(F, level, f"Hồ sơ khai thuế theo QUÝ của quý {qn}/{y} phải nộp chậm nhất vào ngày nào?", c, [datetime.date(yy, mm, 20), eom(*add_months(y, qn * 3, 0)), eom(*add_months(y, qn * 3, 2)), datetime.date(yy, mm, 30 if mm != 2 else 28)], f"Khai theo quý: chậm nhất là ngày cuối cùng của tháng đầu của quý tiếp theo, tức {dstr(c)} (Điều 10 khoản 3).", D, A, dstr)
    kind = random.choice(["qt", "tncn", "ct", "tl"])
    if kind == "qt":
        c = eom(y + 1, 3); CTX.update(k='han', kind='quyet_toan', year=y); return build(F, level, f"Doanh nghiệp có kỳ quyết toán là năm dương lịch {y}. Hồ sơ khai quyết toán thuế phải nộp chậm nhất vào ngày nào?", c, [eom(y + 1, 4), eom(y + 1, 1), eom(y + 1, 2), eom(y + 1, 5)], f"Quyết toán: chậm nhất là ngày cuối cùng của tháng thứ 03 kể từ ngày kết thúc kỳ quyết toán: 31/12/{y} + 3 tháng = {dstr(c)} (Điều 10 khoản 5 điểm a).", D, A, dstr)
    if kind == "tncn":
        c = eom(y + 1, 4); CTX.update(k='han', kind='tncn_truc_tiep', year=y); return build(F, level, f"Cá nhân có thu nhập từ tiền lương, tiền công trực tiếp quyết toán thuế TNCN năm {y}. Hạn nộp hồ sơ quyết toán là ngày nào?", c, [eom(y + 1, 3), eom(y + 1, 5), eom(y + 1, 1), eom(y + 1, 2)], f"Điều 10 khoản 5 điểm c: ngày cuối cùng của tháng thứ 04 kể từ ngày kết thúc năm dương lịch: {dstr(c)}.", D, A, dstr)
    ev = datetime.date(y, random.randint(1, 12), random.randint(1, 27))
    if kind == "ct":
        c = ev + datetime.timedelta(days=45); CTX.update(k='han', kind='cham_dut', event_date=ev); return build(F, level, f"Doanh nghiệp có quyết định giải thể ngày {dstr(ev)}. Hồ sơ khai quyết toán thuế phải nộp chậm nhất vào ngày nào? (Tính ngày thứ 45 kể từ ngày có quyết định.)", c, [ev + datetime.timedelta(days=30), ev + datetime.timedelta(days=60), ev + datetime.timedelta(days=44), ev + datetime.timedelta(days=90)], f"Điều 10 khoản 5 điểm b: chậm nhất là ngày thứ 45 kể từ ngày có quyết định: {dstr(ev)} + 45 ngày = {dstr(c)}.", D, A, dstr)
    c = ev + datetime.timedelta(days=10); CTX.update(k='han', kind='tung_lan', event_date=ev)
    return build(F, level, f"Nghĩa vụ thuế khai theo từng lần phát sinh phát sinh ngày {dstr(ev)}. Hồ sơ khai thuế phải nộp chậm nhất vào ngày nào? (Tính ngày thứ 10 kể từ ngày tiếp theo ngày phát sinh.)", c, [ev + datetime.timedelta(days=9), ev + datetime.timedelta(days=11), ev + datetime.timedelta(days=20), ev + datetime.timedelta(days=30)], f"Điều 10 khoản 1: ngày thứ 10 kể từ ngày tiếp theo ngày phát sinh: {dstr(ev)} + 10 ngày = {dstr(c)}.", D, A, dstr)

# ---------- GTGT ----------
def g_gtgt(level):
    F = "Thuế GTGT"; D = "114/VBHN-VPQH"
    if level == "Dễ":
        r = random.choice([5, 10]); b = random.choice([80, 120, 250, 400, 650, 900]) * 1e6
        return build(F, level, f"Doanh nghiệp bán hàng hóa chịu thuế GTGT {r}%, giá tính thuế {b/1e6:g} triệu đồng. Thuế GTGT đầu ra là bao nhiêu?", b * r / 100, [b * (15 - r) / 100 if r == 5 else b * .05, b * .08, b * (1 + r / 100), b * r / 1000], f"Thuế đầu ra = giá tính thuế × thuế suất = {b/1e6:g} triệu × {r}% = {money(b*r/100)} (Điều 9, Điều 11).", D, "11", money)
    if level == "Trung bình":
        b = random.choice([300, 500, 800, 1200, 2000]) * 1e6; vin = round(b * random.choice([.3, .45, .6]) * .1 / 1e6) * 1e6
        out = b * .1; CTX.update(k='gtgt', sales=[dict(base=b, rate=10)], input_direct=vin)
        return build(F, level, f"Trong kỳ, doanh nghiệp (nộp thuế theo phương pháp khấu trừ) bán hàng chịu thuế 10%, giá tính thuế {b/1e6:g} triệu đồng; thuế GTGT đầu vào được khấu trừ {vin/1e6:g} triệu đồng; không có số còn được khấu trừ kỳ trước. Thuế GTGT phải nộp là bao nhiêu?", out - vin, [out + vin, vin - out, out, out - vin * 2], f"Thuế đầu ra = {b/1e6:g} × 10% = {money(out)}. Phải nộp = đầu ra − đầu vào được khấu trừ = {money(out)} − {money(vin)} = {money(out-vin)} (Điều 11 khoản 1).", D, "11", money)
    while True:
        taxable = random.choice([600, 900, 1200, 1500]) * 1e6; exempt = random.choice([300, 400, 600, 900]) * 1e6; shared = random.choice([40, 60, 90]) * 1e6; direct = random.choice([20, 30, 50]) * 1e6
        if taxable * .1 - direct - shared * taxable / (taxable + exempt) > 5e6: break      # chỉ lấy tình huống có thuế phải nộp dương
    out = taxable * .1; ratio = taxable / (taxable + exempt); ded = direct + shared * ratio; pay = out - ded; CTX.update(k='gtgt', sales=[dict(base=taxable, rate=10)], input_direct=direct, input_shared=shared, rev_taxable=taxable, rev_total=taxable + exempt)
    return build(F, level, f"Doanh nghiệp bán hàng chịu thuế 10% (giá tính thuế {taxable/1e6:g} triệu đồng) và hàng không chịu thuế ({exempt/1e6:g} triệu đồng). Thuế GTGT đầu vào dùng riêng cho hàng chịu thuế là {direct/1e6:g} triệu đồng; thuế đầu vào dùng chung, không hạch toán riêng được, là {shared/1e6:g} triệu đồng. Thuế GTGT phải nộp là bao nhiêu? (Giả định không có số khấu trừ kỳ trước.)", pay,
                 [out - direct - shared, out - direct, out - direct - shared * (1 - ratio), out - direct - shared * exempt / (taxable + exempt) * 1.0 + 0 if False else out - direct - shared * (exempt / (taxable + exempt))], f"Thuế đầu ra = {taxable/1e6:g} × 10% = {money(out)}. Tỷ lệ phân bổ đầu vào dùng chung = doanh thu chịu thuế / tổng doanh thu = {taxable/1e6:g}/{(taxable+exempt)/1e6:g} = {ratio*100:.4f}%. Đầu vào được khấu trừ = {money(direct)} + {money(shared)} × {ratio*100:.4f}% = {money(ded)}. Phải nộp = {money(out)} − {money(ded)} = {money(pay)} (Điều 11, Điều 14 khoản 1 điểm b).", D, "14", money)

def g_gtgt_tt(level):
    cats = [(1, "phân phối, cung cấp hàng hóa"), (5, "dịch vụ, xây dựng không bao thầu nguyên vật liệu"), (3, "sản xuất, vận tải, dịch vụ gắn với hàng hóa, xây dựng có bao thầu nguyên vật liệu"), (2, "hoạt động kinh doanh khác")]
    r, name = random.choice(cats); b = random.choice([200, 350, 600, 800, 950]) * 1e6
    return build("Thuế GTGT", "Dễ" if random.random() < .5 else "Trung bình", f"Hộ kinh doanh nộp thuế GTGT theo tỷ lệ % trên doanh thu, có doanh thu {b/1e6:g} triệu đồng từ hoạt động {name}. Thuế GTGT phải nộp là bao nhiêu?", b * r / 100,
                 [b * x / 100 for x in (1, 5, 3, 2) if x != r] + [b * .1], f"Theo Điều 12 khoản 2 điểm b Luật Thuế GTGT, nhóm này áp tỷ lệ {r}%: {b/1e6:g} triệu × {r}% = {money(b*r/100)}.", "114/VBHN-VPQH", "12", money)

def g_hoan(level):
    unref = random.choice([350, 500, 800, 1200]) * 1e6; exp = random.choice([2000, 3000, 6000, 10000]) * 1e6; cap = exp * .1; c = min(unref, cap)
    return build("Thuế GTGT", "Khó", f"Doanh nghiệp xuất khẩu có thuế GTGT đầu vào chưa khấu trừ hết {unref/1e6:g} triệu đồng, doanh thu hàng hóa xuất khẩu của kỳ {exp/1e6:g} triệu đồng. Số thuế tối đa được hoàn là bao nhiêu?", c, [unref, cap + unref, exp * .05, unref - c if unref > c else unref + cap],
                 f"Điều kiện từ 300 triệu đồng trở lên đã đạt. Mức hoàn tối đa = 10% × doanh thu xuất khẩu = {money(cap)}; số được hoàn = nhỏ hơn giữa {money(unref)} và {money(cap)} = {money(c)}; phần còn lại khấu trừ kỳ sau (Điều 15 khoản 1).", "114/VBHN-VPQH", "15", money)

# ---------- TNDN ----------
def g_tndn(level):
    F = "Thuế TNDN"; D = "113/VBHN-VPQH"
    prev = random.choice([1.2, 2.5, 3, 3.5, 12, 49, 50, 51, 120]) * 1e9; rate = .15 if prev <= 3e9 else .17 if prev <= 50e9 else .20
    if level == "Dễ":
        return build(F, level, f"Doanh nghiệp có tổng doanh thu năm trước liền kề là {prev/1e9:g} tỷ đồng. Thuế suất thuế TNDN (mức theo Điều 10, không có ưu đãi đặc biệt) áp dụng là bao nhiêu?", rate, [x for x in (.15, .17, .20, .10, .25) if x != rate], f"Điều 10: ≤ 3 tỷ đồng: 15%; trên 3 đến 50 tỷ đồng: 17%; trên 50 tỷ đồng: 20%. {prev/1e9:g} tỷ đồng → {int(rate*100)}%.", D, "10", lambda x: f"{x*100:g}%".replace(".", ","))
    ti = random.choice([150, 480, 750, 1200, 2600]) * 1e6; CTX.update(k='tndn', taxable_income=ti, prev_revenue=prev)
    if level == "Trung bình":
        return build(F, level, f"Doanh nghiệp có tổng doanh thu năm trước liền kề {prev/1e9:g} tỷ đồng, thu nhập tính thuế năm nay {ti/1e6:g} triệu đồng. Thuế TNDN phải nộp là bao nhiêu?", ti * rate, [ti * x for x in (.15, .17, .20, .25) if x != rate] + [ti * .1], f"Thuế suất {int(rate*100)}% (doanh thu năm trước {prev/1e9:g} tỷ đồng). Thuế = {ti/1e6:g} triệu × {int(rate*100)}% = {money(ti*rate)} (Điều 10, Điều 11 khoản 1).", D, "11", money)
    tax = ti * rate
    return build(F, level, f"Doanh nghiệp tự kê khai thuế TNDN, số thuế phải nộp theo quyết toán năm là {tax/1e6:g} triệu đồng. Tổng số thuế tạm nộp của 04 quý tối thiểu phải là bao nhiêu để không bị tính tiền chậm nộp trên số nộp thiếu?", tax * .8, [tax * .7, tax * .9, tax, tax * .5], f"Điều 24 khoản 3 điểm a Nghị định 252/2026: tổng 04 quý không thấp hơn 80% số thuế quyết toán năm = 80% × {money(tax)} = {money(tax*.8)}.", "252/2026/NĐ-CP", "24", money)

# ---------- Phạt ----------
KH_PHAT = [("Từ 2.000.000 đến 5.000.000 đồng", 1, 30), ("Từ 5.000.000 đến 8.000.000 đồng", 31, 60), ("Từ 8.000.000 đến 15.000.000 đồng", 61, 90)]
def g_phat(level):
    F = "Xử phạt vi phạm về thuế"; D = "125/2020/NĐ-CP"
    if level == "Dễ":
        days = random.choice([6, 12, 20, 29, 31, 40, 59, 61, 75, 88]); c = [k for k, a, b in KH_PHAT if a <= days <= b][0]
        return build(F, level, f"Doanh nghiệp nộp hồ sơ khai thuế quá hạn {days} ngày (không có tình tiết giảm nhẹ đặc biệt, không thuộc trường hợp nộp quá 90 ngày). Khung phạt tiền theo Điều 13 Nghị định 125/2020/NĐ-CP là bao nhiêu?", c, [k for k, a, b in KH_PHAT if k != c] + ["Từ 15.000.000 đến 25.000.000 đồng"], f"Điều 13: 01-30 ngày: 2-5 triệu; 31-60 ngày: 5-8 triệu; 61-90 ngày: 8-15 triệu. {days} ngày nằm trong khung \"{c}\".", D, "13", lambda x: x)
    if level == "Trung bình":
        t = random.choice([30, 45, 60, 80, 120, 250]) * 1e6
        return build(F, level, f"Doanh nghiệp khai sai làm thiếu thuế {t/1e6:g} triệu đồng, các nghiệp vụ đã phản ánh đầy đủ trên sổ kế toán, hóa đơn, chứng từ hợp pháp (điểm a khoản 1 Điều 16). Mức phạt tiền là bao nhiêu?", t * .2, [t * .1, t, t * 1.5, t * .3], f"Điều 16 khoản 1 điểm a: phạt 20% số tiền thuế khai thiếu = 20% × {money(t)} = {money(t*.2)}.", D, "16", money)
    t = random.choice([40, 90, 150, 300]) * 1e6; mult = random.choice([1.0, 1.5, 2.0, 2.5, 3.0])
    return build(F, level, f"Hành vi trốn thuế làm thiếu {t/1e6:g} triệu đồng thuế; người có thẩm quyền xác định mức phạt theo khoản áp dụng là {mult:g} lần số thuế trốn. Số tiền phạt là bao nhiêu?".replace(".", ",", 0), t * mult, [t * x for x in (1.0, 1.5, 2.0, 2.5, 3.0) if x != mult] + [t * mult + t], f"Điều 17 quy định các mức 1 lần, 1,5 lần, 2 lần, 2,5 lần và 3 lần số thuế trốn tùy tình tiết. Mức {mult:g} lần: {money(t)} × {mult:g} = {money(t*mult)}.", D, "17", money)

# ---------- Khấu hao ----------
def decl_sched(cost, yrs):
    hs = 1.5 if yrs <= 4 else 2.0 if yrs <= 6 else 2.5; rem = cost; out = []; sw = False
    for i in range(1, yrs + 1):
        left = yrs - i + 1; fast = rem / yrs * hs; avg = rem / left
        if fast <= avg or sw: d = avg; sw = True
        else: d = fast
        out.append(d); rem -= d
    return hs, out
def g_khauhao(level):
    F = "Kế toán doanh nghiệp"; D = "12/VBHN-BTC"
    cost = random.choice([60, 90, 120, 150, 240, 360, 480]) * 1e6; yrs = random.choice([4, 5, 6, 8, 10])
    if level == "Dễ":
        return build(F, level, f"Tài sản cố định nguyên giá {cost/1e6:g} triệu đồng, thời gian trích khấu hao {yrs} năm, khấu hao đường thẳng. Mức khấu hao hằng năm là bao nhiêu?", cost / yrs, [cost / yrs / 12, cost * yrs, cost / (yrs + 1), cost / (yrs - 1)], f"Khấu hao năm = nguyên giá / thời gian trích khấu hao = {money(cost)} / {yrs} = {money(cost/yrs)} (Phụ lục 2 mục I).", D, "13", money)
    if level == "Trung bình":
        n = random.randint(2, yrs - 1)
        return build(F, level, f"Tài sản cố định nguyên giá {cost/1e6:g} triệu đồng, trích khấu hao đường thẳng trong {yrs} năm. Sau {n} năm sử dụng, giá trị còn lại là bao nhiêu?", cost - cost / yrs * n, [cost - cost / yrs * (n + 1), cost / yrs * n, cost - cost / yrs * (n - 1), cost / n], f"Khấu hao năm = {money(cost/yrs)}; sau {n} năm đã khấu hao {money(cost/yrs*n)}; giá trị còn lại = {money(cost)} − {money(cost/yrs*n)} = {money(cost-cost/yrs*n)}.", D, "13", money)
    yrs = random.choice([5, 6, 7, 8]); hs, sch = decl_sched(cost, yrs); k = random.randint(1, 3)
    CTX.update(k='kh', cost=cost, years=yrs, kk=k)
    lin = cost / yrs; wrong_hs = 2.0 if hs != 2.0 else 1.5
    return build(F, level, f"Máy móc, thiết bị đầu tư mới, nguyên giá {cost/1e6:g} triệu đồng, thời gian trích khấu hao {yrs} năm, khấu hao theo phương pháp số dư giảm dần có điều chỉnh. Mức khấu hao năm thứ {k} là bao nhiêu?", sch[k - 1],
                 [lin, cost / yrs * wrong_hs * (1 - 1 / yrs * wrong_hs) ** (k - 1) if k > 0 else lin, sch[k - 2] if k > 1 else cost / yrs * hs * 0.5, (cost / yrs * hs) * (k)], f"Tỷ lệ đường thẳng = 1/{yrs}; hệ số điều chỉnh với thời gian {yrs} năm là {hs:g}; tỷ lệ khấu hao nhanh = {100/yrs*hs:.2f}%. Khấu hao năm thứ {k} = giá trị còn lại đầu năm × tỷ lệ nhanh = {money(sch[k-1])} (đến năm cuối chuyển sang chia đều phần còn lại).", D, "13", money)

# ---------- Dự phòng ----------
def pr(m): return .3 if 6 <= m < 12 else .5 if 12 <= m < 24 else .7 if 24 <= m < 36 else 1.0 if m >= 36 else 0.0
def g_dpno(level):
    F = "Kế toán doanh nghiệp"; D = "16/VBHN-BTC"
    if level == "Dễ":
        m = random.choice([7, 10, 13, 18, 25, 30, 38, 48]); c = pr(m)
        return build(F, level, f"Khoản nợ phải thu đủ điều kiện, quá hạn thanh toán {m} tháng (thông thường, không thuộc nhóm viễn thông, bán lẻ trả chậm). Tỷ lệ trích lập dự phòng là bao nhiêu?", c, [x for x in (.3, .5, .7, 1.0) if x != c], "Điều 6 khoản 2 điểm a: quá hạn 6 tháng đến dưới 1 năm: 30%; 1 đến dưới 2 năm: 50%; 2 đến dưới 3 năm: 70%; từ 3 năm: 100%.", D, "6", lambda x: f"{int(round(x*100))}%")
    if level == "Trung bình":
        a = random.choice([50, 80, 120, 200, 450]) * 1e6; m = random.choice([8, 14, 26, 40]); c = a * pr(m)
        return build(F, level, f"Doanh nghiệp có khoản nợ phải thu {a/1e6:g} triệu đồng, quá hạn {m} tháng, đủ điều kiện trích lập. Số dự phòng phải trích lập là bao nhiêu?", c, [a * x for x in (.3, .5, .7, 1.0) if x != pr(m)] + [a], f"Tỷ lệ {int(pr(m)*100)}% × {money(a)} = {money(c)} (Điều 6 khoản 2 điểm a).", D, "6", money)
    items = [(random.choice([40, 90, 150, 300]) * 1e6, random.choice([7, 15, 27, 40])) for _ in range(3)]; prev = random.choice([20, 40, 60, 100]) * 1e6
    CTX.update(k='dp', debts=[dict(amount=a, months_overdue=m) for a, m in items], prev_balance=prev)
    tot = sum(a * pr(m) for a, m in items); diff = tot - prev; txt = lambda x: ("Trích lập bổ sung " if x >= 0 else "Hoàn nhập ") + money(abs(x))
    desc = "; ".join(f"{a/1e6:g} triệu quá hạn {m} tháng" for a, m in items)
    return build(F, level, f"Cuối năm, doanh nghiệp có 3 khoản nợ phải thu đủ điều kiện: {desc}. Số dư dự phòng đã trích năm trước là {prev/1e6:g} triệu đồng. Xử lý dự phòng cuối năm là gì?", diff, [tot, -diff, tot + prev, diff + prev if diff + prev != diff else tot], f"Dự phòng phải trích = " + " + ".join(f"{money(a)} × {int(pr(m)*100)}%" for a, m in items) + f" = {money(tot)}. So với số dư {money(prev)}: chênh lệch {money(diff)} → " + txt(diff).lower() + " (Điều 6 khoản 3).", D, "6", txt)
def g_dphtk(level):
    q_ = random.choice([50, 120, 300, 800]); cost = random.choice([200, 450, 900, 1500]) * 1e3; nrv = cost * random.choice([.6, .75, .85]); c = q_ * (cost - nrv)
    return build("Kế toán doanh nghiệp", "Trung bình", f"Cuối năm, hàng tồn kho còn {q_} đơn vị, giá gốc {money(cost)}/đơn vị, giá trị thuần có thể thực hiện được {money(nrv)}/đơn vị. Số dự phòng giảm giá hàng tồn kho phải trích lập là bao nhiêu?", c, [q_ * cost, q_ * nrv, q_ * (cost - nrv) * .5, c * 1.2], f"Mức trích = số lượng × (giá gốc − giá trị thuần có thể thực hiện) = {q_} × ({money(cost)} − {money(nrv)}) = {money(c)} (Điều 4 khoản 2).", "16/VBHN-BTC", "4", money)

# ---------- Hóa đơn điện tử ----------
def add_wd(d0, n):
    d = d0
    while n > 0:
        d += datetime.timedelta(days=1)
        if d.weekday() < 5: n -= 1
    return d
def g_hoadon(level):
    F = "Hóa đơn, chứng từ"; D = "254/2026/NĐ-CP"
    if level == "Dễ":
        y = 2026; m = random.randint(1, 12); yy, mm = add_months(y, m, 1); c = datetime.date(yy, mm, 7); CTX.update(k='hd', kind='doi_soat_thang', year=y, month=m)
        return build(F, level, f"Doanh nghiệp cung cấp dịch vụ viễn thông, logistic... cho khách hàng là doanh nghiệp, cần đối soát số liệu theo tháng. Dịch vụ phát sinh trong tháng {m}/{y}. Hóa đơn phải lập chậm nhất vào ngày nào?", c, [eom(y, m), datetime.date(yy, mm, 15), datetime.date(yy, mm, 5), datetime.date(yy, mm, 20)], f"Điểm a khoản 4 Điều 9 Nghị định 254/2026: thời điểm lập hóa đơn là khi hoàn thành đối soát nhưng chậm nhất không quá ngày 07 của tháng sau tháng phát sinh: {dstr(c)}.", D, "9", dstr)
    ev = datetime.date(2026, random.randint(7, 12), random.randint(1, 26)) + datetime.timedelta(days=random.randint(0, 3))
    if level == "Trung bình":
        c = ev + datetime.timedelta(days=7); CTX.update(k='hd', kind='doi_soat_ky', period_end=ev)
        return build(F, level, f"Kỳ quy ước đối soát dịch vụ kết thúc ngày {dstr(ev)}. Hóa đơn phải lập chậm nhất vào ngày nào theo điểm a khoản 4 Điều 9 (không quá 07 ngày kể từ ngày kết thúc kỳ quy ước)?", c, [ev + datetime.timedelta(days=6), ev + datetime.timedelta(days=8), ev + datetime.timedelta(days=15), ev + datetime.timedelta(days=30)], f"{dstr(ev)} + 07 ngày = {dstr(c)}.", D, "9", dstr)
    kind = random.choice(["xuat_khau", "he_thong_thue", "bat_kha_khang"]); n = {"xuat_khau": 1, "he_thong_thue": 2, "bat_kha_khang": 3}[kind]; c = add_wd(ev, n); CTX.update(k='hd', kind=kind, event_date=ev)
    what = {"xuat_khau": f"Lô hàng xuất khẩu được thông quan ngày {dstr(ev)}. Hóa đơn xuất khẩu phải lập chậm nhất vào ngày làm việc tiếp theo kể từ ngày thông quan, là ngày nào?",
            "he_thong_thue": f"Cục Thuế thông báo Hệ thống thông tin quản lý thuế hoạt động trở lại bình thường ngày {dstr(ev)}. Doanh nghiệp phải chuyển dữ liệu hóa đơn không có mã chậm nhất vào ngày nào (trong vòng 02 ngày làm việc)?",
            "bat_kha_khang": f"Sự cố bất khả kháng được khắc phục ngày {dstr(ev)}. Người bán phải lập và gửi hóa đơn điện tử chậm nhất vào ngày nào (trong vòng 03 ngày làm việc)?"}[kind]
    return build(F, level, what + " (Ngày làm việc tính từ thứ Hai đến thứ Sáu, bỏ qua ngày nghỉ lễ.)", c, [ev + datetime.timedelta(days=n), add_wd(ev, n + 1), add_wd(ev, max(1, n - 1)), ev + datetime.timedelta(days=n + 2)],
                 f"Cộng {n} ngày làm việc (bỏ qua thứ Bảy, Chủ nhật) kể từ {dstr(ev)} được {dstr(c)} (Điều {'9 khoản 1' if kind=='xuat_khau' else '14 khoản 4' if kind=='he_thong_thue' else '14 khoản 5 điểm a'} Nghị định 254/2026).", D, "14" if kind != "xuat_khau" else "9", dstr)

REG = [("Thuế TNCN", g_tncn, LEVELS), ("Thuế TNCN", g_tncn_nct, ["Dễ"]), ("Quản lý thuế", g_chamnop, LEVELS), ("Quản lý thuế", g_han, LEVELS), ("Thuế GTGT", g_gtgt, LEVELS), ("Thuế GTGT", g_gtgt_tt, ["Dễ", "Trung bình"]),
       ("Thuế GTGT", g_hoan, ["Khó"]), ("Thuế TNDN", g_tndn, LEVELS), ("Xử phạt vi phạm về thuế", g_phat, LEVELS), ("Kế toán doanh nghiệp", g_khauhao, LEVELS), ("Kế toán doanh nghiệp", g_dpno, LEVELS), ("Kế toán doanh nghiệp", g_dphtk, ["Trung bình"]), ("Hóa đơn, chứng từ", g_hoadon, LEVELS)]
def generate(n, field=None, level=None, doc=None):
    cands = [(f, fn, lv) for f, fn, lv in REG if (not field or f == field) and (not level or level in lv)]
    if doc: pass
    pairs = sorted({(f, L) for f, fn, lv in cands for L in lv if not level or L == level})
    out, seen, tries = [], set(), 0
    while pairs and len(out) < n and tries < n * 12:
        tries += 1; f0, L = random.choice(pairs)
        opts_ = [(f, fn, lv) for f, fn, lv in cands if f == f0 and L in lv]
        f, fn, lv = random.choice(opts_)
        x = fn(L)
        if x["question"] in seen or len(set(x["options"])) != 4: continue
        if doc and x["doc"] != doc: continue
        seen.add(x["question"]); x["id"] = "calc-" + str(abs(hash(x["question"])) % 10**9); x["origin"] = "Tính toán tự sinh theo công thức đã kiểm tra"; out.append(x)
    return out
