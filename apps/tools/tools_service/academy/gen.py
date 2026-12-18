# -*- coding: utf-8 -*-
"""Sinh bài tập TỰ ĐỘNG – chỉ từ nguồn có thể kiểm chứng bằng máy:
- Điền khuyết: lấy NGUYÊN VĂN một câu trong điều khoản của văn bản ĐÃ XÁC MINH, bỏ đúng một con số/thời hạn. Đáp án chính là phần bị bỏ → không thể sai so với văn bản.
- Tính thuế: đầu vào ngẫu nhiên, ĐÁP ÁN DO CALCULATION ENGINE (Decimal, có phiên bản, có căn cứ) tính – AI không tính nhẩm.
Không sinh trắc nghiệm lý thuyết tự động (không có cách máy tự bảo đảm phương án nhiễu là sai); loại đó do người soạn và người thứ hai duyệt."""
import datetime
import hashlib
import json
import random
import re
import sqlite3
from decimal import Decimal

from ..calc_engine import formulas, runner  # noqa: F401  (nạp formulas để đăng ký công thức)
from ..calc_engine.money import InputError
from . import bank

NUM = re.compile(r"(\d+(?:[.,]\d+)?\s?(?:%|ngày|tháng|năm|triệu đồng|đồng|lần|giờ|phút)|\b\d{2,3}\b(?:\s?ngày)?)")


def _sentences(text):
    return [s.strip() for s in re.split(r"(?<=[.;:])\s+|\n", text) if 50 < len(s.strip()) < 300]


def gen_cloze(con, n=10, field=None, rng=None):
    """Trả (số câu tạo mới, ghi chú). Chỉ dùng văn bản verification_state='VERIFIED'."""
    rng = rng or random.Random()
    con.row_factory = sqlite3.Row
    verified = con.execute("SELECT count(*) FROM documents WHERE verification_state='VERIFIED'").fetchone()[0]
    if not verified:
        return 0, "Chưa có văn bản nào được xác minh – hệ thống KHÔNG sinh bài điền khuyết từ văn bản chưa xác minh."
    sql = """SELECT c.id cid, c.so_hieu, c.art_no, c.text, d.fields FROM chunks c JOIN documents d ON d.id=c.doc_id
             WHERE d.verification_state='VERIFIED' AND c.art_no IS NOT NULL AND c.art_no NOT LIKE 'PL%' AND length(c.text)>80"""
    args = []
    if field:
        sql += " AND d.fields LIKE ?"
        args.append(f'%"{field}"%')
    rows = con.execute(sql + " ORDER BY random() LIMIT ?", (*args, n * 6)).fetchall()
    made = 0
    for r in rows:
        if made >= n:
            break
        sents = _sentences(r["text"])
        rng.shuffle(sents)
        for s in sents:
            ms = list(NUM.finditer(s))
            if len(ms) != 1 or re.match(r"^\d{1,2}\.\s*$", s):
                continue
            ans = ms[0].group(0).strip()
            key = "cloze:" + hashlib.sha1(f"{r['cid']}|{s}|{ans}".encode()).hexdigest()
            if con.execute("SELECT 1 FROM ac_questions WHERE gen_key=?", (key,)).fetchone():
                continue
            fields = json.loads(r["fields"] or "[]")
            q = {"kind": "cloze", "topic": fields[0] if fields else None, "level": "Trung bình",
                 "stem": "Điền vào chỗ trống theo đúng quy định: " + s.replace(ms[0].group(0), "_____", 1),
                 "answer": {"answers": [ans]},
                 "explanation": f"Nguyên văn {r['so_hieu']}, Điều {r['art_no']}: «{s}»",
                 "basis": [{"so_hieu": r["so_hieu"], "art_no": r["art_no"], "evidence": s}]}
            errs = bank.validate(con, q)
            if errs:
                continue
            qid = bank._insert(con, q, "auto-cloze", "approved", "auto-cloze", gen_key=key)
            con.execute("UPDATE ac_questions SET reviewer='auto-cloze', reviewed_at=?, review_note=?, basis_sha=? WHERE id=?",
                        (bank.now_iso(), "Tự sinh từ nguyên văn văn bản đã xác minh; đáp án là phần nguyên văn bị bỏ.", bank.basis_sha(con, q["basis"]), qid))
            bank._event(con, qid, "auto-generated", "auto-cloze")
            made += 1
            break
    con.commit()
    return made, None


# ---------------- bài tập tính thuế (đáp án do Calculation Engine) ----------------
def _vnd(x):
    return f"{int(x):,}".replace(",", ".") + " đồng"


