-- V5 Phase 3: chi nhánh doanh nghiệp + căn cứ pháp lý cho mốc hạn. Chỉ THÊM cột/bảng nullable, không đổi/xóa dữ liệu hiện có.
-- AlterTable
ALTER TABLE "deadlines" ADD COLUMN     "legalBasis" TEXT,
ADD COLUMN     "legalSourceUrl" TEXT,
ADD COLUMN     "sourceVerifiedAt" TIMESTAMP(3),
ADD COLUMN     "sourceVerifiedById" UUID;

-- CreateTable
CREATE TABLE "company_branches" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'BRANCH',
    "taxCode" TEXT,
    "address" TEXT,
    "province" TEXT,
    "managerName" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "openedAt" DATE,
    "closedAt" DATE,
    "notes" TEXT,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "company_branches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "company_branches_organizationId_companyId_deletedAt_idx" ON "company_branches"("organizationId", "companyId", "deletedAt");

-- CreateIndex
CREATE INDEX "company_branches_organizationId_taxCode_idx" ON "company_branches"("organizationId", "taxCode");

-- CreateIndex
CREATE UNIQUE INDEX "company_branches_organizationId_id_key" ON "company_branches"("organizationId", "id");

-- AddForeignKey
ALTER TABLE "company_branches" ADD CONSTRAINT "company_branches_organizationId_companyId_fkey" FOREIGN KEY ("organizationId", "companyId") REFERENCES "companies"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

