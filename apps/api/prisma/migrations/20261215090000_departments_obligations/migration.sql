-- Đợt 3 (V4): Phòng ban + Nghĩa vụ thuế theo từng doanh nghiệp.
-- CHỈ THÊM: không xóa/đổi kiểu cột hay dữ liệu hiện có. Cột users.department (chuỗi) được giữ nguyên.

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "departmentId" UUID;

-- CreateTable
CREATE TABLE "departments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organizationId" UUID NOT NULL,
    "code" TEXT,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "parentId" UUID,
    "headUserId" UUID,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "departments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tax_obligations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "frequency" TEXT NOT NULL,
    "dueRule" JSONB NOT NULL,
    "legalBasis" TEXT,
    "ruleStatus" TEXT NOT NULL DEFAULT 'DRAFT',
    "confirmedById" UUID,
    "confirmedAt" TIMESTAMP(3),
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "taskTypeId" UUID,
    "notes" TEXT,
    "supersedesId" UUID,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "tax_obligations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "departments_organizationId_parentId_idx" ON "departments"("organizationId", "parentId");

-- CreateIndex
CREATE UNIQUE INDEX "departments_organizationId_id_key" ON "departments"("organizationId", "id");

-- CreateIndex
CREATE INDEX "tax_obligations_organizationId_companyId_kind_idx" ON "tax_obligations"("organizationId", "companyId", "kind");

-- CreateIndex
CREATE INDEX "tax_obligations_organizationId_kind_ruleStatus_idx" ON "tax_obligations"("organizationId", "kind", "ruleStatus");

-- CreateIndex
CREATE UNIQUE INDEX "tax_obligations_organizationId_id_key" ON "tax_obligations"("organizationId", "id");

-- CreateIndex
CREATE INDEX "users_organizationId_departmentId_idx" ON "users"("organizationId", "departmentId");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_organizationId_departmentId_fkey" FOREIGN KEY ("organizationId", "departmentId") REFERENCES "departments"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "departments" ADD CONSTRAINT "departments_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "departments" ADD CONSTRAINT "departments_organizationId_parentId_fkey" FOREIGN KEY ("organizationId", "parentId") REFERENCES "departments"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "departments" ADD CONSTRAINT "departments_organizationId_headUserId_fkey" FOREIGN KEY ("organizationId", "headUserId") REFERENCES "users"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "tax_obligations" ADD CONSTRAINT "tax_obligations_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tax_obligations" ADD CONSTRAINT "tax_obligations_organizationId_companyId_fkey" FOREIGN KEY ("organizationId", "companyId") REFERENCES "companies"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "tax_obligations" ADD CONSTRAINT "tax_obligations_organizationId_taskTypeId_fkey" FOREIGN KEY ("organizationId", "taskTypeId") REFERENCES "task_types"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "tax_obligations" ADD CONSTRAINT "tax_obligations_organizationId_supersedesId_fkey" FOREIGN KEY ("organizationId", "supersedesId") REFERENCES "tax_obligations"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;


-- ─────────────── Ràng buộc bổ sung (Prisma không biểu diễn được) ───────────────
CREATE UNIQUE INDEX departments_org_name_uq ON departments ("organizationId", lower(name)) WHERE "deletedAt" IS NULL;
CREATE UNIQUE INDEX departments_org_code_uq ON departments ("organizationId", lower(code)) WHERE "deletedAt" IS NULL AND code IS NOT NULL;
ALTER TABLE departments ADD CONSTRAINT departments_not_own_parent CHECK ("parentId" IS NULL OR "parentId" <> id);
ALTER TABLE departments ADD CONSTRAINT departments_name_not_blank CHECK (btrim(name) <> '');

