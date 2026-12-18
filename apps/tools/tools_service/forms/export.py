# -*- coding: utf-8 -*-
"""Xuất hồ sơ ra Excel, PDF, XML. Mọi tệp mang nhãn trạng thái (nháp / nội bộ / đã thẩm định). XML có XSD thì BẮT BUỘC hợp lệ XSD."""
import datetime
import io
import os
import xml.etree.ElementTree as ET
from decimal import Decimal

from . import engine

FONT_DIR = os.path.join(os.path.dirname(__file__), "fonts")


class ExportError(ValueError):
    pass


def _fmt(f, v):
    if v == "":
        return ""
    if f["type"] in ("money", "integer"):
        return f"{Decimal(v):,.0f}".replace(",", ".")
    if f["type"] == "decimal":
        return f"{Decimal(v):,.4f}".rstrip("0").rstrip(".").replace(",", "X").replace(".", ",").replace("X", ".")
    if f["type"] == "percent":
        return v.replace(".", ",") + "%"
    if f["type"] == "date":
        return datetime.date.fromisoformat(v).strftime("%d/%m/%Y")
    return v


def _header(filing, tpl_full):
    t = filing["template"]
    return [("Mẫu", f"{t['name']} ({t['code']}, phiên bản {t['version']})"), ("Kỳ", filing["period"] or "—"), ("Tiêu đề", filing["title"] or "—"),
            ("Trạng thái hồ sơ", "ĐÃ CHỐT" if filing["status"] == "final" else "NHÁP (chưa chốt)"), ("Mã hồ sơ", f"#{filing['id']}")]


def _banner(filing):
    return [filing["label"]] + filing["label_notes"] + (["Hồ sơ còn lỗi chưa sửa: " + "; ".join(e["message"] for e in filing["errors"][:5])] if filing["errors"] else [])


def _basis(tpl_full):
    return [f"{b['so_hieu']}" + (f", Điều {b['art_no']}" if b.get("art_no") else "") for b in tpl_full["legal_basis"]]


# ---------------------------------------------------------------- Excel
def to_xlsx(filing, tpl_full):
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill

    def put(ws, cell, value):
        c = ws[cell]
        c.value = value
        if isinstance(value, str):
            c.data_type = "s"                                 # chặn công thức độc hại: chuỗi bắt đầu bằng = + - @ vẫn là chữ
        return c

    wb = Workbook()
    ws = wb.active
    ws.title = "Mẫu"
    r = 1
    for line in _banner(filing):
        c = put(ws, f"A{r}", line)
        c.font = Font(bold=True, color="C00000")
        ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=4)
        r += 1
    r += 1
    for k, v in _header(filing, tpl_full):
        put(ws, f"A{r}", k).font = Font(bold=True)
        put(ws, f"B{r}", v)
        r += 1
    r += 1
    for i, h in enumerate(("STT", "Chỉ tiêu", "Mã trường", "Giá trị"), 1):
        c = ws.cell(row=r, column=i)
        c.value = h
        c.font = Font(bold=True)
        c.fill = PatternFill("solid", fgColor="DDDDDD")
    r += 1
    for n, f in enumerate(filing["template"]["spec"]["fields"], 1):
        v = filing["values"].get(f["key"], "")
        ws.cell(row=r, column=1).value = n
        put(ws, f"B{r}", f["label"])
        put(ws, f"C{r}", f["key"])
        c = ws.cell(row=r, column=4)
        if v == "":
            pass
        elif f["type"] in ("money", "integer"):
            c.value, c.number_format = int(Decimal(v)), "#,##0"
        elif f["type"] in ("decimal", "percent"):
            c.value, c.number_format = float(Decimal(v)), "0.####"
        elif f["type"] == "date":
            c.value, c.number_format = datetime.date.fromisoformat(v), "dd/mm/yyyy"
        else:
            put(ws, f"D{r}", v)
        c.alignment = Alignment(horizontal="right" if f["type"] not in ("text", "enum") else "left", wrap_text=True)
        r += 1
    for col, w in zip("ABCD", (8, 55, 22, 30)):
        ws.column_dimensions[col].width = w
    ws2 = wb.create_sheet("Căn cứ và ghi chú")
    rows = [("Căn cứ pháp lý của mẫu", "; ".join(_basis(tpl_full)) or "Mẫu nội bộ: không phải mẫu biểu ban hành bởi cơ quan nhà nước")]
    rows += [(f"Trường {k}", f"lấy từ lượt tính #{v['run_id']} ({v['formula_id']} v{v['version']}, {v['path']})" + (" – THAM KHẢO" if v["reference"] else "")) for k, v in filing["links"].items()]
    rows += [("Mã băm nội dung", filing.get("values_hash") or "(chưa chốt)"), ("Xuất lúc", datetime.datetime.now().strftime("%d/%m/%Y %H:%M"))]
    for i, (a, b) in enumerate(rows, 1):
        put(ws2, f"A{i}", a).font = Font(bold=True)
        put(ws2, f"B{i}", b)
    ws2.column_dimensions["A"].width, ws2.column_dimensions["B"].width = 34, 100
    bio = io.BytesIO()
    wb.save(bio)
    return bio.getvalue(), "xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


