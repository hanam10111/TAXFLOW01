# TaxFlow V4 – Báo cáo Đợt 10: Deadline & Automation

Phạm vi: lịch thuế/deadline, quét nhắc hạn, bản tin đầu ngày, quy tắc thông báo, automation (quy tắc tự động). Không đổi cấu trúc CSDL.

## 1. Audit đầu đợt – 10 lỗi thật (9 test thất bại trên mã cũ + 1 lỗi giao diện thấy khi duyệt tay)
| # | Lỗi | Hậu quả |
|---|---|---|
| 1 | Quét deadline vẫn nhắc việc của doanh nghiệp **tạm ngưng / ngừng hoạt động / đã xóa** và kỳ đã đóng | Nhân viên nhận nhắc cho việc không còn phải làm |
| 2 | Việc **chưa giao** hoặc người làm **đã bị khóa** thì không ai được nhắc (quy tắc chỉ gửi cho người làm) | Việc gấp trôi mất, không ai biết |
| 3 | Quy tắc automation "quá hạn" chỉ chạy khi **thông báo quá hạn thực sự được tạo**; tắt thông báo là automation cũng ngừng | Quy tắc tự động hỏng âm thầm |
| 4 | Quy tắc lưu được khi **thiếu `tagId`/`userId`** (Prisma coi `undefined` là "không lọc" nên đếm đúng 1 tag bất kỳ), sai định dạng UUID gây **lỗi 500**, người kiểm tra không có quyền `task:review` vẫn được chọn | Quy tắc hỏng khi chạy, hoặc lỗi 500 |
| 5 | Điều kiện sai kiểu được lưu: `thuộc` với chuỗi, `≤` với chữ, ưu tiên "SIEU_KHAN", `có người làm = "co"`; trạng thái nguồn sai | Quy tắc **không bao giờ khớp** mà không báo gì |
| 6 | Automation sửa cả việc **đã hoàn thành/hủy**, **kỳ đã đóng**, **doanh nghiệp ngưng hoạt động** | Làm bẩn dữ liệu đã chốt |
| 7 | Chạy thử không bắt buộc `taskId` (thiếu thì lấy bừa một việc trong tổ chức), không kiểm phạm vi dữ liệu, `taskId` sai → 500; `automation/runs?ruleId=`, `calendar/summary?companyId=`, `deadlines?year=` sai định dạng → 500; nút bật/tắt không kiểm kiểu | Lỗi 500, kết quả chạy thử sai |
| 8 | **Sửa mốc deadline làm mất** doanh nghiệp / kỳ / loại việc nếu form không gửi lại các trường đó; ngày hạn năm 1900 được nhận | Mất liên kết dữ liệu |
| 9 | Cài đặt `alerts.days`, `briefing.hour/minute` không kiểm giá trị; và **giờ bản tin trong Cài đặt không có tác dụng** (job bị cố định 08:15 ngày thường); quy tắc thông báo nhận sự kiện không tồn tại | Cài đặt "ma" |
| 10 | Giao diện: nút bật/tắt quy tắc gửi PATCH **không kèm dữ liệu** nên chỉ **tắt** được, không **bật lại** được | Quy tắc đã tắt là mất luôn |

Ngoài ra phát hiện: các **mốc luật định/tùy chỉnh** (bảng `deadlines`) chỉ hiện trên lịch, **chưa bao giờ gửi nhắc**.

