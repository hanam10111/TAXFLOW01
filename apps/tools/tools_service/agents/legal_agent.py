# -*- coding: utf-8 -*-
"""Legal Research Agent: tìm điều khoản (RAG), gắn HIỆU LỰC TẠI NGÀY HỎI từ Legal Core, cảnh báo thiếu căn cứ/chưa xác minh."""
from ..legal_core import effect

NOT_IN_FORCE = {"CHUA_CO_HIEU_LUC": "chưa có hiệu lực", "HET_HIEU_LUC": "đã hết hiệu lực", "DA_BI_THAY_THE": "đã bị thay thế", "DA_BI_BAI_BO": "đã bị bãi bỏ"}


def sources_from_hits(hits):
    return [dict(label=f"S{i + 1}", chunk_id=h["id"], doc_id=h["doc_id"], so_hieu=h["so_hieu"], doc_title=h["doc_title"], art_no=h["art_no"], art_title=h["art_title"], clause_no=h["clause_no"],
                 page_start=h["page_start"], page_end=h["page_end"], status=h["status"], kind=h["kind"], article_id=h["article_id"], text=h["text"], score=h.get("score", 0)) for i, h in enumerate(hits)]


def annotate_effect(con, sources, as_of):
    """Thêm effect_state/effect_label/effect_verified theo Legal Core tại ngày as_of; trả danh sách cảnh báo."""
    warnings, cache = [], {}
    for s in sources:
        d = s["doc_id"]
        if d not in cache:
            try:
                cache[d] = effect.resolve(con, d, as_of)
            except Exception:                                           # noqa: BLE001
                cache[d] = None
        r = cache[d]
        if not r:
            s.update(effect_state="KHONG_XAC_DINH", effect_label="Không xác định được", effect_verified=False)
            continue
        s.update(effect_state=r["state"], effect_label=r["label"], effect_verified=r["verified"])
    seen, unknown = set(), []
    for s in sources:
        if s["doc_id"] in seen:
            continue
        seen.add(s["doc_id"])
        st = s["effect_state"]
        if st in NOT_IN_FORCE:
            warnings.append(f"{s['so_hieu']} (nguồn {s['label']}) {NOT_IN_FORCE[st]} tại ngày {as_of} theo dữ liệu hiệu lực của hệ thống: KHÔNG dùng làm căn cứ áp dụng cho ngày này.")
        elif st == "KHONG_XAC_DINH":
            unknown.append(f"{s['so_hieu']} ({s['label']})")
    if unknown:
        warnings.append(f"Hệ thống không xác định được hiệu lực tại ngày {as_of} của: " + ", ".join(unknown) + " (thiếu ngày hiệu lực trong dữ liệu). Hãy kiểm tra văn bản chính thức.")
    return warnings


def usable(sources):
    return [s for s in sources if s.get("effect_state") not in NOT_IN_FORCE]