ALTER TABLE tax_obligations ADD CONSTRAINT tax_obligations_range CHECK ("effectiveTo" IS NULL OR "effectiveTo" >= "effectiveFrom");
ALTER TABLE tax_obligations ADD CONSTRAINT tax_obligations_kind_valid CHECK (kind IN ('VAT','CIT','PIT','FCT','LICENSE','FS','INVOICE','INSURANCE','OTHER'));
ALTER TABLE tax_obligations ADD CONSTRAINT tax_obligations_freq_valid CHECK (frequency IN ('MONTHLY','QUARTERLY','HALF_YEARLY','YEARLY'));
ALTER TABLE tax_obligations ADD CONSTRAINT tax_obligations_status_valid CHECK ("ruleStatus" IN ('DRAFT','CONFIRMED'));
-- Đã xác nhận ⇔ có người xác nhận + thời điểm + căn cứ pháp lý (không có hạn "theo luật" mà không nêu căn cứ).
ALTER TABLE tax_obligations ADD CONSTRAINT tax_obligations_confirm_consistent CHECK (
  ("ruleStatus" = 'DRAFT') OR ("confirmedById" IS NOT NULL AND "confirmedAt" IS NOT NULL AND "legalBasis" IS NOT NULL AND btrim("legalBasis") <> ''));
ALTER TABLE tax_obligations ADD CONSTRAINT tax_obligations_rule_shape CHECK (
  jsonb_typeof("dueRule") = 'object'
  AND ("dueRule"->>'monthsAfterPeriodEnd') ~ '^[0-9]+$' AND ("dueRule"->>'day') ~ '^[0-9]+$'
  AND ("dueRule"->>'monthsAfterPeriodEnd')::int BETWEEN 0 AND 24 AND ("dueRule"->>'day')::int BETWEEN 1 AND 31);
CREATE UNIQUE INDEX tax_obligations_series_start_uq ON tax_obligations ("organizationId", "companyId", kind, lower(name), "effectiveFrom") WHERE "deletedAt" IS NULL;
CREATE INDEX tax_obligations_active_idx ON tax_obligations ("organizationId", "companyId", "effectiveFrom") WHERE "deletedAt" IS NULL;

-- ─────────────── Chuyển dữ liệu: chuỗi phòng ban cũ → bảng departments (không mất dữ liệu cũ) ───────────────
-- (Viết để chạy lại được an toàn: bỏ qua tên đã có phòng ban tương ứng.)
INSERT INTO departments ("organizationId", name, "updatedAt")
SELECT u."organizationId", MIN(btrim(u.department)), now() FROM users u
WHERE u.department IS NOT NULL AND btrim(u.department) <> ''
  AND NOT EXISTS (SELECT 1 FROM departments d WHERE d."organizationId" = u."organizationId" AND lower(d.name) = lower(btrim(u.department)) AND d."deletedAt" IS NULL)
GROUP BY u."organizationId", lower(btrim(u.department));

UPDATE users u SET "departmentId" = d.id
FROM departments d
WHERE d."organizationId" = u."organizationId" AND lower(d.name) = lower(btrim(u.department)) AND d."deletedAt" IS NULL
  AND u.department IS NOT NULL AND btrim(u.department) <> '';

-- ─────────────── Quyền mới cho MỌI tổ chức đã có (tổ chức tạo sau nhận qua SYSTEM_ROLES). Idempotent. ───────────────
INSERT INTO permissions (key, module, action, description) VALUES
  ('department:view', 'department', 'view', 'Xem phòng ban'),
  ('department:manage', 'department', 'manage', 'Quản lý phòng ban'),
  ('obligation:view', 'obligation', 'view', 'Xem nghĩa vụ thuế của doanh nghiệp'),
  ('obligation:manage', 'obligation', 'manage', 'Quản lý / xác nhận nghĩa vụ thuế của doanh nghiệp')
ON CONFLICT (key) DO NOTHING;

INSERT INTO role_permissions ("roleId", "permissionId")
SELECT r.id, p.id FROM roles r JOIN permissions p ON (
     (p.key = 'department:view'     AND r.key IN ('SUPER_ADMIN','ADMIN','CHIEF_ACCOUNTANT','MANAGER','REVIEWER','STAFF'))
  OR (p.key = 'department:manage'   AND r.key IN ('SUPER_ADMIN','ADMIN'))
  OR (p.key = 'obligation:view'     AND r.key IN ('SUPER_ADMIN','ADMIN','CHIEF_ACCOUNTANT','MANAGER','REVIEWER','STAFF'))
  OR (p.key = 'obligation:manage'   AND r.key IN ('SUPER_ADMIN','ADMIN','CHIEF_ACCOUNTANT','MANAGER')))
WHERE r."isSystem" = true
ON CONFLICT DO NOTHING;
