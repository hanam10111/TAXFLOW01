# -*- coding: utf-8 -*-
"""TaxAI Academy – ngân hàng câu hỏi có NGUỒN GỐC.
Nguyên tắc: không có câu hỏi nào không có căn cứ; đáp án phải kiểm tra được; câu do người soạn phải qua người thứ hai duyệt;
độ tin cậy (đã xác minh / tham khảo / bị chặn) được tính lại MỖI LẦN phục vụ theo trạng thái văn bản + công thức hiện tại."""
import datetime
import hashlib
import json
import os
import re
import sqlite3
from decimal import Decimal, InvalidOperation

from ..calc_engine import registry as calc_registry  # noqa: F401
from ..legal_core import effect
from ..legal_core.constants import now_iso

KINDS = ("mcq", "multi", "cloze", "calc", "journal", "essay")
KIND_NAMES = {"mcq": "Trắc nghiệm", "multi": "Trắc nghiệm nhiều đáp án", "cloze": "Điền khuyết", "calc": "Bài tập tính thuế", "journal": "Bài tập định khoản", "essay": "Tự luận"}
STATUSES = ("draft", "review", "approved", "rejected", "retired")
NOT_IN_FORCE = {"CHUA_CO_HIEU_LUC": "chưa có hiệu lực", "HET_HIEU_LUC": "đã hết hiệu lực", "DA_BI_THAY_THE": "đã bị thay thế", "DA_BI_BAI_BO": "đã bị bãi bỏ"}
LEVELS = ("Dễ", "Trung bình", "Khó")


class AcademyError(ValueError):
    pass


def norm(s):
    return re.sub(r"\s+", " ", (s or "")).strip().lower()


def loads(s, default=None):
    try:
        return json.loads(s) if s else default
    except ValueError:
        return default


def row(con, qid):
    con.row_factory = sqlite3.Row
    r = con.execute("SELECT * FROM ac_questions WHERE id=?", (qid,)).fetchone()
    return decode(r) if r else None


def decode(r):
    d = dict(r)
    for k_in, k_out in (("options_json", "options"), ("answer_json", "answer"), ("rubric_json", "rubric"), ("basis_json", "basis"), ("meta_json", "meta"), ("auto_check_json", "auto_check")):
        d[k_out] = loads(d.pop(k_in, None), [] if k_out in ("options", "rubric", "basis", "auto_check") else {})
    return d


# ---------------- căn cứ ----------------
def article_body(con, so_hieu, art_no):
    r = con.execute("SELECT a.body FROM articles a JOIN documents d ON d.id=a.doc_id WHERE d.so_hieu=? AND a.art_no=?", (so_hieu, str(art_no))).fetchone()
    return r[0] if r else None


def basis_sha(con, basis):
    h = hashlib.sha256()
    for b in sorted(basis, key=lambda b: (b.get("so_hieu", ""), str(b.get("art_no", "")))):
        body = article_body(con, b.get("so_hieu"), b.get("art_no"))
        h.update((b.get("so_hieu", "") + "|" + str(b.get("art_no", "")) + "|" + norm(body or "")).encode())
    return h.hexdigest()


def check_basis(con, basis):
    """Trả danh sách lỗi: căn cứ phải tồn tại trong CSDL; trích dẫn nguyên văn (evidence) phải có trong điều khoản."""
    errs = []
    if not isinstance(basis, list) or not basis:
        return ["Thiếu căn cứ pháp lý (bắt buộc ít nhất một văn bản + điều)."]
    for b in basis:
        so, art = (b or {}).get("so_hieu"), (b or {}).get("art_no")
        if not so or not art:
            errs.append("Mỗi căn cứ cần số hiệu văn bản và số điều.")
            continue
        body = article_body(con, so, art)
        if body is None:
            errs.append(f"Không tìm thấy {so}, Điều {art} trong cơ sở dữ liệu.")
            continue
        ev = b.get("evidence")
        for e in ([ev] if isinstance(ev, str) else (ev or [])):
            if e and norm(e) not in norm(body):
                errs.append(f"Trích dẫn không có nguyên văn trong {so}, Điều {art}: «{e[:70]}»")
    return errs


