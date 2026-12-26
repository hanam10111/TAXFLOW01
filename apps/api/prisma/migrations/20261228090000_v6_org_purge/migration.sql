-- Nhật ký hoạt động vẫn chỉ-ghi-thêm. Ngoại lệ DUY NHẤT: xóa vĩnh viễn cả một tổ chức theo yêu cầu, khi giao dịch
-- đặt cờ cục bộ taxflow.purge_org đúng bằng tổ chức của dòng bị xóa (SET LOCAL – hết hiệu lực khi giao dịch kết thúc).
CREATE OR REPLACE FUNCTION audit_logs_append_only() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_setting('taxflow.purge_org', true) = OLD."organizationId"::text THEN RETURN OLD; END IF;
  END IF;
  RAISE EXCEPTION 'audit_logs là bảng chỉ-ghi-thêm: không được sửa hoặc xóa' USING ERRCODE = 'insufficient_privilege';
END $$ LANGUAGE plpgsql;
