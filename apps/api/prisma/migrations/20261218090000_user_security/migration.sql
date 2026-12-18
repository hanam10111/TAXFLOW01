-- Bảo mật tài khoản: hạn dùng mật khẩu + xác thực 2 bước (TOTP). Chỉ thêm cột, không đổi/xóa dữ liệu cũ.
ALTER TABLE "users" ADD COLUMN "passwordChangedAt" TIMESTAMP(3);
ALTER TABLE "users" ADD COLUMN "totpSecret" TEXT;
ALTER TABLE "users" ADD COLUMN "totpEnabledAt" TIMESTAMP(3);
ALTER TABLE "users" ADD COLUMN "totpLastStep" INTEGER;
ALTER TABLE "users" ADD COLUMN "totpRecovery" JSONB;
