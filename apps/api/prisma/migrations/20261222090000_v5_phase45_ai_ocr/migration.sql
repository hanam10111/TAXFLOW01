-- V5 Phase 4–5: AI/OCR có kiểm soát (ai_jobs, ai_results, ocr_results). CHỈ THÊM bảng mới, không đụng dữ liệu cũ.
-- CreateTable
CREATE TABLE "ai_jobs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organizationId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "documentId" UUID,
    "documentVersion" INTEGER,
    "companyId" UUID,
    "periodId" UUID,
    "taskId" UUID,
    "inputName" TEXT NOT NULL,
    "inputBytes" INTEGER NOT NULL,
    "inputSha256" TEXT NOT NULL,
    "engineVersion" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "retryOfId" UUID,
    "error" TEXT,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "ai_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_results" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organizationId" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "confidence" DOUBLE PRECISION,
    "fieldsToCheck" JSONB NOT NULL DEFAULT '[]',
    "warnings" JSONB NOT NULL DEFAULT '[]',
    "reviewStatus" TEXT NOT NULL DEFAULT 'PENDING',
    "finalData" JSONB,
    "reviewedById" UUID,
    "reviewedAt" TIMESTAMP(3),
    "reviewNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_results_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ocr_results" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organizationId" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "documentId" UUID,
    "engine" TEXT NOT NULL,
    "pageCount" INTEGER NOT NULL,
    "avgConfidence" DOUBLE PRECISION,
    "text" TEXT NOT NULL,
    "textSha256" TEXT NOT NULL,
    "pages" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ocr_results_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ai_jobs_organizationId_status_createdAt_idx" ON "ai_jobs"("organizationId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "ai_jobs_organizationId_documentId_idx" ON "ai_jobs"("organizationId", "documentId");

-- CreateIndex
CREATE INDEX "ai_jobs_organizationId_createdAt_idx" ON "ai_jobs"("organizationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ai_jobs_organizationId_id_key" ON "ai_jobs"("organizationId", "id");

-- CreateIndex
CREATE INDEX "ai_results_organizationId_reviewStatus_createdAt_idx" ON "ai_results"("organizationId", "reviewStatus", "createdAt");

-- CreateIndex
CREATE INDEX "ai_results_organizationId_jobId_idx" ON "ai_results"("organizationId", "jobId");

-- CreateIndex
CREATE UNIQUE INDEX "ai_results_organizationId_id_key" ON "ai_results"("organizationId", "id");

-- CreateIndex
CREATE INDEX "ocr_results_organizationId_documentId_idx" ON "ocr_results"("organizationId", "documentId");

-- CreateIndex
CREATE UNIQUE INDEX "ocr_results_organizationId_jobId_key" ON "ocr_results"("organizationId", "jobId");

-- AddForeignKey
ALTER TABLE "ai_jobs" ADD CONSTRAINT "ai_jobs_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_jobs" ADD CONSTRAINT "ai_jobs_organizationId_documentId_fkey" FOREIGN KEY ("organizationId", "documentId") REFERENCES "documents"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ai_results" ADD CONSTRAINT "ai_results_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_results" ADD CONSTRAINT "ai_results_organizationId_jobId_fkey" FOREIGN KEY ("organizationId", "jobId") REFERENCES "ai_jobs"("organizationId", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ocr_results" ADD CONSTRAINT "ocr_results_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ocr_results" ADD CONSTRAINT "ocr_results_organizationId_jobId_fkey" FOREIGN KEY ("organizationId", "jobId") REFERENCES "ai_jobs"("organizationId", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ocr_results" ADD CONSTRAINT "ocr_results_organizationId_documentId_fkey" FOREIGN KEY ("organizationId", "documentId") REFERENCES "documents"("organizationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

