-- Đợt 7: liên kết công việc với nghĩa vụ thuế đã xác nhận (tạo việc từ nghĩa vụ).
-- Chỉ THÊM cột/khóa/chỉ mục; không đổi hay xóa dữ liệu hiện có (cột mới cho phép NULL).
ALTER TABLE "tasks" ADD COLUMN "obligationId" UUID;
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_organizationId_obligationId_fkey" FOREIGN KEY ("organizationId", "obligationId") REFERENCES "tax_obligations"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
-- Mỗi (nghĩa vụ, kỳ) chỉ có tối đa MỘT công việc còn hiệu lực: chống tạo trùng khi hai người cùng bấm "Tạo việc".
CREATE UNIQUE INDEX tasks_obligation_period_uq ON "tasks" ("organizationId", "obligationId", "periodId") WHERE "deletedAt" IS NULL AND "obligationId" IS NOT NULL;
CREATE INDEX tasks_obligation_idx ON "tasks" ("organizationId", "obligationId") WHERE "obligationId" IS NOT NULL;
