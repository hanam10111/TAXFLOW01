# Hướng dẫn sử dụng TaxFlow (dành cho văn phòng kế toán)

TaxFlow giúp văn phòng kế toán theo dõi **công việc thuế – kế toán của nhiều doanh nghiệp khách hàng**: ai làm gì, hạn nào sắp đến, hồ sơ nào còn thiếu, việc nào đang chờ duyệt.
Tài liệu này dành cho **quản trị viên của văn phòng** và **nhân viên**. (Cài đặt máy chủ: xem `HUONG-DAN-DAT-LEN-MAY-CHU.md`.)

## 1. Bắt đầu trong 15 phút
1. **Đăng ký / đăng nhập.** Mở địa chỉ do đơn vị cung cấp. Nếu có nút "Đăng ký tổ chức mới": nhập tên văn phòng, họ tên, email, mật khẩu (≥10 ký tự, có chữ và số), tick đồng ý Điều khoản & Chính sách bảo mật. Mở email để **xác thực** rồi đăng nhập. Tổ chức mới được **dùng thử** (số ngày hiển thị ở đầu trang).
2. **Thêm doanh nghiệp khách hàng:** *Doanh nghiệp → Thêm* (hoặc *Import Excel* nếu có nhiều). Nhập mã số thuế, tên, hình thức kê khai (tháng/quý), người phụ trách.
3. **Khai nghĩa vụ thuế** cho từng doanh nghiệp (*Nghĩa vụ theo kỳ*): GTGT, TNCN, TNDN, môn bài… Hệ thống tính **hạn nộp** theo quy tắc đã cấu hình (có ghi căn cứ).
4. **Mời nhân viên:** *Nhân viên & Team → Mời*. Người được mời nhận email, tự đặt mật khẩu. Chọn **vai trò** phù hợp (xem mục 4).
5. **Tạo công việc** từ mẫu (*Template & loại việc*) hoặc tạo tay; gán người làm, người kiểm tra, người duyệt.

## 2. Công việc hằng ngày
| Muốn làm | Vào đâu |
|---|---|
| Xem việc của tôi, việc quá hạn | *Tổng quan*, *Công việc* (bảng, bảng Kanban, lịch, timeline) |
| Biết hạn nộp sắp đến | *Lịch thuế* – hệ thống tự nhắc trước hạn và báo khi quá hạn |
| Nộp/nhận chứng từ | *Tài liệu* (tải lên, gắn vào việc/doanh nghiệp, danh mục chứng từ bắt buộc) |
| Hỏi khách hàng còn thiếu gì | *Yêu cầu khách hàng* |
| Duyệt công việc | *Phê duyệt* (kiểm tra → duyệt; có thể ủy quyền khi vắng) |
| Báo cáo cho lãnh đạo | *Báo cáo* – xuất Excel/CSV; tab *Gửi định kỳ* để hệ thống tự gửi email hằng tuần/tháng |
| Đọc hóa đơn/chứng từ bằng AI/OCR | *Trích xuất AI/OCR* (kết quả luôn cần người **xác nhận** trước khi dùng) |
| Công cụ tờ khai hải quan, bảng kê GTGT, tỷ giá, TaxAI | *Công cụ* – xem `HUONG-DAN-CONG-CU.md` |
| Xóa nhầm | *Thùng rác* (khôi phục được) |

> **Lưu ý quan trọng:** kết quả tính thuế, AI/OCR và nhắc hạn chỉ **hỗ trợ**. Kế toán viên phải kiểm tra và chịu trách nhiệm trước khi nộp hồ sơ thuế.

## 3. Cổng khách hàng

Người bên doanh nghiệp được phục vụ (chủ doanh nghiệp, kế toán của họ) có trang riêng tại `địa-chỉ-của-bạn/portal`: gửi chứng từ, gửi yêu cầu, trả lời và xem tiến độ. Họ chỉ thấy dữ liệu của đúng doanh nghiệp mình.

**Mời khách:** Doanh nghiệp → chọn một doanh nghiệp → tab **Cổng khách hàng** → **Mời người dùng**. Hệ thống gửi email mời; nếu chưa cấu hình email, hãy chép liên kết hiện ra và gửi cho đúng người (dùng một lần, hạn 7 ngày). Tại đây cũng khóa, mở khóa, gỡ tài khoản.

**Hằng ngày:**
- Yêu cầu của khách: menu **Yêu cầu khách hàng** → bấm tiêu đề để đọc, trả lời, đánh dấu “Chờ khách hàng”.
- Chứng từ khách gửi có nhãn **Khách gửi** và nằm ở “Cần xác nhận” cho đến khi bạn xác nhận phân loại.
- Trả hồ sơ cho khách: mở một tài liệu đã xác nhận → **Chia sẻ cho khách hàng** (ngừng chia sẻ bất cứ lúc nào). Khách tải được phiên bản mới nhất.

**Khách thấy gì:** yêu cầu và trao đổi của doanh nghiệp mình; tài liệu do họ gửi và tài liệu bạn đã chia sẻ; tên công việc, kỳ, hạn, trạng thái; tên người phụ trách. Khách **không** thấy bình luận nội bộ, ghi chú, người được giao việc hay doanh nghiệp khác. Vì khách đọc được **tên công việc**, đừng ghi nội dung nội bộ vào tên.