# ---------------- kiểm tra cấu trúc câu hỏi ----------------
def _num(x):
    try:
        return Decimal(str(x).replace(" ", ""))
    except InvalidOperation:
        return None


def validate(con, q):
    """Trả danh sách lỗi (rỗng = hợp lệ). Dùng cho cả câu tự sinh lẫn câu do người soạn."""
    e = []
    k = q.get("kind")
    if k not in KINDS:
        return ["Dạng câu hỏi không hợp lệ."]
    if not norm(q.get("stem")):
        e.append("Thiếu nội dung câu hỏi.")
    if not norm(q.get("explanation")):
        e.append("Thiếu lời giải thích (bắt buộc, để người học hiểu vì sao).")
    if q.get("level") and q["level"] not in LEVELS:
        e.append("Mức độ phải là Dễ / Trung bình / Khó.")
    e += check_basis(con, q.get("basis"))
    a, opts = q.get("answer") or {}, q.get("options") or []
    if k in ("mcq", "multi"):
        if not (2 <= len(opts) <= 6) or any(not norm(o) for o in opts):
            e.append("Cần 2–6 phương án, không để trống.")
        elif len({norm(o) for o in opts}) != len(opts):
            e.append("Có hai phương án giống nhau.")
        if k == "mcq":
            if not isinstance(a.get("correct"), int) or not 0 <= a["correct"] < len(opts):
                e.append("Đáp án đúng không hợp lệ.")
        else:
            c = a.get("correct")
            if not isinstance(c, list) or not c or len(set(c)) != len(c) or any(not isinstance(i, int) or not 0 <= i < len(opts) for i in c):
                e.append("Cần chọn ít nhất một đáp án đúng hợp lệ.")
            elif len(c) == len(opts):
                e.append("Không được để tất cả phương án đều đúng.")
    elif k == "cloze":
        ans = a.get("answers")
        if not isinstance(ans, list) or not ans or any(not norm(x) for x in ans):
            e.append("Thiếu đáp án điền khuyết.")
        if "_____" not in (q.get("stem") or ""):
            e.append("Câu điền khuyết phải có chỗ trống `_____`.")
    elif k == "calc":
        if _num(a.get("value")) is None:
            e.append("Đáp án tính toán phải là một số.")
        if not q.get("formula_id"):
            e.append("Câu tính thuế phải gắn với một công thức của Calculation Engine.")
    elif k == "journal":
        lines = a.get("lines")
        if not isinstance(lines, list) or len(lines) < 2:
            e.append("Định khoản cần ít nhất 2 dòng (Nợ và Có).")
        else:
            nợ = có = Decimal(0)
            for ln in lines:
                amt = _num(ln.get("amount"))
                if ln.get("side") not in ("Nợ", "Có") or not norm(ln.get("account")) or amt is None or amt <= 0:
                    e.append("Mỗi dòng cần Nợ/Có, tài khoản và số tiền > 0.")
                    break
                if ln["side"] == "Nợ":
                    nợ += amt
                else:
                    có += amt
            else:
                if nợ != có:
                    e.append(f"Định khoản không cân: tổng Nợ {nợ} ≠ tổng Có {có}.")
                if nợ == 0 or có == 0:
                    e.append("Cần có cả bên Nợ và bên Có.")
    elif k == "essay":
        if not norm(a.get("model")):
            e.append("Thiếu bài mẫu / đáp án gợi ý.")
        r = q.get("rubric") or []
        if not r or any(not norm(x) for x in r):
            e.append("Thiếu tiêu chí chấm (rubric) để người học tự đối chiếu.")
    return e