## 2. Đã sửa / thêm
**Quét & nhắc**
- Chỉ nhắc việc còn "sống" (doanh nghiệp hoạt động, chưa xóa, kỳ chưa đóng).
- Không có ai nhận được (chưa giao / người làm bị khóa) → chuyển cho kế toán trưởng và quản lý của doanh nghiệp (`fallbackRoles`).
- Automation "quá hạn" chạy độc lập với việc có gửi thông báo hay không.
- **Mốc deadline gửi nhắc** (sự kiện mới `deadline.milestone`, bật/tắt và chỉnh người nhận trong Cài đặt → Thông báo): mốc gắn doanh nghiệp → thành viên doanh nghiệp + kế toán trưởng/quản lý; mốc toàn tổ chức → kế toán trưởng/quản lý. Không gửi lại; bỏ qua doanh nghiệp ngưng.
- Quét lại cùng ngày gần như không tốn truy vấn (bỏ qua trước các việc đã nhắc theo dedupeKey): **67 giây → 0,6 giây** ở 36.000 việc.
- **Bản tin đầu ngày theo giờ cài đặt**: kiểm tra mỗi 10 phút, gửi khi đã đến `giờ:phút` theo múi giờ và ngày làm việc của chính tổ chức, tối đa 1 lần/ngày.
- Cài đặt `alerts` (0–120 ngày, 1–12 mốc, nguyên) và `briefing` (giờ 0–23, phút 0–59) được kiểm tra.
- `POST deadlines/scan` + nút **"Quét & nhắc ngay"** (có hộp xác nhận): chạy nền qua hàng đợi, tối đa 1 lần/10 phút/tổ chức; có audit.

**Lịch & mốc**
- `GET deadlines/overview` + khung **"Tổng quan & điểm nóng"** trên trang Lịch: số việc quá hạn/hôm nay/3/7/30 ngày, việc chưa giao hoặc chưa có người kiểm tra mà sắp hạn, 10 nhân viên và 10 doanh nghiệp nhiều việc gấp nhất, mốc 30 ngày tới — theo phạm vi dữ liệu của người xem.
- Sửa mốc giữ nguyên doanh nghiệp/kỳ/loại việc nếu không gửi lại (gửi `null` mới là xóa liên kết); ngày hạn phải trong 2000–2100; tham số truy vấn sai định dạng trả 400 thay vì 500.

**Automation**
- Kiểm tra đầy đủ tham số hành động (UUID, tồn tại trong tổ chức, người kiểm tra phải có quyền `task:review`) và kiểu từng điều kiện theo từng trường.
- Hành động **sửa dữ liệu** bị bỏ qua (ghi rõ lý do trong nhật ký) với việc đã hoàn thành/khóa/hủy, kỳ đã đóng, doanh nghiệp ngưng; hành động **thông báo** vẫn chạy.
- **Chạy thử** giải thích từng điều kiện đúng/sai và giá trị hiện tại, chạy được cả quy tắc đang tắt, kiểm phạm vi dữ liệu.
- **Xem trước** (`POST automation/rules/:id/preview`): trong việc đang mở bạn được thấy, bao nhiêu việc khớp điều kiện ngay lúc này, bao nhiêu việc đang "đóng băng", danh sách mẫu 20 việc.
- Nhật ký chạy có **mã việc** (bấm vào mở việc) và lọc theo kết quả; tối đa 100 quy tắc/tổ chức.
- Sửa nút bật/tắt trên giao diện.

## 3. Thay đổi hành vi (cần biết)
- Giờ bản tin mặc định theo Cài đặt là **07:30** (trước đây job chạy cố định 08:15 và bỏ qua cài đặt). Muốn 08:15 thì chỉnh trong Cài đặt → Bản tin đầu ngày.
- Việc chưa giao/người làm bị khóa nay có người nhận nhắc (kế toán trưởng/quản lý) → có thể thấy thêm thông báo so với trước.
- Quy tắc automation cũ lưu sai kiểu vẫn nằm trong CSDL (không xóa dữ liệu) nhưng **không sửa lại được** cho đến khi sửa đúng kiểu.
- Quy tắc thông báo mới `deadline.milestone` mặc định gửi trong ứng dụng + email cho kế toán trưởng/quản lý (thành viên doanh nghiệp luôn nhận mốc của doanh nghiệp mình).

## 4. CSDL
Không đổi (không migration).

