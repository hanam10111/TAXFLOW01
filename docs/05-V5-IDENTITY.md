# V5 – Phase 1–2: Danh tính, tổ chức và vòng đời tài khoản

> Phạm vi của đợt này: tách **nền tảng** (chủ sản phẩm) khỏi **tổ chức** (văn phòng kế toán), cho phép một người thuộc nhiều tổ chức, và hoàn thiện vòng đời tài khoản (mời, xác thực, quên mật khẩu, thu hồi phiên) mà không phá dữ liệu cũ.

## 1. Mô hình dữ liệu

```
Organization (status ACTIVE|SUSPENDED, suspendedAt/Reason)
  └─ User (một dòng = một tài khoản trong MỘT tổ chức; email duy nhất theo [organizationId,email])
       ├─ status: ACTIVE | LOCKED | INVITED
       ├─ emailVerifiedAt (null = chưa xác thực; dữ liệu cũ được điền khi migrate)
       └─ AuthToken (purpose EMAIL_VERIFY|PASSWORD_RESET|INVITE; tokenHash SHA-256; expiresAt; usedAt)

PlatformAdmin (bảng riêng, không thuộc tổ chức nào)   PlatformAuditLog (nhật ký riêng của nền tảng)
```

**Quyết định thiết kế (nêu rõ để không hiểu nhầm):** không tách `Identity` + `Membership` đầy đủ. Mỗi tổ chức giữ **một tài khoản độc lập** (mật khẩu, 2FA, phiên riêng) và cùng một email có thể xuất hiện ở nhiều tổ chức. Lý do: giữ nguyên toàn bộ khóa ngoại/quyền/kiểm toán hiện có (rủi ro thấp nhất cho dữ liệu thật). Hệ quả: chưa có "chuyển tổ chức" không cần đăng nhập lại và chưa có SSO một mật khẩu cho mọi tổ chức → nhãn **PARTIAL**.

## 2. Luồng

- **Đăng nhập:** tìm mọi dòng theo email → kiểm tra mật khẩu từng dòng → lọc tổ chức ACTIVE → 1 kết quả: cấp token; nhiều: trả danh sách tổ chức để chọn rồi gọi lại kèm `organizationId`.
- **Token một lần:** token ngẫu nhiên 256 bit gửi qua email; DB chỉ lưu SHA-256; dùng bằng `updateMany` có điều kiện (nguyên tử, không dùng lại được kể cả gọi song song); phát token mới vô hiệu token cũ cùng mục đích; hạn mức ≤ 3 email/giờ/tài khoản (xếp hàng theo tài khoản để không vượt hạn mức khi gọi dồn).
- **Đặt lại mật khẩu:** đổi mật khẩu + thu hồi **mọi phiên** + mở khóa + ghi nhật ký. Tài khoản bị quản trị khóa không nhận được email.
- **Mời:** tạo `User(INVITED)` với mật khẩu ngẫu nhiên không ai biết → token INVITE → người được mời đặt mật khẩu → `ACTIVE`. Thu hồi = xóa mềm và giải phóng email.
- **Tạm ngưng tổ chức:** `UserContextService` trả về null khi tổ chức không ACTIVE → mọi token đang dùng bị 401 ngay; đăng nhập trả `ORG_SUSPENDED`; scheduler bỏ qua tổ chức đó.
- **Nền tảng:** JWT ký bằng khóa dẫn xuất riêng (`HMAC(JWT_SECRET,'taxflow-platform-admin-v1')`), `aud=platform`; token tổ chức không dùng được ở `/platform-admin/*` và ngược lại.

## 3. Di chuyển dữ liệu (migration) và hoàn tác

- Tệp: `apps/api/prisma/migrations/20261220090000_v5_identity_platform/migration.sql` – **chỉ thêm**: thêm giá trị enum, thêm cột/bảng, thay ràng buộc duy nhất `users_email_key` bằng `[organizationId,email]` (nới lỏng, không làm mất dòng nào), điền `emailVerifiedAt` cho tài khoản cũ.
- Đã thử: sao lưu `pg_dump -Fc` DB mẫu trước khi áp dụng; áp dụng trên bản sao khôi phục (24 tài khoản, 22 chưa xóa đều có `emailVerifiedAt`); `prisma migrate diff` → không lệch giữa schema và DB.
- **Hoàn tác:** khôi phục từ bản sao lưu trước khi nâng cấp (xem `HUONG-DAN-SAO-LUU-KHOI-PHUC.md`). Không có migration "down" tự động vì đã có thể có email trùng giữa tổ chức sau khi sử dụng tính năng mới – quay lại ràng buộc duy nhất toàn cục sẽ cần xử lý tay các email trùng.

## 4. Bảo mật đã áp dụng / chưa áp dụng

| Hạng mục | Trạng thái |
|---|---|
| Phản hồi quên mật khẩu/gửi lại xác thực không lộ email tồn tại | Có (test) |
| Token chỉ lưu băm, một lần, hết hạn, đúng mục đích | Có (test) |
| Thu hồi phiên khi đặt lại mật khẩu/đăng xuất tất cả/khóa/đổi vai trò | Có (test) |
| Giới hạn tần suất các endpoint công khai | Có (Throttle riêng từng endpoint) |
| Khóa tài khoản sau 5 lần sai (tổ chức & nền tảng) | Có (test) |
| 2FA cho quản trị nền tảng (chống phát lại mã), bắt buộc ở production | Có (test) |
| Quản trị nền tảng không đọc được dữ liệu nghiệp vụ | Có – không có endpoint; test xác nhận token nền tảng bị từ chối ở API tổ chức |
| **Postgres Row-Level Security** | **Chưa làm** – cách ly hiện dựa vào ràng buộc ứng dụng (mọi truy vấn lọc `organizationId` + khóa ngoại kép + quét tự động `tenant-sweep.spec.ts`) |
| **TaxAI (SQLite) không có khái niệm tổ chức** | **Chưa làm** – chỉ nên bật TaxAI cho một tổ chức cho tới khi chuyển CSDL |
| Cấp quyền hỗ trợ có thời hạn cho nhân viên nền tảng | Chưa làm (hiện hoàn toàn không có đường truy cập dữ liệu khách hàng) |
| Giao diện web cho quản trị nền tảng | Chưa làm (API + CLI) |