# ---------------- độ tin cậy ----------------
def trust(con, q, as_of=None, cache=None):
    """level: verified (mọi văn bản căn cứ đã xác minh + còn hiệu lực + công thức đã duyệt) | reference (thiếu xác minh/duyệt) | blocked (không được dùng)."""
    as_of = as_of or datetime.date.today().isoformat()
    cache = cache if cache is not None else {}
    reasons, level = [], "verified"

    def worse(to, why):
        nonlocal level
        order = {"verified": 0, "reference": 1, "blocked": 2}
        if order[to] > order[level]:
            level = to
        reasons.append(why)
    basis = q.get("basis") or []
    if not basis:
        return {"level": "blocked", "reasons": ["không có căn cứ"]}
    con.row_factory = sqlite3.Row
    for b in basis:
        key = b.get("so_hieu")
        if key not in cache:
            d = con.execute("SELECT id, verification_state FROM documents WHERE so_hieu=?", (key,)).fetchone()
            ef = None
            if d:
                try:
                    ef = effect.resolve(con, d["id"], as_of)
                except Exception:                              # noqa: BLE001
                    ef = None
            cache[key] = (d, ef)
        d, ef = cache[key]
        if not d or article_body(con, key, b.get("art_no")) is None:
            worse("blocked", f"không còn {key}, Điều {b.get('art_no')} trong cơ sở dữ liệu")
            continue
        if ef is None or ef["state"] == "KHONG_XAC_DINH":
            worse("reference", f"{key}: không xác định được hiệu lực tại {as_of}")
        elif ef["state"] in NOT_IN_FORCE:
            worse("blocked", f"{key} {NOT_IN_FORCE[ef['state']]} tại {as_of}")
        elif not ef["verified"]:
            worse("reference", f"{key}: hiệu lực chưa được xác minh")
        if d["verification_state"] != "VERIFIED":
            worse("reference", f"{key}: văn bản chưa được xác minh với nguồn chính thức")
    if q.get("status") == "approved" and q.get("basis_sha") and q["basis_sha"] != basis_sha(con, basis):
        worse("blocked", "nội dung điều khoản đã thay đổi kể từ khi duyệt câu hỏi – cần duyệt lại")
    if q.get("formula_id"):
        r = con.execute("SELECT approved_by, drift FROM calc_formula_versions WHERE formula_id=? AND version=?", (q["formula_id"], q.get("formula_version"))).fetchone()
        if not r or r["drift"]:
            worse("blocked", "công thức không còn nguyên vẹn")
        elif not r["approved_by"]:
            worse("reference", "công thức tính chưa được người có thẩm quyền duyệt")
    return {"level": level, "reasons": list(dict.fromkeys(reasons))}


