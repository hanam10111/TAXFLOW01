-- V5 Phase 6–7: thuê bao SaaS (gói, hạn mức, hóa đơn) + hỗ trợ khách hàng (ticket, kho kiến thức). CHỈ THÊM bảng/dòng mới; tổ chức hiện có KHÔNG bị gán thuê bao (= không giới hạn).
-- CreateTable
CREATE TABLE "plans" (
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "priceMonthly" INTEGER NOT NULL DEFAULT 0,
    "priceYearly" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'VND',
    "trialDays" INTEGER NOT NULL DEFAULT 0,
    "limits" JSONB NOT NULL DEFAULT '{}',
    "features" JSONB NOT NULL DEFAULT '[]',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isPublic" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "plans_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "subscriptions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organizationId" UUID NOT NULL,
    "planKey" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'TRIALING',
    "billingCycle" TEXT NOT NULL DEFAULT 'MONTHLY',
    "trialEndsAt" TIMESTAMP(3),
    "currentPeriodStart" TIMESTAMP(3),
    "currentPeriodEnd" TIMESTAMP(3),
    "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_invoices" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organizationId" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "planKey" TEXT NOT NULL,
    "billingCycle" TEXT NOT NULL,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'VND',
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "dueDate" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "method" TEXT,
    "reference" TEXT,
    "note" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "billing_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_tickets" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organizationId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'OTHER',
    "priority" TEXT NOT NULL DEFAULT 'NORMAL',
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "requesterId" UUID NOT NULL,
    "assigneeId" UUID,
    "companyId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "resolvedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),

    CONSTRAINT "support_tickets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ticket_comments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organizationId" UUID NOT NULL,
    "ticketId" UUID NOT NULL,
    "authorType" TEXT NOT NULL DEFAULT 'USER',
    "authorId" TEXT,
    "authorName" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "internal" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ticket_comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kb_articles" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organizationId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'Chung',
    "body" TEXT NOT NULL,
    "published" BOOLEAN NOT NULL DEFAULT false,
    "createdById" UUID NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "kb_articles_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_organizationId_key" ON "subscriptions"("organizationId");

-- CreateIndex
CREATE INDEX "subscriptions_status_currentPeriodEnd_idx" ON "subscriptions"("status", "currentPeriodEnd");

