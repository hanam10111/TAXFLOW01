-- V5: quyền riêng từng tài khoản (cộng/trừ lên quyền của vai trò). Chỉ thêm bảng mới, không đụng dữ liệu cũ.
CREATE TABLE "user_permission_overrides" (
    "userId" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "permissionKey" TEXT NOT NULL,
    "effect" TEXT NOT NULL,
    "note" TEXT,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_permission_overrides_pkey" PRIMARY KEY ("userId","permissionKey"),
    CONSTRAINT "user_permission_overrides_effect_check" CHECK ("effect" IN ('GRANT','DENY'))
);

CREATE INDEX "user_permission_overrides_organizationId_idx" ON "user_permission_overrides"("organizationId");

ALTER TABLE "user_permission_overrides" ADD CONSTRAINT "user_permission_overrides_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