def _sample(fid, rng):
    """Trả (inputs, mô tả đề, mức độ)."""
    if fid == "tncn_luong":
        year = rng.choice(["2024", "2025", "2026"])
        mode = rng.choice(["month", "month", "year"])
        income = rng.randrange(10, 121) * 500_000 * (12 if mode == "year" else 1)
        ins = rng.choice([0, round(income * 0.105 / 1000) * 1000])
        dep = rng.randrange(0, 5)
        per = "cả năm" if mode == "year" else "tháng"
        stem = (f"Cá nhân cư trú có thu nhập chịu thuế từ tiền lương, tiền công {_vnd(income)} ({per}) thuộc kỳ tính thuế năm {year}; "
                f"các khoản bảo hiểm bắt buộc được trừ: {_vnd(ins)}; số người phụ thuộc đã đăng ký: {dep}. "
                f"Tính số thuế thu nhập cá nhân phải nộp ({'cả năm' if mode == 'year' else 'trong tháng'}) theo công thức hiện hành của kỳ {year} (chỉ tính các khoản giảm trừ nêu trên).")
        return {"income": str(income), "mode": mode, "insurance": str(ins), "dependents": str(dep), "tax_year": year}, stem, ("Dễ" if dep == 0 and ins == 0 else "Trung bình" if dep < 3 else "Khó")
    if fid == "tien_cham_nop":
        amount = rng.randrange(1, 2001) * 1_000_000
        due = datetime.date(2026, 7, 1) + datetime.timedelta(days=rng.randrange(0, 150))
        pay = due + datetime.timedelta(days=rng.randrange(1, 200))
        stem = (f"Doanh nghiệp phải nộp {_vnd(amount)} tiền thuế, hạn nộp ngày {due.strftime('%d/%m/%Y')}; thực nộp vào ngân sách ngày {pay.strftime('%d/%m/%Y')}. "
                "Biết số ngày chậm nộp tính từ ngày liền sau hạn nộp đến ngày liền trước ngày thực nộp. Tính tiền chậm nộp phải nộp.")
        return {"amount": str(amount), "due_date": due.isoformat(), "pay_date": pay.isoformat()}, stem, "Trung bình"
    if fid == "gtgt_khau_tru":
        base = rng.randrange(1, 201) * 10_000_000
        rate = rng.choice(["5", "10"])
        out_tax = base * int(rate) // 100
        inp = rng.randrange(0, int(out_tax // 1_000_000) + 1) * 1_000_000
        stem = (f"Trong quý III/2026, doanh nghiệp nộp thuế GTGT theo phương pháp khấu trừ có doanh thu bán ra chịu thuế suất {rate}% là {_vnd(base)} (chưa gồm thuế); "
                f"thuế GTGT đầu vào được khấu trừ trong kỳ là {_vnd(inp)}; không có số thuế còn được khấu trừ kỳ trước chuyển sang. Tính số thuế GTGT phải nộp của kỳ.")
        return {"sales": [{"base": str(base), "rate": rate}], "input_direct": str(inp), "period_kind": "quarter", "period": "2026-Q3"}, stem, "Trung bình"
    raise bank.AcademyError("Công thức chưa hỗ trợ sinh bài tập")


ANSWER_KEY = {"tncn_luong": "tax", "tien_cham_nop": "fee", "gtgt_khau_tru": "net"}
TOPIC = {"tncn_luong": "Thuế TNCN", "tien_cham_nop": "Quản lý thuế", "gtgt_khau_tru": "Thuế GTGT"}
FORMULAS = tuple(ANSWER_KEY)


def gen_calc(con, formula_id=None, n=5, rng=None, today=None):
    """Tạo n bài tính thuế mới (đáp án = kết quả của Calculation Engine). Trả danh sách id."""
    rng = rng or random.Random()
    ids, tries = [], 0
    while len(ids) < n and tries < n * 8:
        tries += 1
        fid = formula_id or rng.choice(FORMULAS)
        inputs, stem, level = _sample(fid, rng)
        try:
            res = runner.run(con, fid, inputs, persist=False, today=today)
        except (runner.CalcRefused, InputError, ValueError):
            continue
        val = Decimal(str(res["values"][ANSWER_KEY[fid]]))
        if val <= 0 or val != val.to_integral_value():       # bỏ đề có đáp án 0 (không có giá trị học tập)
            continue
        key = "calc:" + hashlib.sha1(json.dumps([fid, res["version"], inputs], sort_keys=True).encode()).hexdigest()
        ex = con.execute("SELECT id FROM ac_questions WHERE gen_key=?", (key,)).fetchone()
        if ex:
            ids.append(ex[0])
            continue
        basis = [{"so_hieu": b.rsplit(", Điều ", 1)[0], "art_no": b.rsplit(", Điều ", 1)[1]} for b in res["basis"]]
        q = {"kind": "calc", "topic": TOPIC[fid], "level": level, "stem": stem, "answer": {"value": str(int(val)), "tolerance": "1", "unit": "đồng"},
             "explanation": "Lời giải từng bước (do Calculation Engine tính):\n" + "\n".join("• " + s for s in res["steps"]) + "\nCông thức: " + res["formula"],
             "basis": basis, "formula_id": fid, "formula_version": res["version"], "meta": {"inputs": inputs, "version_title": res["version_title"]}}
        if bank.validate(con, q):
            continue
        qid = bank._insert(con, q, "auto-calc", "approved", "auto-calc", gen_key=key)
        con.execute("UPDATE ac_questions SET reviewer='calc-engine', reviewed_at=?, review_note=?, basis_sha=? WHERE id=?",
                    (bank.now_iso(), "Tự sinh; đáp án do Calculation Engine tính (Decimal, có phiên bản).", bank.basis_sha(con, basis), qid))
        bank._event(con, qid, "auto-generated", "auto-calc")
        ids.append(qid)
    con.commit()
    return ids