-- CreateIndex
CREATE INDEX "billing_invoices_organizationId_createdAt_idx" ON "billing_invoices"("organizationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "billing_invoices_organizationId_number_key" ON "billing_invoices"("organizationId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "billing_invoices_organizationId_id_key" ON "billing_invoices"("organizationId", "id");

-- CreateIndex
CREATE INDEX "support_tickets_organizationId_status_updatedAt_idx" ON "support_tickets"("organizationId", "status", "updatedAt");

-- CreateIndex
CREATE INDEX "support_tickets_organizationId_requesterId_idx" ON "support_tickets"("organizationId", "requesterId");

-- CreateIndex
CREATE UNIQUE INDEX "support_tickets_organizationId_id_key" ON "support_tickets"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "support_tickets_organizationId_code_key" ON "support_tickets"("organizationId", "code");

-- CreateIndex
CREATE INDEX "ticket_comments_organizationId_ticketId_createdAt_idx" ON "ticket_comments"("organizationId", "ticketId", "createdAt");

-- CreateIndex
CREATE INDEX "kb_articles_organizationId_published_category_idx" ON "kb_articles"("organizationId", "published", "category");

-- CreateIndex
CREATE UNIQUE INDEX "kb_articles_organizationId_id_key" ON "kb_articles"("organizationId", "id");

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_planKey_fkey" FOREIGN KEY ("planKey") REFERENCES "plans"("key") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_invoices" ADD CONSTRAINT "billing_invoices_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ticket_comments" ADD CONSTRAINT "ticket_comments_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ticket_comments" ADD CONSTRAINT "ticket_comments_organizationId_ticketId_fkey" FOREIGN KEY ("organizationId", "ticketId") REFERENCES "support_tickets"("organizationId", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "kb_articles" ADD CONSTRAINT "kb_articles_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Ràng buộc giá trị
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_status_check" CHECK ("status" IN ('TRIALING','ACTIVE','PAST_DUE','CANCELLED','EXPIRED'));
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_cycle_check" CHECK ("billingCycle" IN ('MONTHLY','YEARLY'));
ALTER TABLE "billing_invoices" ADD CONSTRAINT "billing_invoices_status_check" CHECK ("status" IN ('OPEN','PAID','VOID'));
ALTER TABLE "billing_invoices" ADD CONSTRAINT "billing_invoices_amount_check" CHECK ("amount" >= 0);
ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_status_check" CHECK ("status" IN ('OPEN','PENDING','RESOLVED','CLOSED'));
ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_priority_check" CHECK ("priority" IN ('LOW','NORMAL','HIGH','URGENT'));

-- Gói mặc định (giá mẫu – chủ nền tảng chỉnh qua API quản trị nền tảng). null = không giới hạn.
INSERT INTO "plans" ("key","name","description","priceMonthly","priceYearly","trialDays","limits","features","sortOrder","updatedAt") VALUES
 ('trial','Dùng thử','Dùng thử đầy đủ chức năng, có giới hạn quy mô',0,0,14,'{"maxUsers":5,"maxCompanies":10,"maxStorageMb":1024,"monthlyAiJobs":50}','["Toàn bộ chức năng cốt lõi","Hỗ trợ qua phiếu"]',0,CURRENT_TIMESTAMP),
 ('starter','Khởi đầu','Văn phòng kế toán nhỏ',490000,4900000,0,'{"maxUsers":10,"maxCompanies":30,"maxStorageMb":5120,"monthlyAiJobs":300}','["Toàn bộ chức năng cốt lõi","Hỗ trợ qua phiếu"]',1,CURRENT_TIMESTAMP),
 ('pro','Chuyên nghiệp','Công ty dịch vụ kế toán vừa',1490000,14900000,0,'{"maxUsers":50,"maxCompanies":200,"maxStorageMb":51200,"monthlyAiJobs":3000}','["Toàn bộ chức năng cốt lõi","AI/OCR hạn mức cao","Hỗ trợ ưu tiên"]',2,CURRENT_TIMESTAMP),
 ('enterprise','Doanh nghiệp','Quy mô lớn, hạn mức theo thỏa thuận',4990000,49900000,0,'{"maxUsers":null,"maxCompanies":null,"maxStorageMb":null,"monthlyAiJobs":null}','["Không giới hạn người dùng / doanh nghiệp","Hỗ trợ riêng"]',3,CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;

-- Quyền mới; cấp cho Super Admin / Admin của các tổ chức đã có (tổ chức mới nhận qua SYSTEM_ROLES). Idempotent.
INSERT INTO permissions (key, module, action, description) VALUES
  ('billing:view', 'billing', 'view', 'Xem gói dịch vụ, mức sử dụng và hóa đơn'),
  ('billing:manage', 'billing', 'manage', 'Yêu cầu đổi gói / hủy gia hạn'),
  ('support:manage', 'support', 'manage', 'Xử lý phiếu hỗ trợ của cả tổ chức'),
  ('kb:manage', 'kb', 'manage', 'Quản lý kho kiến thức (hướng dẫn nội bộ)')
ON CONFLICT (key) DO NOTHING;
INSERT INTO role_permissions ("roleId", "permissionId")
SELECT r.id, p.id FROM roles r JOIN permissions p ON (p.key IN ('billing:view','billing:manage','support:manage','kb:manage') AND r.key IN ('SUPER_ADMIN','ADMIN'))
WHERE r."isSystem" = true
ON CONFLICT DO NOTHING;
