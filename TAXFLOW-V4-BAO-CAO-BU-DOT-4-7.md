# TaxFlow V4 – Báo cáo BÙ các phần chưa làm / còn giới hạn của Đợt 4–7

Ngày: 16/12/2026. Làm trên nền Đợt 7 (commit `415aa75`). Đây là phần "hoàn thành mọi giới hạn của các đợt trước" trước khi sang Đợt 8.

## 1. Đã bù được những gì

### Đợt 7 – Kỳ thuế & nghĩa vụ
| Giới hạn cũ | Đã làm |
|---|---|
| Hạn việc lệch hạn theo quy tắc chỉ được cảnh báo, phải sửa tay từng việc | `POST /obligations/sync-deadlines` (quyền `obligation:manage` + `task:assign`): xem trước, rồi cập nhật hạn việc **đang mở** theo quy tắc **đã xác nhận**; bỏ qua việc đã xong, kỳ đã đóng, DN đang khóa, quy tắc nháp; ghi lý do vào lịch sử việc. Nút **Đồng bộ hạn (n)** ở trang *Nghĩa vụ theo kỳ*. |
| Tạo việc tối đa 500/lần, người dùng phải bấm lại | Hộp thoại tạo việc chạy **nhiều lượt liên tiếp** có thanh tiến độ và nút Dừng (đồng bộ hạn cũng vậy). |
| Chưa có cái nhìn "DN × kỳ" | `GET /obligations/matrix` + tab **Ma trận cả năm**: mỗi ô = xong/tổng, cảnh báo quá hạn / thiếu việc / chưa tạo được; theo phạm vi dữ liệu của người xem. |
| Đóng/mở từng kỳ một | `POST /tax-periods/close-year` / `open-year` có xem trước; chỉ đóng kỳ **không còn việc mở**, liệt kê kỳ bị chặn kèm số việc. Nút **Đóng cả năm / Mở lại cả năm** ở Cài đặt → Kỳ kê khai. |
| Không nhập nghĩa vụ từ Excel | Trang Import có thêm thực thể **Nghĩa vụ thuế** (tạo ở trạng thái *nháp*, cần người có quyền xác nhận; bỏ qua dòng trùng). |

### Đợt 5 – Nhân viên & bảo mật
| Giới hạn cũ | Đã làm |
|---|---|
| Không nhập nhân viên từ Excel | Import thực thể **Nhân viên** (vai trò theo tên/khóa, bỏ qua email đã có). Mật khẩu tạm chỉ trả về **một lần** trong kết quả (có nút tải CSV), **không** lưu vào nhật ký hay lịch sử import; người dùng bắt buộc đổi mật khẩu ở lần đăng nhập đầu. |
| Không có hết hạn mật khẩu | Cài đặt `security.passwordMaxAgeDays` (0 = tắt; nếu bật phải ≥ 14 ngày). Quá hạn → bị buộc đổi mật khẩu khi đăng nhập. |
| Không có xác thực hai bước | **2FA TOTP** (RFC 6238, tương thích Google/Microsoft Authenticator…): QR, 10 mã khôi phục dùng một lần (chỉ hiện một lần), chống dùng lại mã, mã sai tính vào cơ chế khóa tạm, bí mật TOTP lưu **mã hóa AES-256-GCM**. Quản trị viên có thể **gỡ 2FA** của nhân viên; tổ chức có thể **bắt buộc 2FA** (chỉ bật được khi chính người bật đã có 2FA). |
| (Phát hiện khi làm) Ép đổi mật khẩu chỉ được kiểm tra ở giao diện | Nay **máy chủ chặn** mọi API khác (403 `PASSWORD_CHANGE_REQUIRED` / `TWO_FACTOR_SETUP_REQUIRED`) cho tới khi người dùng đổi mật khẩu / bật 2FA. |
| Phiên đăng nhập không có giờ bắt đầu / hoạt động gần nhất | Có hai cột đó ở Cài đặt → Tài khoản và tab Bảo mật của hồ sơ nhân viên. |
| Sửa hồ sơ nhân viên phải ra danh sách | Nút **Sửa hồ sơ** ngay trong trang hồ sơ. |

### Đợt 4 – Doanh nghiệp
| Giới hạn cũ | Đã làm |
|---|---|
| Phát hiện MST trùng nhưng không gộp được | `POST /companies/merge`: chuyển việc, tài liệu, bình luận, mốc hạn, nghĩa vụ, liên hệ, yêu cầu khách, người phụ trách, tag, nhóm, mẫu việc sang bản giữ lại; bản trùng vào **thùng rác** (không xóa vĩnh viễn); **xem trước** + các điều kiện chặn (khác MST, đang khóa, nghĩa vụ trùng thời gian hiệu lực); một giao dịch; ghi nhật ký. Nút **MST trùng** trên trang Doanh nghiệp. |
| Chỉ xuất/nhập DN | Import + **Xuất liên hệ** (`GET /companies/contacts/export`) và import **Người liên hệ**. |
| Tag trong file import chưa có thì báo lỗi | Tùy chọn "tự tạo tag còn thiếu" (`?createTags=true`) – mặc định vẫn là lỗi, để không sinh tag rác ngoài ý muốn. |

