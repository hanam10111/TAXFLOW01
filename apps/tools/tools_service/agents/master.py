# -*- coding: utf-8 -*-
"""Master Agent (Phần V.7): tiếp nhận → xác định lĩnh vực → gọi Agent chuyên môn → truy xuất → kiểm tra căn cứ/hiệu lực → chạy công thức →
đối chiếu → tổng hợp → trả lời có nguồn. Mỗi bước được ghi vào agent_tasks (nhật ký quy trình).

Nguyên tắc cứng:
  • Con số tính toán chỉ đến từ Calculation Engine. AI chỉ DIỄN GIẢI; nếu AI nêu số không có trong kết quả tính → bỏ phần AI.
  • Căn cứ pháp lý chỉ lấy từ cơ sở dữ liệu; đoạn trích sai nguyên văn/nhãn nguồn sai bị cảnh báo.
  • Thiếu dữ kiện → hỏi lại, không giả định."""
import datetime
import json
import re
import time

from ..calc_engine import registry
from . import calc_agent, form_agent, guard, legal_agent, router
from .text import norm

AGENTS = [
    {"id": "master", "name": "Master Agent", "status": "implemented", "does": "Định tuyến, điều phối, kiểm soát đầu ra, ghi nhật ký từng bước"},
    {"id": "legal", "name": "Legal Research Agent", "status": "implemented", "does": "Tìm điều khoản, gắn hiệu lực tại ngày hỏi (Legal Core), cảnh báo thiếu căn cứ/chưa xác minh, kiểm tra trích dẫn"},
    {"id": "calc", "name": "Tax Calculation Agent", "status": "implemented", "does": "Đọc dữ kiện, hỏi lại khi thiếu, gọi Calculation Engine (Decimal, có phiên bản), giải thích từng bước. Tự đọc được: TNCN tiền lương, tiền chậm nộp, GTGT khấu trừ (một thuế suất). Các công thức còn lại: hướng dẫn nhập ở Tiện ích"},
    {"id": "form", "name": "Tax Form Agent", "status": "limited", "does": "Tra danh mục mẫu suy ra từ văn bản và mẫu đã duyệt. KHÔNG tự điền/lập tờ khai trong hội thoại (dùng mục Lập biểu); chưa có cấu trúc mẫu chính thức"},
    {"id": "accounting", "name": "Accounting Agent", "status": "limited", "does": "Chỉ tra cứu căn cứ chế độ kế toán trong CSDL và yêu cầu AI nêu giả định/căn cứ. Chưa có hệ thống tài khoản/định khoản đã kiểm chứng nên KHÔNG đề xuất bút toán tự động"},
    {"id": "invoice", "name": "Invoice Agent", "status": "referral", "does": "Chuyển người dùng sang công cụ đọc/tổng hợp hóa đơn (cần tải file); hỏi đáp không đọc file"},
    {"id": "document", "name": "Document Agent", "status": "referral", "does": "Chuyển sang mục Công cụ; hỏi đáp không đọc file"},
]


def _ms(t0):
    return int((time.time() - t0) * 1000)


class Trace:
    def __init__(self):
        self.steps = []

    def add(self, agent, action, status, summary, inp=None, out=None, t0=None):
        self.steps.append({"agent": agent, "action": action, "status": status, "summary": summary, "ms": _ms(t0) if t0 else 0, "input": inp, "output": out})

    def public(self):
        return [{k: v for k, v in s.items() if k in ("agent", "action", "status", "summary", "ms")} for s in self.steps]


def _formula_sources(V, citations):
    """Đoạn văn bản gốc của các điều làm căn cứ cho công thức (để câu trả lời luôn kèm đúng căn cứ của phép tính)."""
    out, seen = [], set()
    for so, art, _q in citations:
        if (so, art) in seen:
            continue
        seen.add((so, art))
        out += V.q("""SELECT c.id,c.doc_id,c.so_hieu,c.doc_title,c.chapter,c.article_id,c.art_no,c.art_title,c.clause_no,c.text,c.page_start,c.page_end,d.status,d.kind,d.is_merged,d.issued_date,d.effective_date,100.0 AS score
                      FROM chunks c JOIN documents d ON d.id=c.doc_id WHERE c.so_hieu=? AND c.art_no=? ORDER BY c.id""", (so, art))
    return out


