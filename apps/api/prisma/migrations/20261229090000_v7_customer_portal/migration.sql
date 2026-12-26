-- Cổng khách hàng (V7). Chỉ THÊM cột/bảng/chỉ mục, không đổi dữ liệu hiện có.
ALTER TABLE "documents" ADD COLUMN "clientSharedAt" TIMESTAMP(3);

CREATE UNIQUE INDEX "client_requests_organizationId_id_key" ON "client_requests"("organizationId", "id");

CREATE TABLE "client_request_messages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organizationId" UUID NOT NULL,
    "requestId" UUID NOT NULL,
    "authorId" UUID NOT NULL,
    "authorName" TEXT NOT NULL,
    "fromClient" BOOLEAN NOT NULL DEFAULT false,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "client_request_messages_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "client_request_messages_organizationId_requestId_createdAt_idx" ON "client_request_messages"("organizationId", "requestId", "createdAt");

ALTER TABLE "client_request_messages" ADD CONSTRAINT "client_request_messages_organizationId_requestId_fkey" FOREIGN KEY ("organizationId", "requestId") REFERENCES "client_requests"("organizationId", "id") ON DELETE CASCADE ON UPDATE NO ACTION;