## 5. Đã kiểm thử thật
| Hạng mục | Kết quả |
|---|---|
| `tsc` API và web | sạch |
| `deadlines-dot10.spec.ts` (mới, 16 test) | 9 test lỗi audit **thất bại trên mã cũ**, đạt sau sửa; thêm test mốc deadline, bản tin theo giờ, tổng quan theo phạm vi, quét thủ công cần quyền, chạy thử/xem trước/nhật ký/giới hạn 100 quy tắc |
| Jest toàn bộ | **270 đạt, 0 lỗi**, 28 bỏ qua (bài đo hiệu năng chạy theo yêu cầu); gồm quét cách ly tổ chức toàn route |
| Trình duyệt thật (Chromium) | tổng quan & điểm nóng, quét thủ công (hộp xác nhận → hàng đợi), **tắt rồi bật lại quy tắc**, xem trước, chạy thử (✓/✗ từng điều kiện), nhật ký lọc — không lỗi mạng/console (chỉ 1 dòng 401 trước đăng nhập) |
| Trợ năng axe-core | **0 vi phạm sáng và tối** trên màn mới (tổng quan & điểm nóng, hộp xác nhận quét, xem trước automation, nhật ký chạy) cùng toàn bộ các màn cũ |
| Bố cục `giao-dien.js` desktop + mobile | sạch |
| `next build` | thành công |
| Quét bí mật thư mục test | sạch |

### Hiệu năng đo thật (Postgres cục bộ, 36.000 việc, 1.000 DN; lần gọi thứ hai)
| Thao tác | ms |
|---|---|
| Tổng quan deadline (quản trị / nhân viên bị giới hạn phạm vi) | 52 / 41 |
| Bộ đếm lịch | 12 |
| Xem trước quy tắc (quét ≤ 5.000 việc mở) | 412 |
| Quét lần đầu: 2.400 nhắc sắp hạn + 16.000 quá hạn (tạo ~18.400 thông báo) | **83.114** |
| Quét lần 2 cùng ngày (không gửi thêm) | 641 |

Số đo máy thử, một người dùng; không phải thử tải đồng thời. Quét lần đầu của một ngày với hàng chục nghìn việc quá hạn mất khoảng 1,5 phút nên chạy **nền** (cron 07:00 và nút "Quét & nhắc ngay"); nếu tổ chức có cỡ này, nên cân nhắc tắt "nhắc quá hạn mỗi ngày" hoặc chấp nhận 18.000 thông báo/ngày.

## 6. Giới hạn còn lại (nói thẳng)
- Nhắc quá hạn mỗi ngày vẫn tạo **một thông báo/ngày/việc quá hạn** (có thể tắt trong Cài đặt → Cảnh báo deadline); chưa gộp thành một bản tóm tắt theo người.
- Chưa có **leo thang** (đẩy lên cấp trên sau N ngày không xử lý), chưa nhắc lặp nhiều lần trong ngày, chưa có giờ yên lặng (không làm phiền) hay lịch nghỉ lễ riêng cho nhắc hạn (nhắc vẫn gửi cả ngày nghỉ nếu hạn rơi vào mốc).
- Mốc deadline luật định do **người dùng tự khai**; hệ thống **không tự suy ra hay tự cập nhật hạn pháp lý**. Mốc chỉ nhắc trước hạn (không có trạng thái "đã nộp" nên không nhắc quá hạn).
- Mốc deadline và việc cùng nội dung (ví dụ "Hạn nộp GTGT" và việc GTGT) vẫn có thể cùng nhắc hai lần; chưa gộp.
- Automation: hành động còn ít (thông báo, đổi ưu tiên, gắn tag, gán người kiểm tra, đổi trạng thái); chưa có tạo việc/gửi email tùy chỉnh/webhook; điều kiện chỉ "tất cả đều đúng" (AND), chưa có nhóm/HOẶC.
- Nhật ký automation chưa có nút **chạy lại** lần lỗi; xem trước chỉ quét tối đa 5.000 việc mở.
- Quy tắc automation chưa nằm trong gói sao lưu/khôi phục (như workflow).
- Nhắc theo email phụ thuộc cấu hình SMTP của máy chủ (chưa cấu hình thì ghi nhận là "bỏ qua").
- Chỉ kiểm thử trên Chromium.
