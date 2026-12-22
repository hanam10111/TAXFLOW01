-- V5 Phase 12: ghi nhận phiên bản điều khoản khi tổ chức tự đăng ký (chỉ thêm cột, không đụng dữ liệu cũ)
ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "termsVersion" TEXT;
ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "termsAcceptedAt" TIMESTAMP(3);