def llm_configured():
    import os
    return bool(os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY") or os.environ.get("ANTHROPIC_API_KEY"))


ADD_CALC = ("\n\nKẾT QUẢ TÍNH DO HỆ THỐNG (Calculation Engine; công thức xác định). Nhiệm vụ của bạn chỉ là DIỄN GIẢI cho người đọc dễ hiểu: "
            "mọi con số phải lấy NGUYÊN VĂN từ khối này; tuyệt đối KHÔNG tự tính, quy đổi, làm tròn hay thêm số mới.\n")
ADD_ACC = ("\n\nĐây là câu hỏi hạch toán/kế toán. Mọi đề xuất hạch toán phải nêu rõ GIẢ ĐỊNH và CĂN CỨ chế độ kế toán lấy từ nguồn; "
           "nếu nguồn không nêu tài khoản/định khoản cụ thể thì nói rõ là chưa đủ căn cứ, không tự suy ra tài khoản.\n")


def ask(V, j, user, today=None):
    """V = module vendor (q, q1, db, search_chunks, call_llm, SYS, ROLE_HINT, NO_BASIS, now). Trả (dict phản hồi, mã http)."""
    t_all = time.time()
    question = (j.get("question") or "").strip()[:2000]
    if not question:
        return {"error": "Thiếu câu hỏi"}, 400
    role = j.get("role") or "chief"
    today = today or datetime.date.today()
    as_of = j.get("as_of") or today.isoformat()
    try:
        datetime.date.fromisoformat(as_of)
    except ValueError:
        return {"error": "Ngày áp dụng phải có dạng YYYY-MM-DD"}, 400
    k = int(__import__("os").environ.get("AI_TOP_K", "8"))
    conv = j.get("conv_id")
    prior = [r["content"] for r in V.q("SELECT content FROM ai_messages WHERE conv_id=? AND role='user' ORDER BY id DESC LIMIT 3", (conv,))] if conv else []
    ctx_q = " ".join(reversed(prior)) + " " + question if prior else question      # chỉ dùng để TÌM điều khoản (câu hỏi nối tiếp)
    last = V.q1("SELECT mode FROM ai_messages WHERE conv_id=? AND role='assistant' ORDER BY id DESC LIMIT 1", (conv,)) if conv else None
    followup = bool(last and last["mode"] == "agent_calc_needs_input" and prior)
    # Định tuyến/đọc dữ kiện tính CHỈ dựa vào câu hiện tại — trừ khi câu trước đang chờ bổ sung dữ kiện (khi đó ghép đúng câu trước đó).
    # Không ghép cả lịch sử: số liệu của câu cũ không được lọt vào phép tính/định tuyến của câu mới.
    route_text = (prior[0] + " " + question) if followup else question
    con = V.db()
    tr = Trace()
    uid = user["id"] if user else None

    # 1–3. tiếp nhận, xác định lĩnh vực. Dữ kiện tính chỉ lấy từ CÂU HỎI HIỆN TẠI + 3 câu trước (cho câu bổ sung dữ kiện).
    t0 = time.time()
    intent, why, detail = router.classify(route_text)
    tr.add("master", "route", "ok", f"{intent}: {why}", {"question": question[:200]}, {"intent": intent, **{x: y for x, y in detail.items() if x != "auto"}}, t0)

    # 4–5. Legal Research Agent
    t0 = time.time()
    hits = V.search_chunks(ctx_q, {}, k)
    calc = None
    if intent == "calc":
        t1 = time.time()
        calc = calc_agent.run(con, route_text, uid, today)
        tr.add("calc", "calculate", {"ok": "ok", "needs_input": "needs_input", "refused": "refused", "manual": "referral"}.get(calc["status"], calc["status"]),
               calc["status"] + (f" · {calc.get('formula_id')}" if calc.get("formula_id") else "") + (f" · lượt tính #{calc['run_id']}" if calc.get("run_id") else ""),
               {"formula_id": calc.get("formula_id"), "inputs": calc.get("inputs")}, {"needs": calc.get("needs"), "run_id": calc.get("run_id"), "values": (calc.get("result") or {}).get("values")}, t1)
        if calc["status"] == "ok":
            ver = next(v for v in registry.FORMULAS[calc["formula_id"]] if v.version == calc["result"]["version"])
            base = _formula_sources(V, ver.citations)
            ids = {h["id"] for h in base}
            hits = base + [h for h in hits if h["id"] not in ids]
            hits = hits[:max(k, len(base))]
    sources = legal_agent.sources_from_hits(hits)
    warnings = legal_agent.annotate_effect(con, sources, as_of)
    tr.add("legal", "research", "ok" if sources else "no_basis", f"{len(sources)} nguồn; hiệu lực tại {as_of}: " + (", ".join(sorted({s['effect_label'] for s in sources})) or "—"),
           {"query": ctx_q[:200], "as_of": as_of}, {"sources": [f"{s['so_hieu']} Điều {s['art_no']}" for s in sources]}, t0)
    if any(s["status"] == "Chưa xác minh" for s in sources):
        warnings.append(f"Tình trạng hiệu lực của các nguồn chưa được quản trị viên pháp lý xác minh. Ngày hỏi: {as_of}. Chưa thể khẳng định đây là quy định áp dụng tại thời điểm đó.")
    if any(s["kind"] == "Công văn" for s in sources):
        warnings.append("Có nguồn là công văn hướng dẫn: không phải văn bản quy phạm pháp luật.")

    info, forms = [], None
    answer, mode = None, "extractive"
    calc_text = calc["text"] if calc else None

    # 6–9. Agent chuyên môn + tổng hợp
    if intent == "calc" and calc["status"] in ("needs_input", "refused", "manual"):
        answer, mode = calc_text, "agent_calc_" + calc["status"]
    elif intent == "form":
        t1 = time.time()
        forms = form_agent.answer(con, detail.get("codes") or [], norm(question))
        tr.add("form", "lookup", "ok", f"{len(forms['items'])} mã/mẫu", {"codes": detail.get("codes")}, {"items": [i['code'] for i in forms['items']]}, t1)
        answer, mode = forms["text"], "agent_form"
    else:
        if intent in ("invoice", "document"):
            info.append(router.TOOL_HINT[intent])
            tr.add(intent, "referral", "referral", "Chuyển sang mục Công cụ (cần tải file)", None, None, None)
        if intent == "accounting":
            info.append("Hệ thống chưa có bộ tài khoản/định khoản đã kiểm chứng. Phần dưới chỉ dựa trên căn cứ tìm thấy trong văn bản; mọi đề xuất hạch toán cần kế toán trưởng soát lại.")
            tr.add("accounting", "research_only", "limited", "Chỉ tra cứu căn cứ chế độ kế toán", None, None, None)
        if calc and calc["status"] == "ok":
            answer, mode = calc_text, "agent_calc"
    # LLM (tuỳ chọn). Với phép tính: chỉ để DIỄN GIẢI, bị kiểm soát số liệu.
    use = legal_agent.usable(sources)
    can_llm = llm_configured() and V.call_llm is not None and bool(use) and intent not in ("form",) and not (intent == "calc" and calc["status"] != "ok") and intent not in ("invoice", "document")
    if not use and not calc_text and not forms and intent in ("legal", "accounting", "invoice", "document"):
        answer, mode = V.NO_BASIS, "no_basis"
    elif can_llm:
        t1 = time.time()
        ctx = "\n".join(f'<nguon id="{s["label"]}" van_ban="{s["so_hieu"]} - {s["doc_title"]}" dieu="{s["art_no"] or ""}" khoan="{s["clause_no"] or ""}" hieu_luc_ghi_nhan="{s["status"]}" hieu_luc_tai_ngay_hoi="{s["effect_label"]}">\n{s["text"][:3200]}\n</nguon>' for s in use)
        hist = ("\nCÁC CÂU HỎI TRƯỚC TRONG HỘI THOẠI: " + " | ".join(reversed(prior)) + "\n") if prior else ""
        extra = (ADD_CALC + calc_text) if (calc and calc["status"] == "ok") else (ADD_ACC if intent == "accounting" else "")
        user_msg = f"Ngày áp dụng người dùng hỏi: {as_of}\nVai trò người đọc: {V.ROLE_HINT.get(role, '')}\n{hist}\nCÂU HỎI: {question}{extra}\n\nNGUỒN:\n{ctx}"
        text, err = V.call_llm(V.SYS, user_msg)
        if text:
            texts = [s["text"] for s in use]
            bad_l = guard.bad_labels(text, len(use))
            if bad_l:
                warnings.append("Câu trả lời của AI có nhãn nguồn không tồn tại: " + ", ".join(f"S{b}" for b in bad_l) + ". Không dùng các ý này.")
            if intent == "calc":
                foreign = guard.foreign_numbers(text, [calc_text, question, ctx_q] + texts)
                if foreign:
                    warnings.append("Phần diễn giải của AI bị LOẠI vì nêu số không có trong kết quả tính/nguồn: " + ", ".join(foreign[:6]) + ". Chỉ giữ kết quả tính của hệ thống.")
                    tr.add("master", "guard_numbers", "blocked", "AI nêu số ngoài kết quả tính → loại phần diễn giải", None, {"foreign": foreign[:10]}, t1)
                else:
                    answer, mode = calc_text + "\n\nDIỄN GIẢI (AI, đã kiểm soát số liệu – mọi con số đều có trong kết quả tính):\n" + text, "agent_calc_llm"
                    tr.add("master", "guard_numbers", "ok", "Mọi con số của AI khớp kết quả tính", None, None, t1)
            else:
                answer, mode = text, "llm"
                cited = set(re.findall(r"\[S(\d+)\]", text))
                if not cited:
                    warnings.append("Câu trả lời không gắn nhãn nguồn [S#]; cần đối chiếu thủ công với danh sách nguồn.")
                uq = guard.unverified_quotes(text, texts)
                if uq:
                    warnings.append("Có đoạn trích trong ngoặc kép KHÔNG nằm nguyên văn trong nguồn: " + " | ".join(f"«{x}»" for x in uq[:3]) + ". Đừng dùng đoạn này.")
                foreign = guard.foreign_numbers(text, [question, ctx_q] + texts)
                if foreign:
                    warnings.append("AI nêu con số không tìm thấy trong các nguồn đã cung cấp: " + ", ".join(foreign[:6]) + ". Hãy đối chiếu trước khi dùng.")
                tr.add("master", "guard_output", "warn" if (uq or foreign or bad_l or not cited) else "ok", f"nhãn sai {len(bad_l)}, trích dẫn sai {len(uq)}, số lạ {len(foreign)}", None, None, t1)
        else:
            warnings.append((err or "") + ". Đang hiển thị các điều khoản liên quan nhất tìm được, chưa có phần giải thích của AI.")
            tr.add("master", "llm", "error", (err or "")[:200], None, None, t1)
    if answer is None and mode == "extractive" and not sources:
        answer, mode = V.NO_BASIS, "no_basis"
    if not info and intent == "calc" and calc and calc["status"] == "ok" and calc["result"]["label"] != "KẾT QUẢ ĐÃ ĐỐI CHIẾU":
        warnings.append("Kết quả tính ở mức THAM KHẢO: " + "; ".join(calc["result"]["label_reasons"]) + ".")

    # lưu hội thoại + nhật ký bước
    if not conv:
        conv = con.execute("INSERT INTO ai_conversations(user_id,title,created_at) VALUES(?,?,?)", (uid, question[:80], V.now())).lastrowid
    con.execute("INSERT INTO ai_messages(conv_id,role,content,mode,created_at) VALUES(?,?,?,?,?)", (conv, "user", question, None, V.now()))
    mid = con.execute("INSERT INTO ai_messages(conv_id,role,content,mode,created_at) VALUES(?,?,?,?,?)", (conv, "assistant", answer or "[extractive]", mode, V.now())).lastrowid
    for i, s in enumerate(sources):
        con.execute("INSERT INTO ai_citations(message_id,chunk_id,rank,score) VALUES(?,?,?,?)", (mid, s["chunk_id"], i + 1, s.get("score", 0)))
    for st in tr.steps:
        con.execute("INSERT INTO agent_tasks(conv_id,message_id,user_id,agent,action,status,summary,input_json,output_json,ms,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                    (conv, mid, uid, st["agent"], st["action"], st["status"], (st["summary"] or "")[:500], json.dumps(st["input"], ensure_ascii=False, default=str) if st["input"] is not None else None,
                     json.dumps(st["output"], ensure_ascii=False, default=str) if st["output"] is not None else None, st["ms"], V.now()))
    con.commit()
    return {"conv_id": conv, "message_id": mid, "mode": mode, "answer": answer, "sources": sources, "warnings": warnings, "as_of": as_of, "calc": calc_text,
            "agent": {"intent": intent, "why": why, "steps": tr.public(), "info": info, "needs": (calc or {}).get("needs"), "run_id": (calc or {}).get("run_id"), "forms": forms,
                      "llm_used": mode in ("llm", "agent_calc_llm"), "ms": _ms(t_all)}}, 200

