# TaxFlow V4 – Báo cáo Đợt 5: Nhân viên & phân quyền (RBAC)

Ngày: 16/12/2026. Làm trên nền Đợt 4 (commit `b185e77`).

## 1. Audit trước khi sửa (phát hiện thật, đã kiểm chứng bằng test)
| # | Phát hiện | Mức |
|---|---|---|
| 1 | **Leo thang đặc quyền qua "đặt lại mật khẩu".** Chỉ Super Admin được bảo vệ; bất kỳ vai trò nào có quyền `employee:update` (kể cả vai trò tùy chỉnh "Nhân sự") đều đặt lại mật khẩu / khóa / sửa / xóa / bàn giao được tài khoản **Admin** rồi đăng nhập thay họ. | **Nghiêm trọng** |
| 2 | Người có `role:manage` sửa/xóa được vai trò Admin (hạ quyền hàng loạt người) và tạo vai trò phạm vi "Toàn bộ" dù chính mình chỉ có phạm vi Team. | Nghiêm trọng |
| 3 | Mật khẩu ban đầu do người quản trị đặt khi tạo nhân viên chỉ kiểm tra ≥10 ký tự (không áp chính sách chữ + số như khi đổi mật khẩu). | Lỗi |
| 4 | Xóa nhân viên là trưởng phòng → phòng ban vẫn trỏ tới người đã nghỉ. | Lỗi dữ liệu |
| 5 | Có thể tạo hai team trùng tên. | Thiếu sót |
| 6 | Không có: hồ sơ nhân viên (DN phụ trách, khối lượng việc, phiên đăng nhập, nhật ký), thao tác hàng loạt, xuất danh sách, lọc theo vai trò/team/phòng ban, sắp xếp cột, buộc đăng xuất, nhân bản vai trò, xem ma trận quyền, nhật ký từ chối truy cập. | Thiếu |
| 7 | Huy hiệu "Đã khóa" (chữ đỏ trên nền đỏ nhạt) chỉ đạt tương phản 4,38:1 (<4,5) — axe không bắt được trước đây vì dữ liệu mẫu chưa có tài khoản khóa. | Lỗi trợ năng |

## 2. Đã làm
**Bảo mật (API, bắt buộc ở tầng máy chủ — không chỉ ẩn nút):**
- Quy tắc **"không vượt cấp"** (`common/rbac.util.ts`): người không phải Super Admin chỉ được cấp/đổi vai trò, sửa hồ sơ, đặt lại mật khẩu, khóa, buộc đăng xuất, bàn giao, xóa một tài khoản — và chỉ được tạo/sửa/xóa/nhân bản một vai trò — khi **mọi quyền** của vai trò đích nằm trong tập quyền của mình **và** phạm vi dữ liệu không rộng hơn (ALL > TEAM = DEPARTMENT > ASSIGNED).
- Bảo vệ Super Admin cuối cùng (không khóa/hạ vai trò khi không còn Super Admin hoạt động khác); không tự đặt lại mật khẩu của mình qua API quản trị.
- Mật khẩu ban đầu áp chính sách chữ + số, ≥10 ký tự.
- **Nhật ký bảo mật** `security.permission_denied` khi bị từ chối quyền (giới hạn 1 bản ghi / người / đường dẫn / phút để không làm đầy nhật ký).
- Quyền mới `employee:export` (migration `20261216090000_employee_export_perm`, cấp cho Super Admin/Admin của mọi tổ chức đã có).

**Nhân viên (API + giao diện):**
- Danh sách: lọc vai trò / team / phòng ban / trạng thái / tìm cả chức vụ; sắp xếp theo họ tên, vai trò, phòng ban, đăng nhập gần nhất, trạng thái; cột Phòng ban và Việc đang mở.
- **Hồ sơ nhân viên** `/employees/[id]` (5 tab, địa chỉ có `?tab=`): Tổng quan (khối lượng việc, quá hạn, hoàn thành 30 ngày, hồ sơ, team, vai trò + phạm vi + chi tiết quyền), Doanh nghiệp, Công việc, Bảo mật & phiên, Hoạt động. Phần nhạy cảm (phiên, nhật ký, chi tiết quyền) chỉ hiện khi có quyền tương ứng; DN/việc bị lọc theo phạm vi dữ liệu của người xem.
- **Buộc đăng xuất** từng phiên hoặc mọi phiên (hiệu lực ngay).
- **Thao tác hàng loạt có xem trước** (khóa, mở khóa, buộc đăng xuất, đổi vai trò, đổi phòng ban, thêm/gỡ team): chọn theo tích chọn hoặc "tất cả khớp bộ lọc" (tối đa 2.000), mỗi người bị bỏ qua đều có lý do, mỗi người được ghi nhật ký riêng.
- **Xuất Excel/CSV** danh sách theo bộ lọc (có ghi nhật ký).
- **Nghỉ việc:** xóa kèm bàn giao việc + doanh nghiệp cho người khác trong một thao tác; gỡ trưởng phòng.
- Vai trò: **nhân bản** (kể cả vai trò hệ thống), **ma trận quyền** (lọc, "chỉ quyền khác nhau giữa các vai trò"). Team: chặn trùng tên.