# ---------------------------------------------------------------- PDF
def to_pdf(filing, tpl_full):
    import pymupdf as fitz
    reg, bold = fitz.Font(fontfile=os.path.join(FONT_DIR, "DejaVuSans.ttf")), fitz.Font(fontfile=os.path.join(FONT_DIR, "DejaVuSans-Bold.ttf"))
    doc = fitz.open()
    W, H, M = 595, 842, 40
    state = {"page": None, "y": 0}

    def newpage():
        p = doc.new_page(width=W, height=H)
        p.insert_font(fontname="rg", fontfile=os.path.join(FONT_DIR, "DejaVuSans.ttf"))
        p.insert_font(fontname="bd", fontfile=os.path.join(FONT_DIR, "DejaVuSans-Bold.ttf"))
        state["page"], state["y"] = p, M
        return p

    def wrap(text, font, size, width):
        lines = []
        for para in str(text).split("\n"):
            cur = ""
            for w in para.split(" "):
                t = (cur + " " + w).strip()
                if font.text_length(t, fontsize=size) <= width:
                    cur = t
                else:
                    if cur:
                        lines.append(cur)
                    while font.text_length(w, fontsize=size) > width:          # từ quá dài: cắt cứng
                        k = len(w)
                        while k > 1 and font.text_length(w[:k], fontsize=size) > width:
                            k -= 1
                        lines.append(w[:k])
                        w = w[k:]
                    cur = w
            lines.append(cur)
        return lines or [""]

    def text(t, size=10, b=False, x=M, width=W - 2 * M, color=(0, 0, 0)):
        font = bold if b else reg
        for ln in wrap(t, font, size, width):
            if state["y"] + size * 1.4 > H - M:
                newpage()
            state["page"].insert_text((x, state["y"] + size), ln, fontname="bd" if b else "rg", fontsize=size, color=color)
            state["y"] += size * 1.4

    newpage()
    for line in _banner(filing):
        text(line, 10, True, color=(0.75, 0, 0))
    state["y"] += 6
    text(tpl_full["name"].upper(), 13, True)
    for k, v in _header(filing, tpl_full):
        text(f"{k}: {v}", 9.5)
    state["y"] += 8
    cw = (30, 270, 215)
    def row(cells, b=False, fill=None):
        size = 9.5
        wraps = [wrap(c, bold if b else reg, size, w - 8) for c, w in zip(cells, cw)]
        h = max(len(x) for x in wraps) * size * 1.35 + 6
        if state["y"] + h > H - M:
            newpage()
        p, y, x = state["page"], state["y"], M
        for ls, w, i in zip(wraps, cw, range(3)):
            rect = fitz.Rect(x, y, x + w, y + h)
            p.draw_rect(rect, color=(0.5, 0.5, 0.5), fill=fill, width=0.5)
            for j, ln in enumerate(ls):
                p.insert_text((x + 4 + (w - 8 - reg.text_length(ln, fontsize=size) if i == 2 and not b and ln and filing_right[0] else 0), y + 3 + size + j * size * 1.35), ln,
                              fontname="bd" if b else "rg", fontsize=size)
            x += w
        state["y"] += h
    filing_right = [False]
    row(("STT", "Chỉ tiêu", "Giá trị"), True, (0.87, 0.87, 0.87))
    for n, f in enumerate(filing["template"]["spec"]["fields"], 1):
        filing_right[0] = f["type"] not in ("text", "enum")
        row((str(n), f["label"], _fmt(f, filing["values"].get(f["key"], ""))))
    state["y"] += 10
    text("Căn cứ pháp lý của mẫu: " + ("; ".join(_basis(tpl_full)) or "Mẫu nội bộ – không phải mẫu biểu ban hành bởi cơ quan nhà nước."), 9)
    for k, v in filing["links"].items():
        text(f"• {k}: lấy từ lượt tính #{v['run_id']} ({v['formula_id']} v{v['version']})" + (" – THAM KHẢO" if v["reference"] else ""), 8.5)
    text(f"Mã băm nội dung: {filing.get('values_hash') or '(chưa chốt)'}", 7.5)
    text("Tài liệu do hệ thống lập theo công thức/mẫu đã cấu hình; không phải ý kiến tư vấn thuế. Cần đối chiếu văn bản gốc trước khi nộp.", 8, color=(0.35, 0.35, 0.35))
    try:
        doc.subset_fonts()                                   # chỉ nhúng các ký tự đã dùng: tệp nhỏ hơn nhiều
    except Exception:
        pass
    out = doc.tobytes(garbage=3, deflate=True)
    doc.close()
    return out, "pdf", "application/pdf"


