-- CreateTable
CREATE TABLE "tool_jobs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organizationId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "mode" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "fileCount" INTEGER NOT NULL DEFAULT 0,
    "inputBytes" BIGINT NOT NULL DEFAULT 0,
    "options" JSONB,
    "message" TEXT,
    "error" TEXT,
    "resultName" TEXT,
    "resultSize" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),

    CONSTRAINT "tool_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "tool_jobs_organizationId_createdAt_idx" ON "tool_jobs"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "tool_jobs_userId_createdAt_idx" ON "tool_jobs"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "tool_jobs" ADD CONSTRAINT "tool_jobs_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tool_jobs" ADD CONSTRAINT "tool_jobs_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Quyền mới "tool:use" cho mục Công cụ: thêm vào danh mục và cấp cho các vai trò hệ thống của MỌI tổ chức đã có
-- (tổ chức tạo sau này nhận quyền qua SYSTEM_ROLES trong packages/shared). Idempotent.
INSERT INTO permissions (key, module, action, description)
VALUES ('tool:use', 'tool', 'use', 'Dùng công cụ nghiệp vụ (tờ khai hải quan, hóa đơn nước ngoài, tỷ giá, TaxAI)')
ON CONFLICT (key) DO NOTHING;

INSERT INTO role_permissions ("roleId", "permissionId")
SELECT r.id, p.id FROM roles r CROSS JOIN permissions p
WHERE p.key = 'tool:use' AND r."isSystem" = true
  AND r.key IN ('SUPER_ADMIN', 'ADMIN', 'CHIEF_ACCOUNTANT', 'MANAGER', 'REVIEWER', 'STAFF')
ON CONFLICT DO NOTHING;
