# -*- coding: utf-8 -*-
"""Bảng tính NỘI BỘ có sẵn, nối với kết quả của Tax Calculation Engine để minh họa/tự điền. KHÔNG phải mẫu biểu do cơ quan nhà nước ban hành."""
import sqlite3

from . import engine

M = lambda k, label, path, extra=None: {"key": k, "label": label, "type": "money", "source": {"kind": "calc", "formula_id": path[0], "path": path[1]}, **(extra or {})}

BUILTIN = [
    ("NB-TNCN-LUONG", "Phiếu tính thuế TNCN từ tiền lương, tiền công", {
        "title": "Phiếu tính thuế TNCN (bảng tính nội bộ)", "xml": {"root": "PhieuTinhThueTNCN"},
        "fields": [
            {"key": "ho_ten", "label": "Họ và tên người nộp thuế", "type": "text", "required": True},
            {"key": "mst", "label": "Mã số thuế (nếu có)", "type": "text"},
            M("thu_nhap", "Thu nhập chịu thuế từ tiền lương, tiền công", ("tncn_luong", "values.income")),
            M("bao_hiem", "Các khoản bảo hiểm bắt buộc được trừ", ("tncn_luong", "values.insurance")),
            M("giam_tru_ban_than", "Giảm trừ gia cảnh bản thân", ("tncn_luong", "values.self_deduction")),
            M("giam_tru_npt", "Giảm trừ người phụ thuộc", ("tncn_luong", "values.dep_deduction")),
            M("thu_nhap_tinh_thue", "Thu nhập tính thuế", ("tncn_luong", "values.taxable")),
            M("thue_phai_nop", "Thuế TNCN phải nộp", ("tncn_luong", "values.tax"), {"required": True}),
            M("thuc_nhan", "Thực nhận (thu nhập − bảo hiểm − thuế)", ("tncn_luong", "values.net")),
            {"key": "kiem_tra_tntt", "label": "Kiểm tra: thu nhập − bảo hiểm − giảm trừ", "type": "money", "allow_negative": True,
             "source": {"kind": "computed", "expr": "thu_nhap - bao_hiem - giam_tru_ban_than - giam_tru_npt"}},
        ],
        "rules": [{"expr": "thue_phai_nop <= thu_nhap_tinh_thue", "message": "Thuế phải nộp không thể lớn hơn thu nhập tính thuế"},
                  {"expr": "kiem_tra_tntt <= 0 or abs(kiem_tra_tntt - thu_nhap_tinh_thue) <= 1", "message": "Thu nhập tính thuế không khớp: thu nhập − bảo hiểm − giảm trừ"}]}),
    ("NB-CHAM-NOP", "Bảng tính tiền chậm nộp", {
        "title": "Bảng tính tiền chậm nộp (nội bộ)", "xml": {"root": "BangTinhTienChamNop"},
        "fields": [
            {"key": "nguoi_nop_thue", "label": "Người nộp thuế", "type": "text", "required": True},
            M("so_tien_thue", "Số tiền thuế chậm nộp", ("tien_cham_nop", "inputs.amount"), {"required": True}),
            {"key": "han_nop", "label": "Hạn nộp", "type": "date", "source": {"kind": "calc", "formula_id": "tien_cham_nop", "path": "inputs.due_date"}},
            {"key": "ngay_nop", "label": "Ngày nộp", "type": "date", "source": {"kind": "calc", "formula_id": "tien_cham_nop", "path": "inputs.pay_date"}},
            {"key": "so_ngay", "label": "Số ngày tính chậm nộp", "type": "integer", "source": {"kind": "calc", "formula_id": "tien_cham_nop", "path": "values.days"}},
            M("tien_cham_nop", "Tiền chậm nộp", ("tien_cham_nop", "values.fee"), {"required": True}),
            {"key": "kiem_tra", "label": "Kiểm tra: số tiền × 0,03% × số ngày", "type": "money",
             "source": {"kind": "computed", "expr": "so_tien_thue * 0.0003 * so_ngay"}}],
        "rules": [{"expr": "abs(kiem_tra - tien_cham_nop) <= 1", "message": "Tiền chậm nộp không khớp phép tính kiểm tra"}]}),
    ("NB-GTGT-KHAU-TRU", "Bảng tổng hợp thuế GTGT phương pháp khấu trừ", {
        "title": "Bảng tổng hợp thuế GTGT (nội bộ)", "xml": {"root": "BangTongHopGTGT"},
        "fields": [
            {"key": "don_vi", "label": "Đơn vị", "type": "text", "required": True},
            M("thue_dau_ra", "Thuế GTGT đầu ra", ("gtgt_khau_tru", "values.output_tax")),
            M("thue_dau_vao", "Thuế GTGT đầu vào được khấu trừ", ("gtgt_khau_tru", "values.deductible")),
            M("ky_truoc", "Số còn được khấu trừ kỳ trước", ("gtgt_khau_tru", "inputs.carry_in")),
            M("thue_phai_nop", "Thuế GTGT phải nộp (âm: chưa khấu trừ hết)", ("gtgt_khau_tru", "values.net"), {"allow_negative": True, "required": True}),
            {"key": "kiem_tra", "label": "Kiểm tra: đầu ra − đầu vào − kỳ trước", "type": "money", "allow_negative": True,
             "source": {"kind": "computed", "expr": "thue_dau_ra - thue_dau_vao - ky_truoc"}}],
        "rules": [{"expr": "abs(kiem_tra - thue_phai_nop) <= 1", "message": "Số phải nộp không khớp phép tính đầu ra − đầu vào − kỳ trước"}]}),
]


def sync(con):
    """Nạp các bảng tính nội bộ. Nội dung đã nạp không bị ghi đè; nếu mã thay đổi thì trả về danh sách lệch để cảnh báo."""
    con.row_factory = sqlite3.Row
    drift = []
    for code, name, spec in BUILTIN:
        row = con.execute("SELECT id, spec_hash FROM form_templates WHERE code=? AND builtin=1 ORDER BY version DESC LIMIT 1", (code,)).fetchone()
        if row is None:
            engine.create_template(con, code, name, "internal", spec, "system", builtin=True, status="approved")
        else:
            from . import spec as S
            if engine._h(S.validate_spec(spec)) != row["spec_hash"]:
                drift.append(code)
    return drift