# ---------------------------------------------------------------- XML
def to_xml(filing, tpl_full, xsd_text=None):
    spec = filing["template"]["spec"]
    root_tag = tpl_full["spec"]["xml"]["root"]
    ns = tpl_full["spec"]["xml"].get("namespace")
    q = (lambda t: f"{{{ns}}}{t}") if ns else (lambda t: t)
    if ns:
        ET.register_namespace("", ns)
    root = ET.Element(q(root_tag))
    root.set("maMau", tpl_full["code"])
    root.set("phienBan", str(tpl_full["version"]))
    if not xsd_text:
        root.set("dinhDang", "noi-bo-chua-kiem-tra-xsd")
    root.append(ET.Comment(" " + filing["label"].replace("--", "-") + " "))
    for f in spec["fields"]:
        v = filing["values"].get(f["key"], "")
        if v == "" and not f["required"]:
            continue
        ET.SubElement(root, q(f["xml_tag"])).text = v
    data = ET.tostring(root, encoding="utf-8", xml_declaration=True)
    if xsd_text:
        from lxml import etree
        schema = etree.XMLSchema(etree.fromstring(xsd_text.encode("utf-8"), parser=etree.XMLParser(resolve_entities=False, no_network=True)))
        doc = etree.fromstring(data, parser=etree.XMLParser(resolve_entities=False, no_network=True))
        if not schema.validate(doc):
            raise ExportError("XML không hợp lệ theo XSD: " + "; ".join(f"dòng {e.line}: {e.message}" for e in list(schema.error_log)[:5]))
    return data, "xml", "application/xml"


def export(con, filing, tpl_row_xsd, tpl_full, fmt):
    if fmt == "xlsx":
        return to_xlsx(filing, tpl_full)
    if fmt == "pdf":
        return to_pdf(filing, tpl_full)
    if fmt == "xml":
        return to_xml(filing, tpl_full, tpl_row_xsd)
    raise ExportError("Định dạng chỉ nhận xlsx, pdf hoặc xml")
