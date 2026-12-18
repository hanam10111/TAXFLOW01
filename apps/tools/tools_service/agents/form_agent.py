# -*- coding: utf-8 -*-
"""Tax Form Agent: trả lời về mẫu/tờ khai CHỈ từ dữ liệu hệ thống (danh mục suy ra từ văn bản + mẫu đã duyệt). Không bịa cấu trúc/chỉ tiêu."""
from ..forms import catalog, engine


def answer(con, codes, question_norm):
    items, text = [], []
    approved = engine.list_templates(con, approved_only=True)
    if codes:
        for code in dict.fromkeys(codes):
            det = catalog.detail(con, code)
            tpls = [t for t in approved if t["code"].upper() == code]
            items.append({"code": code, "mentions": det[:8], "templates": [{"id": t["id"], "code": t["code"], "name": t["name"], "kind": t["kind"], "version": t["version"]} for t in tpls]})
            if det:
                text.append(f"Mẫu {code}: được nhắc trong {len({d['doc_id'] for d in det})} văn bản của cơ sở dữ liệu, ví dụ " + "; ".join(f"{d['so_hieu']} (Điều {d['art_no']})" for d in det[:4]) + ".")
            else:
                text.append(f"Mẫu {code}: KHÔNG có trong danh mục suy ra từ văn bản của hệ thống.")
            official = [t for t in tpls if t["kind"] == "official"]
            if official:
                text.append("Đã có mẫu CHÍNH THỨC được thẩm định viên phê duyệt: " + "; ".join(f"{t['name']} (v{t['version']})" for t in official) + ". Mở mục Lập biểu để lập hồ sơ.")
            else:
                text.append("Hệ thống CHƯA có cấu trúc chỉ tiêu chính thức của mẫu này (chưa có mẫu chính thức được duyệt). Tôi không tự liệt kê chỉ tiêu. Thẩm định viên có thể dựng và phê duyệt mẫu từ bản gốc ở mục Lập biểu → Thiết kế & duyệt mẫu.")
    else:
        words = [w for w in question_norm.replace("/", " ").split() if len(w) >= 3]
        hits = []
        for it in catalog.listing(con, limit=2000):
            low = it["code"].lower()
            if any(w in low for w in ("gtgt", "tncn", "tndn", "tbvmt") if w in words) and it not in hits:
                hits.append(it)
        items = [{"code": h["code"], "docs": h["docs"], "templates": h["templates"]} for h in hits[:12]]
        if items:
            text.append("Các mã mẫu liên quan có trong văn bản của hệ thống (danh mục viện dẫn, chưa phải cấu trúc mẫu): " + ", ".join(i["code"] for i in items) + ".")
        else:
            text.append("Tôi không xác định được mã mẫu cụ thể từ câu hỏi. Hãy nêu mã mẫu (ví dụ 01/GTGT) hoặc xem Lập biểu → Danh mục mẫu.")
        internal = [t for t in approved if t["kind"] == "internal"]
        if internal:
            text.append("Bảng tính nội bộ có sẵn (KHÔNG phải mẫu chính thức): " + "; ".join(f"{t['name']} ({t['code']})" for t in internal) + ".")
    return {"items": items, "text": "\n".join(text)}
