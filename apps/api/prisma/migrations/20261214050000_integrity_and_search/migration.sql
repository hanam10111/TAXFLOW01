-- Extensions & Vietnamese-insensitive search -------------------------------------------------
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;

CREATE OR REPLACE FUNCTION immutable_unaccent(text) RETURNS text
  AS $$ SELECT public.unaccent('public.unaccent'::regdictionary, $1) $$
  LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT;

CREATE INDEX companies_search_trgm ON companies
  USING gin (immutable_unaccent(lower(name || ' ' || code || ' ' || "taxCode")) gin_trgm_ops) WHERE "deletedAt" IS NULL;
CREATE INDEX tasks_search_trgm ON tasks
  USING gin (immutable_unaccent(lower(title || ' ' || code)) gin_trgm_ops) WHERE "deletedAt" IS NULL;
CREATE INDEX documents_search_trgm ON documents
  USING gin (immutable_unaccent(lower(name)) gin_trgm_ops) WHERE "deletedAt" IS NULL;
CREATE INDEX users_search_trgm ON users
  USING gin (immutable_unaccent(lower("fullName" || ' ' || email)) gin_trgm_ops) WHERE "deletedAt" IS NULL;

-- Partial unique indexes ---------------------------------------------------------------------
-- MST là duy nhất trong một tổ chức (bỏ qua bản ghi đã xóa mềm).
CREATE UNIQUE INDEX companies_org_taxcode_active_uq ON companies ("organizationId", "taxCode") WHERE "deletedAt" IS NULL;
-- Template sinh việc phải idempotent: 1 template + 1 công ty + 1 kỳ = tối đa 1 task.
CREATE UNIQUE INDEX tasks_template_company_period_uq ON tasks ("organizationId", "templateId", "companyId", "periodId")
  WHERE "templateId" IS NOT NULL AND "deletedAt" IS NULL;
-- Quét việc quá hạn/sắp hạn: chỉ index các việc còn mở.
CREATE INDEX tasks_open_deadline_idx ON tasks ("organizationId", deadline)
  WHERE "deletedAt" IS NULL AND status NOT IN ('COMPLETED','LOCKED','CANCELLED');
CREATE INDEX tasks_trash_idx ON tasks ("organizationId", "deletedAt") WHERE "deletedAt" IS NOT NULL;

-- CHECK constraints --------------------------------------------------------------------------
ALTER TABLE tasks ADD CONSTRAINT tasks_deadline_after_assigned CHECK (deadline >= "assignedDate");
ALTER TABLE tasks ADD CONSTRAINT tasks_progress_range CHECK (progress BETWEEN 0 AND 100);
ALTER TABLE tax_periods ADD CONSTRAINT tax_periods_range CHECK ("endDate" >= "startDate");
ALTER TABLE companies ADD CONSTRAINT companies_service_range CHECK ("serviceEndDate" IS NULL OR "serviceStartDate" IS NULL OR "serviceEndDate" >= "serviceStartDate");
ALTER TABLE document_versions ADD CONSTRAINT document_versions_positive CHECK (version >= 1 AND size >= 0);
-- Tài liệu đã xác nhận bắt buộc có công ty + loại. Chưa chắc chắn → NEEDS_CONFIRMATION (được phép thiếu).
ALTER TABLE documents ADD CONSTRAINT documents_confirmed_complete
  CHECK (status <> 'CONFIRMED' OR ("companyId" IS NOT NULL AND "categoryId" IS NOT NULL));
ALTER TABLE users ADD CONSTRAINT users_client_requires_company CHECK ("userType" <> 'CLIENT' OR "clientCompanyId" IS NOT NULL);
ALTER TABLE workflow_steps ADD CONSTRAINT workflow_steps_not_self CHECK ("fromStatus" <> "toStatus");

-- Tài liệu thuộc loại bắt buộc có kỳ thì phải có kỳ ----------------------------------------
CREATE OR REPLACE FUNCTION documents_require_period() RETURNS trigger AS $$
DECLARE req boolean;
BEGIN
  IF NEW.status = 'CONFIRMED' AND NEW."categoryId" IS NOT NULL AND NEW."deletedAt" IS NULL THEN
    SELECT "requiresPeriod" INTO req FROM document_categories WHERE id = NEW."categoryId";
    IF req AND NEW."periodId" IS NULL THEN
      RAISE EXCEPTION 'Tài liệu thuộc loại bắt buộc có kỳ phải có kỳ kê khai' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER documents_require_period_trg BEFORE INSERT OR UPDATE ON documents
  FOR EACH ROW EXECUTE FUNCTION documents_require_period();

-- Audit log append-only ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION audit_logs_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs là bảng chỉ-ghi-thêm: không được sửa hoặc xóa' USING ERRCODE = 'insufficient_privilege';
END $$ LANGUAGE plpgsql;
CREATE TRIGGER audit_logs_no_change BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_logs_append_only();
CREATE TRIGGER audit_logs_no_truncate BEFORE TRUNCATE ON audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_append_only();