# ---------------- tạo / duyệt ----------------
def _insert(con, q, source, status, author, gen_key=None, auto_check=None):
    t = now_iso()
    cur = con.execute("""INSERT INTO ac_questions(kind,topic,level,stem,options_json,answer_json,explanation,rubric_json,basis_json,source,gen_key,status,author,
                         formula_id,formula_version,meta_json,auto_check_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                      (q["kind"], q.get("topic"), q.get("level") or "Trung bình", q["stem"].strip(), json.dumps(q.get("options") or [], ensure_ascii=False),
                       json.dumps(q.get("answer") or {}, ensure_ascii=False), (q.get("explanation") or "").strip(), json.dumps(q.get("rubric") or [], ensure_ascii=False),
                       json.dumps(q.get("basis") or [], ensure_ascii=False), source, gen_key, status, author, q.get("formula_id"), q.get("formula_version"),
                       json.dumps(q.get("meta") or {}, ensure_ascii=False), json.dumps(auto_check or [], ensure_ascii=False), t, t))
    return cur.lastrowid


def _event(con, qid, event, by, note=None):
    con.execute("INSERT INTO ac_reviews(question_id,event,by_user,note,at) VALUES(?,?,?,?,?)", (qid, event, by, note, now_iso()))


def create(con, q, author):
    errs = validate(con, q)
    if errs:
        raise AcademyError("; ".join(errs))
    qid = _insert(con, q, "manual", "draft", author)
    _event(con, qid, "created", author)
    con.commit()
    return qid


def update(con, qid, q, by):
    cur = row(con, qid)
    if not cur:
        raise AcademyError("Không tìm thấy câu hỏi")
    if cur["status"] not in ("draft", "rejected"):
        raise AcademyError("Chỉ sửa được câu ở trạng thái nháp hoặc bị từ chối. Câu đã duyệt: hãy gỡ rồi tạo câu mới để giữ lịch sử.")
    if cur["author"] not in (by, "legacy") and cur["source"] == "manual":
        raise AcademyError("Chỉ tác giả được sửa câu này.")
    q = {**q, "kind": cur["kind"]}
    errs = validate(con, q)
    if errs:
        raise AcademyError("; ".join(errs))
    con.execute("""UPDATE ac_questions SET topic=?,level=?,stem=?,options_json=?,answer_json=?,explanation=?,rubric_json=?,basis_json=?,formula_id=?,formula_version=?,
                   status='draft',updated_at=? WHERE id=?""",
                (q.get("topic"), q.get("level") or "Trung bình", q["stem"].strip(), json.dumps(q.get("options") or [], ensure_ascii=False), json.dumps(q.get("answer") or {}, ensure_ascii=False),
                 q["explanation"].strip(), json.dumps(q.get("rubric") or [], ensure_ascii=False), json.dumps(q["basis"], ensure_ascii=False), q.get("formula_id"), q.get("formula_version"), now_iso(), qid))
    _event(con, qid, "edited", by)
    con.commit()


def submit(con, qid, by):
    cur = row(con, qid)
    if not cur or cur["status"] not in ("draft", "rejected"):
        raise AcademyError("Chỉ gửi duyệt được câu ở trạng thái nháp/bị từ chối.")
    errs = validate(con, cur)
    if errs:
        raise AcademyError("Chưa thể gửi duyệt: " + "; ".join(errs))
    con.execute("UPDATE ac_questions SET status='review', updated_at=? WHERE id=?", (now_iso(), qid))
    _event(con, qid, "submitted", by)
    con.commit()


def self_approve_allowed():
    return os.environ.get("ACADEMY_ALLOW_SELF_APPROVE") == "1"


def approve(con, qid, by, note=None):
    cur = row(con, qid)
    if not cur:
        raise AcademyError("Không tìm thấy câu hỏi")
    if cur["status"] not in ("draft", "review"):
        raise AcademyError("Câu hỏi không ở trạng thái chờ duyệt.")
    if cur["author"] and cur["author"] == by and not self_approve_allowed():
        raise AcademyError("Người soạn không được tự duyệt câu của mình – cần một người thứ hai (nguyên tắc hai người). Chủ hệ thống có thể nới lỏng bằng ACADEMY_ALLOW_SELF_APPROVE=1.")
    errs = validate(con, cur)
    if errs:
        raise AcademyError("Không thể duyệt: " + "; ".join(errs))
    con.execute("UPDATE ac_questions SET status='approved', reviewer=?, reviewed_at=?, review_note=?, basis_sha=?, updated_at=? WHERE id=?",
                (by, now_iso(), note, basis_sha(con, cur["basis"]), now_iso(), qid))
    _event(con, qid, "approved", by, note)
    con.commit()


def reject(con, qid, by, note):
    if not (note or "").strip():
        raise AcademyError("Bắt buộc nêu lý do từ chối.")
    cur = row(con, qid)
    if not cur or cur["status"] not in ("draft", "review"):
        raise AcademyError("Câu hỏi không ở trạng thái chờ duyệt.")
    con.execute("UPDATE ac_questions SET status='rejected', reviewer=?, reviewed_at=?, review_note=?, updated_at=? WHERE id=?", (by, now_iso(), note, now_iso(), qid))
    _event(con, qid, "rejected", by, note)
    con.commit()


def retire(con, qid, by, note):
    if not (note or "").strip():
        raise AcademyError("Bắt buộc nêu lý do gỡ câu hỏi.")
    cur = row(con, qid)
    if not cur or cur["status"] == "retired":
        raise AcademyError("Không tìm thấy câu hỏi hoặc đã gỡ.")
    con.execute("UPDATE ac_questions SET status='retired', review_note=?, updated_at=? WHERE id=?", (note, now_iso(), qid))
    _event(con, qid, "retired", by, note)
    con.commit()


# ---------------- nhập câu hỏi cũ (do người/AI soạn trước đây) ----------------
def import_legacy(con, path):
    """Nhập bộ câu hỏi có sẵn làm NHÁP: chưa ai duyệt nên học viên không thấy. Kiểm tra máy: căn cứ có thật, trích dẫn có nguyên văn."""
    if not os.path.exists(path):
        return {"imported": 0, "skipped": 0}
    n = skipped = 0
    for x in json.load(open(path, encoding="utf-8")):
        key = "legacy:" + str(x.get("id"))
        if con.execute("SELECT 1 FROM ac_questions WHERE gen_key=?", (key,)).fetchone():
            skipped += 1
            continue
        q = {"kind": "mcq", "topic": x.get("field"), "level": x.get("level") if x.get("level") in LEVELS else "Trung bình", "stem": x["q"], "options": x["options"],
             "answer": {"correct": x["answer"]}, "explanation": x.get("explain", ""),
             "basis": [{"so_hieu": x["doc"], "art_no": str(x["art"]), "evidence": x.get("evidence") or []}]}
        _insert(con, q, "legacy", "draft", "legacy", gen_key=key, auto_check=validate(con, q))
        n += 1
    con.commit()
    return {"imported": n, "skipped": skipped}


# ---------------- chấm điểm ----------------
def _cloze_norm(s):
    return re.sub(r"[\s\.]+$", "", norm(s))


def parse_money(x):
    """Hiểu cách người Việt gõ tiền: 1.234.567 | 1.234.567 đồng | 1,234,567 | 1234567 | 1.234.567,5. Không hiểu → None."""
    if isinstance(x, bool):
        return None
    if isinstance(x, (int, float, Decimal)):
        return Decimal(str(x))
    if not isinstance(x, str):
        return None
    t = re.sub(r"(?i)\b(vnđ|vnd|đồng|dong|đ)\b|₫", "", x).replace(" ", "").replace(" ", "")
    if not t or not re.fullmatch(r"[\d.,]+", t):
        return None
    if "." in t and "," in t:                                     # dấu cuối cùng là dấu thập phân
        dec = "," if t.rfind(",") > t.rfind(".") else "."
        t = t.replace("." if dec == "," else ",", "").replace(dec, ".")
    elif re.fullmatch(r"\d{1,3}([.,]\d{3})+", t):               # chỉ có dấu phân cách nghìn
        t = re.sub(r"[.,]", "", t)
    else:
        t = t.replace(",", ".")
    return _num(t)


def _canon(x):
    d = parse_money(x)
    if d is None:
        return "?"
    return str(int(d)) if d == d.to_integral_value() else str(d.normalize())


def grade(q, ans):
    """Trả (score 0..1, chi tiết đáp án đúng). essay: chấm tay (None)."""
    a, k = q["answer"], q["kind"]
    if k == "mcq":
        ok = isinstance(ans, int) and not isinstance(ans, bool) and ans == a["correct"]
        return (1.0 if ok else 0.0), {"correct": a["correct"]}
    if k == "multi":
        got = set(ans) if isinstance(ans, list) and all(isinstance(i, int) and not isinstance(i, bool) for i in ans) else set()
        want = set(a["correct"])
        right, wrong = len(got & want), len(got - want)
        return max(0.0, (right - wrong) / len(want)), {"correct": sorted(want)}
    if k == "cloze":
        ok = _cloze_norm(str(ans or "")) in {_cloze_norm(x) for x in a["answers"]}
        return (1.0 if ok else 0.0), {"answers": a["answers"]}
    if k == "calc":
        v = parse_money(ans)
        tol = _num(a.get("tolerance", "1")) or Decimal(1)
        ok = v is not None and abs(v - _num(a["value"])) <= tol
        return (1.0 if ok else 0.0), {"value": a["value"], "tolerance": str(tol)}
    if k == "journal":
        def key(ln):
            return (ln.get("side"), re.sub(r"\s+", "", norm(ln.get("account"))), _canon(ln.get("amount")))
        want = [key(x) for x in a["lines"]]
        got = [key(x) for x in (ans if isinstance(ans, list) else []) if isinstance(x, dict)]
        rem, hit = list(want), 0
        for g in got:
            if g in rem:
                rem.remove(g)
                hit += 1
        return hit / max(len(want), len(got), 1), {"lines": a["lines"]}
    if k == "essay":
        return None, {"model": a["model"], "rubric": q.get("rubric") or []}
    raise AcademyError("Dạng câu hỏi không hỗ trợ")