**Giới hạn:** một email chỉ gắn với một doanh nghiệp khách trong cùng đơn vị kế toán; tối đa 20 tài khoản mỗi doanh nghiệp.

## 4. Vai trò & quyền
Mỗi người dùng có một vai trò; quản trị viên có thể cấp/thu hồi **quyền riêng** cho từng tài khoản (*Nhân viên & Team → chọn người → Quyền*).

| Vai trò | Làm được |
|---|---|
| Super Admin | Mọi thứ, kể cả gói dịch vụ, sao lưu, nhật ký |
| Admin | Quản lý nhân viên, doanh nghiệp, cài đặt |
| Kế toán trưởng / Quản lý | Giao việc, duyệt, xem báo cáo của phạm vi mình phụ trách |
| Kiểm tra | Kiểm tra (review) công việc |
| Nhân viên | Làm việc được giao, xem doanh nghiệp được phân công |

Phạm vi dữ liệu có thể giới hạn theo **chi nhánh/phòng ban/team** để nhân viên chỉ thấy khách hàng của mình. Mọi thay đổi quan trọng đều ghi vào **Nhật ký hoạt động** (không sửa/xóa được).

## 5. Bảo mật tài khoản
- Ở menu tài khoản (góc trên bên phải) và trang *Cài đặt*: đổi mật khẩu, bật **xác thực 2 bước** (khuyến nghị bật cho quản trị viên), xem và đăng xuất các thiết bị đang đăng nhập.
- Đăng nhập sai nhiều lần sẽ bị khóa tạm thời; quên mật khẩu → *Quên mật khẩu?* ở trang đăng nhập (liên kết qua email, dùng một lần).
- Không chia sẻ tài khoản; khi nhân viên nghỉ việc, **khóa tài khoản** ngay (*Nhân viên & Team*).

## 6. Gói dịch vụ & thanh toán
- *Gói dịch vụ* hiển thị gói đang dùng, mức sử dụng (người dùng, doanh nghiệp, dung lượng, lượt AI) và hóa đơn.
- **Đổi/gia hạn gói:** bấm *Chọn gói* → gửi yêu cầu. Đơn vị cung cấp lập hóa đơn; bạn **chuyển khoản** theo thông tin ở mục *Cách thanh toán* (ghi số hóa đơn vào nội dung). Sau khi nhận tiền, họ ghi nhận và gói có hiệu lực. *(Thanh toán thẻ/ví điện tử chưa có.)*
- **Hết hạn dùng thử/thuê bao:** bạn **vẫn xem và xuất được dữ liệu**, nhưng chưa thêm mới được cho đến khi gia hạn. Có thời gian ân hạn vài ngày.
- *Không gia hạn nữa:* bấm "Không gia hạn" (hoàn tác được trước khi hết kỳ).

## 7. Dữ liệu của bạn
- **Xuất dữ liệu:** *Sao lưu → Tạo bản sao lưu* rồi tải về; *Báo cáo* và danh sách đều xuất Excel/CSV. Nên tải bản sao lưu về máy định kỳ (hằng tuần).
- **Chấm dứt dịch vụ:** dữ liệu được giữ một thời gian (ghi trong Điều khoản) để bạn xuất, sau đó xóa. Muốn xóa sớm hơn hoặc theo yêu cầu về dữ liệu cá nhân (kể cả xóa vĩnh viễn toàn bộ dữ liệu của văn phòng): gửi phiếu *Hỗ trợ* hoặc email liên hệ trong Chính sách bảo mật.
- Dữ liệu của mỗi văn phòng **tách biệt hoàn toàn** với văn phòng khác.

## 8. Cần giúp đỡ
- *Hỗ trợ → Tạo phiếu*: mô tả vấn đề, chọn mức ưu tiên; theo dõi trả lời ngay trong phiếu. Có tab **Hướng dẫn** để tự tra cứu.
- Thời gian phản hồi mục tiêu xem trang *Cam kết dịch vụ & hỗ trợ* (link ở trang đăng nhập).
- Khi báo lỗi, ghi rõ: làm gì → thấy gì → mong đợi gì, kèm ảnh chụp màn hình và **mã yêu cầu** (nếu thông báo lỗi có hiển thị).

## 9. Câu hỏi thường gặp
**Tôi quên mật khẩu và không nhận được email?** Kiểm tra thư rác; nếu vẫn không có, nhờ quản trị viên văn phòng đặt lại mật khẩu cho bạn (*Nhân viên & Team*).
**Nhân viên mới thấy trang trống?** Họ chỉ thấy doanh nghiệp được phân công/phạm vi của họ – hãy gán doanh nghiệp hoặc đổi phạm vi dữ liệu.
**Tải lên bị từ chối?** Hệ thống kiểm tra loại file thật (PDF, ảnh, Word, Excel…), giới hạn dung lượng theo gói. Đổi tên đuôi file không qua mặt được kiểm tra.
**Tôi xóa nhầm doanh nghiệp?** Vào *Thùng rác* để khôi phục. *Xóa vĩnh viễn* thì không hoàn tác được – chỉ làm khi chắc chắn.
**Hệ thống có tự nộp tờ khai thay tôi không?** Không. TaxFlow quản lý công việc và hỗ trợ chuẩn bị; việc nộp tờ khai do bạn thực hiện trên cổng của cơ quan thuế.