## 3. Thay đổi hành vi cần biết
- Vai trò tùy chỉnh kiểu "Nhân sự" chỉ quản lý được tài khoản có quyền **nằm trong tập quyền của mình**. Muốn một vai trò quản lý Nhân viên (STAFF) thì vai trò đó phải gồm mọi quyền của STAFF. Đây là chủ ý (xem mục 1.1).
- Super Admin vẫn không bị xóa được; Admin không còn quản lý được Admin khác nếu quyền của Admin đích rộng hơn mình (Admin mặc định có cùng tập quyền nên vẫn quản lý được nhau).

## 4. Thay đổi CSDL
Chỉ thêm dữ liệu quyền (`employee:export`) bằng migration SQL idempotent; **không đổi cấu trúc bảng** (`prisma migrate diff` = không lệch). Không xóa dữ liệu.

## 5. Kiểm thử đã chạy thật
- Jest toàn bộ (`--runInBand`): **20 suite passed / 1 skipped; 179 passed / 22 skipped** (opt-in perf). Bộ mới `employees-dot5.spec.ts`: **17 test** (leo thang đặc quyền ×2 chiều, chính sách mật khẩu, nhật ký từ chối + chống spam, lọc/sắp xếp, xuất, hồ sơ theo phạm vi, cô lập tổ chức, buộc đăng xuất, hàng loạt xem trước/thật/lọc/không đủ quyền, xóa kèm bàn giao, nhân bản vai trò, team trùng tên).
- `tsc` API và web: sạch. `next build`: thành công. `prisma migrate diff`: không lệch.
- Trình duyệt thật (Chromium, Playwright): toàn bộ luồng — lọc, sắp xếp (`aria-sort`), chọn + xem trước + áp dụng khóa hàng loạt, hồ sơ 5 tab, buộc đăng xuất, đặt lại mật khẩu, xóa kèm bàn giao, xuất Excel (đọc lại file: 13 cột), ma trận quyền, nhân bản vai trò — **không có lỗi console/mạng**.
- axe-core (WCAG 2.0/2.1 A+AA): **0 vi phạm, cả sáng lẫn tối, 52 màn/trạng thái** (thêm 11 màn Đợt 5). Phát hiện & sửa 2 lỗi: tương phản huy hiệu "Đã khóa" (đã chỉnh token `--danger` toàn hệ thống, lợi cho mọi nơi dùng) và vùng cuộn của ma trận chưa dùng được bằng bàn phím.
- giao-dien d/m: SẠCH (không tràn ngang, không lỗi). `nut-chet`: 137 nút; các nút "không phản hồi" còn lại là dương tính giả đã biết (tab đang chọn, nút chọn file/In, minh họa Design System, và "Xuất Excel" nhân viên — tải file qua fetch, đã kiểm chứng riêng bằng bước tải thật ở trên).
- Hiệu năng (1.525 nhân viên, 1.000 DN, ~36.000 việc; đo trên máy thử, không phải cam kết): danh sách trang 1 = 39 ms, sắp theo vai trò = 19 ms, tìm kiếm = 14 ms, xuất Excel toàn bộ = 251 ms, hàng loạt xem trước toàn bộ = 128 ms, hồ sơ nhân viên (~1.400 việc) = 22 ms.

## 6. Còn tồn tại / giới hạn (nói thẳng)
- **Chưa làm:** import nhân viên hàng loạt từ Excel (cần thiết kế phát mật khẩu tạm an toàn); xác thực 2 bước (2FA); đăng nhập SSO; chính sách hết hạn mật khẩu định kỳ.
- Danh sách phiên chỉ có giờ bắt đầu/IP/trình duyệt, chưa có "hoạt động gần nhất" của từng phiên.
- Hồ sơ nhân viên chưa có nút "Sửa" tại chỗ (sửa vẫn ở danh sách).
- Firefox/WebKit **CHƯA kiểm thử** (môi trường không tải được trình duyệt đó) — chỉ Chromium.
- Hiệu năng chỉ đo trên máy thử; chưa thử tải đồng thời nhiều người dùng.
- Cần cấu hình: không có kết nối bên ngoài mới.
