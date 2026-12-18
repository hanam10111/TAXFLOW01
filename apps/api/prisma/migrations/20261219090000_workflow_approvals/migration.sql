-- Đợt 9: nguyên tắc 4 mắt + hạn xử lý theo workflow, ủy quyền kiểm tra/phê duyệt. Chỉ thêm cột/bảng, không đổi hay xóa dữ liệu cũ.
ALTER TABLE "workflows" ADD COLUMN "separateDuties" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "workflows" ADD COLUMN "slaHours" INTEGER;

CREATE TABLE "approval_delegations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organizationId" UUID NOT NULL,
    "fromUserId" UUID NOT NULL,
    "toUserId" UUID NOT NULL,
    "scope" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "reason" TEXT,
    "createdById" UUID NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "approval_delegations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "approval_delegations_scope_chk" CHECK ("scope" IN ('REVIEW','APPROVE','BOTH')),
    CONSTRAINT "approval_delegations_dates_chk" CHECK ("endDate" >= "startDate"),
    CONSTRAINT "approval_delegations_self_chk" CHECK ("fromUserId" <> "toUserId")
);
CREATE INDEX "approval_delegations_organizationId_toUserId_startDate_endD_idx" ON "approval_delegations"("organizationId", "toUserId", "startDate", "endDate");
CREATE INDEX "approval_delegations_organizationId_fromUserId_idx" ON "approval_delegations"("organizationId", "fromUserId");
ALTER TABLE "approval_delegations" ADD CONSTRAINT "approval_delegations_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "approval_delegations" ADD CONSTRAINT "approval_delegations_organizationId_fromUserId_fkey" FOREIGN KEY ("organizationId", "fromUserId") REFERENCES "users"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "approval_delegations" ADD CONSTRAINT "approval_delegations_organizationId_toUserId_fkey" FOREIGN KEY ("organizationId", "toUserId") REFERENCES "users"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
