-- Bộ lọc đã lưu có thể CHIA SẺ cho cả tổ chức (chỉ người tạo sửa/xóa). Chỉ thêm cột + chỉ mục; dữ liệu cũ mặc định không chia sẻ.
ALTER TABLE "saved_views" ADD COLUMN IF NOT EXISTS "isShared" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS "saved_views_organizationId_module_isShared_idx" ON "saved_views" ("organizationId", "module") WHERE "isShared";
