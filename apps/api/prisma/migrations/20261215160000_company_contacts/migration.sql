-- Đợt 4: người liên hệ của doanh nghiệp. Chỉ thêm bảng mới, không đụng dữ liệu cũ.
CREATE TABLE "company_contacts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "fullName" TEXT NOT NULL,
    "position" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    CONSTRAINT "company_contacts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "company_contacts_organizationId_id_key" ON "company_contacts"("organizationId", "id");
CREATE INDEX "company_contacts_organizationId_companyId_deletedAt_idx" ON "company_contacts"("organizationId", "companyId", "deletedAt");
ALTER TABLE "company_contacts" ADD CONSTRAINT "company_contacts_organizationId_companyId_fkey" FOREIGN KEY ("organizationId", "companyId") REFERENCES "companies"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