### Đợt 6 – Công việc
| Giới hạn cũ | Đã làm |
|---|---|
| Hàng loạt tối đa 2.000 việc, chạy đồng bộ | **Chạy nền** tới 10.000 việc: thanh tiến độ, nút Dừng, kết quả từng việc lỗi; mỗi người một thao tác nền cùng lúc. Trên 2.000 việc bắt buộc chạy nền. |
| Không ẩn/hiện cột bảng việc | Menu **Cột** (nhớ theo trình duyệt). |
| Bộ lọc đã lưu không nhớ chế độ xem | Lưu kèm chế độ Bảng / Kanban / Timeline / Tải việc. |
| Kanban chưa có giới hạn WIP | Giới hạn WIP theo cột (mềm: cảnh báo, không chặn; lưu trên trình duyệt). |
| Timeline chỉ để xem | Kéo mép phải thanh (hoặc chọn rồi nhấn ← →) để **đổi deadline**, có hộp xác nhận + lý do; máy chủ vẫn kiểm tra quyền `task:assign`, kỳ đóng, DN khóa, phiên bản (chống ghi đè). |

## 2. Lỗi thật phát hiện và sửa trong lúc làm
1. **Import CSV làm mất số 0 đầu của mã số thuế** (CSV được đọc thành số: `0312345678` → `312345678`). Nay đọc dạng chữ và tự bù số 0 cho MST 9/12 chữ số.
2. **Ép đổi mật khẩu chỉ nằm ở giao diện** (xem trên) – có thể bỏ qua bằng gọi API trực tiếp.
3. Danh sách MST trùng chuẩn hóa MST khác với bước gộp (bỏ `-` nhưng không bỏ `.`) → nhóm hiển thị có thể không gộp được. Nay hai bên dùng cùng một cách chuẩn hóa.

## 3. Thay đổi CSDL
Migration `20261218090000_user_security` – **chỉ thêm** 5 cột vào `users` (`passwordChangedAt`, `totpSecret`, `totpEnabledAt`, `totpLastStep`, `totpRecovery`). `prisma migrate diff` = không lệch. Không xóa/đổi dữ liệu cũ.

## 4. Kiểm thử đã chạy thật
- API `tsc --noEmit`: sạch. Web `tsc --noEmit`: sạch.
- Jest đầy đủ: **226 passed, 25 skipped (opt-in hiệu năng), 0 failed** (có file mới `backfill-dot4-7.spec.ts`, 17 test: đồng bộ hạn, ma trận + phạm vi, đóng cả năm, import 3 thực thể mới + tag, luồng 2FA đầy đủ, gỡ 2FA, hết hạn mật khẩu, bắt buộc 2FA, giờ phiên, gộp DN + chặn nghĩa vụ trùng, hàng loạt nền).
- Quét bí mật thư mục test: SẠCH (đã bỏ mật khẩu gán cứng trong test mới).
- Trình duyệt thật (Chromium, Playwright): chạy các luồng mới trên dữ liệu thử – đồng bộ hạn (2 việc lệch → 0), ma trận, đóng cả năm (xem trước), gộp 2 DN trùng MST, tải file liên hệ, ẩn/hiện cột (nhớ sau tải lại), WIP Kanban, tay nắm Timeline + xác nhận, thẻ 2FA + QR; không có lỗi console/mạng.
- axe-core (WCAG A/AA) giao diện sáng: **0 vi phạm** trên toàn bộ màn hình và hộp thoại mới. Giao diện tối, bố cục desktop + mobile: xem mục 7.

## 5. Còn giới hạn (nói thẳng)
- **SSO (Google/Microsoft/SAML)**: chưa làm được – cần thông tin cấu hình nhà cung cấp đăng nhập của chính tổ chức bạn; không thể giả lập. Đã có 2FA TOTP thay thế.
- Thao tác hàng loạt **chạy nền lưu trong bộ nhớ** máy chủ: nếu máy chủ khởi động lại giữa chừng thì không theo dõi tiếp được (việc đã xử lý vẫn giữ kết quả; kết quả cuối nằm ở nhật ký hoạt động). Chưa dùng hàng đợi bền vững.
- **Kỳ kê khai** không nhập bằng Excel: kỳ được sinh theo năm trong Cài đặt (đây là cách an toàn, không bịa ngày kỳ).
- Kéo-thả đổi deadline trên Timeline dùng chuột/cảm ứng + phím mũi tên; chưa thử trên thiết bị cảm ứng thật.
- Chưa thử Firefox/WebKit (môi trường chỉ có Chromium).
- Hạn nộp theo luật **vẫn không có mặc định**: mọi hạn đều từ quy tắc do bạn nhập kèm căn cứ pháp lý.

## 6. Hiệu năng (đo thật, dữ liệu thử 1.000 DN × 3 nghĩa vụ, một máy sandbox)
| Thao tác | Thời gian |
|---|---|
| Ma trận DN × 12 tháng, trang 1 (25 DN) | 20 ms |
| Ma trận lọc theo tên | 21 ms |
| Đồng bộ hạn – xem trước (500 việc) | 223 ms |
| Đóng cả năm – xem trước | 19 ms |
| Danh sách MST trùng (1.000 DN) | 8 ms |
| Tạo việc thật 500 việc / lượt | 8,7 s |

Chưa đo riêng thao tác hàng loạt chạy nền 10.000 việc (đã kiểm chứng đúng ở quy mô nhỏ bằng test; tốc độ xử lý mỗi việc tương đương hàng loạt đồng bộ). Không khẳng định quy mô hàng triệu bản ghi.

## 7. Kết quả cuối các kiểm tra giao diện
axe-core: sáng **0 vi phạm**, tối **0 vi phạm**; bố cục desktop và mobile: **sạch**, không tràn ngang; `next build` thành công.
