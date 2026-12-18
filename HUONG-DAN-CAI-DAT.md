# Hướng dẫn cài đặt & sử dụng TaxFlow (dành cho người không biết lập trình)

TaxFlow là một **trang web chạy ngay trên máy tính của bạn**. Sau khi cài, bạn mở trình duyệt (Chrome/Edge/Safari) và vào địa chỉ `http://localhost:3000` để dùng, giống như mở một trang web bình thường. Dữ liệu nằm trên máy của bạn, không gửi đi đâu.

> Bạn chỉ cần làm **một lần** các bước 1–4. Những lần sau chỉ việc mở Docker và vào lại địa chỉ web.

---

## Bạn cần chuẩn bị
* Máy tính **Windows 10/11 (64-bit)** hoặc **Mac**. RAM từ 8 GB trở lên, còn trống khoảng 20 GB ổ cứng.
* Kết nối Internet (chỉ cần trong lần cài đầu để tải về).
* Quyền cài phần mềm trên máy.

---

## Bước 1 — Cài "Docker Desktop" (phần mềm giúp chạy TaxFlow)
1. Vào trang **https://www.docker.com/products/docker-desktop/** → bấm tải bản cho Windows (hoặc Mac).
2. Mở file vừa tải, cài đặt, cứ bấm **OK / Next / Accept**. Khi được hỏi, giữ tùy chọn mặc định (Windows: giữ "Use WSL 2").
3. Nếu máy yêu cầu **khởi động lại**, hãy khởi động lại.
4. Mở **Docker Desktop** từ menu Start (hoặc Launchpad trên Mac). Lần đầu nó hỏi đăng nhập — bạn có thể bấm **Skip** (bỏ qua).
5. Đợi đến khi ở góc dưới bên trái có chữ **"Engine running"** (màu xanh). Đây là dấu hiệu Docker đã sẵn sàng. **Để Docker Desktop mở, đừng tắt.**

## Bước 2 — Giải nén thư mục TaxFlow
1. Bạn nhận được một file nén tên **`TaxFlow-cai-dat.zip`**.
2. **Windows:** chuột phải vào file → **Extract All…** (Giải nén tất cả) → chọn nơi dễ tìm, ví dụ ổ `C:` rồi bấm Extract.
   **Mac:** bấm đúp vào file zip.
3. Bạn sẽ có thư mục **`TaxFlow`**. *Lưu ý: nên để ở chỗ có đường dẫn đơn giản (ví dụ `C:\TaxFlow`), tránh để trong thư mục có dấu tiếng Việt hoặc ký tự lạ.*

## Bước 3 — Chạy file cài đặt
* **Windows:** mở thư mục `TaxFlow`, bấm đúp **`cai-dat-windows.bat`**.
  Nếu Windows hiện cảnh báo xanh "Windows protected your PC": bấm **More info** → **Run anyway** (đây là file do chính dự án này tạo).
* **Mac:** bấm đúp **`cai-dat-mac.command`**. Nếu máy báo không mở được vì "nhà phát triển không xác định": **chuột phải** vào file → **Open** → **Open**.

Một cửa sổ đen sẽ hiện ra và tự làm mọi việc:
1. Tạo mật khẩu bảo mật cho hệ thống (tự động, bạn không cần nhớ).
2. Tải và dựng hệ thống — **lần đầu mất khoảng 10–25 phút**. Cửa sổ chạy nhiều dòng chữ là bình thường, hãy kiên nhẫn chờ, đừng đóng.
3. Hỏi bạn 4 thông tin để tạo **tài khoản quản trị của bạn**:
   * *Tên công ty / văn phòng kế toán*
   * *Họ và tên của bạn*
   * *Email dùng để đăng nhập* (ví dụ `ketoan@congty.vn`)
   * *Mật khẩu* — ít nhất 12 ký tự, có cả chữ và số. **Khi gõ mật khẩu, màn hình sẽ không hiện gì cả — đó là bình thường**, cứ gõ rồi bấm Enter.

   👉 **Hãy ghi lại email và mật khẩu này ở nơi an toàn.** Đây là chìa khóa vào hệ thống.
4. Khi thấy dòng **"✓ XONG!"**, hệ thống đã sẵn sàng và trình duyệt thường tự mở.

## Bước 4 — Vào trang web và đăng nhập
1. Mở trình duyệt, gõ chính xác: **`http://localhost:3000`** rồi Enter.
   ⚠️ Phải gõ đúng chữ `localhost` (không dùng `127.0.0.1` hay địa chỉ IP) — nếu không đăng nhập sẽ bị lỗi.
2. Nhập email và mật khẩu bạn vừa tạo → **Đăng nhập**.
3. Bạn sẽ thấy màn hình **Tổng quan** với khung **"Bắt đầu nhanh"** gồm 4 bước. Làm lần lượt:
   1. **Tạo các kỳ kê khai** — bấm nút, rồi bấm "Tạo kỳ cho năm 20xx". Mọi công việc đều gắn với một kỳ (tháng/quý/năm).
   2. **Thêm nhân viên** — mục *Nhân viên & Team* → *Thêm nhân viên*. Chọn vai trò: Kế toán trưởng, Quản lý, Nhân viên, Kiểm tra.
   3. **Thêm doanh nghiệp** — mục *Doanh nghiệp* → *Thêm*, hoặc nhập hàng loạt từ Excel ở mục *Import Excel* (có nút "Tải file mẫu").
   4. **Tạo công việc** — tạo tay trong mục *Công việc*, hoặc dùng *Template & loại việc* để hệ thống tự tạo việc cho mọi doanh nghiệp mỗi kỳ.

   Khi cả 4 bước xong, khung "Bắt đầu nhanh" tự biến mất.

---

## Những lần sau dùng như thế nào?
* Bật máy → mở **Docker Desktop** → đợi "Engine running" → vào `http://localhost:3000`. Hệ thống tự chạy cùng Docker; dữ liệu vẫn nguyên.
* Nếu trang không lên: chạy lại file `cai-dat-windows.bat` (hoặc `cai-dat-mac.command`) — chạy lại là an toàn, **không làm mất dữ liệu** và sẽ không hỏi tạo tài khoản lần nữa.
* Muốn tạm tắt: bấm đúp `dung-windows.bat` (hoặc `dung-mac.command`).

## 🔄 Cài lại / cập nhật phiên bản mới
Khi nhận gói `TaxFlow-cai-dat.zip` mới, **đừng** giải nén sang thư mục khác rồi cài như mới. Làm thế này để giữ nguyên dữ liệu:
1. Giải nén gói mới và **chép đè lên thư mục TaxFlow cũ** (chọn "Replace/Ghi đè"). Thư mục cũ có file `.env` (có thể bị ẩn) — **giữ nguyên file này**.
2. Bấm đúp `cai-dat-windows.bat` (hoặc `cai-dat-mac.command`) như lần đầu. Nó sẽ giữ dữ liệu và **không hỏi tạo tài khoản lại**.

**Nếu đã giải nén sang thư mục mới và gặp lỗi "Mật khẩu cơ sở dữ liệu không khớp":** chép file `.env` từ thư mục cũ sang thư mục mới (file ẩn: bật *View → Hidden items* trên Windows, hoặc `Cmd+Shift+.` trên Mac), rồi chạy lại.

**Nếu thư mục cũ đã bị xóa mất file `.env`** và bạn chưa nhập dữ liệu quan trọng, có thể xóa dữ liệu cũ để cài mới hoàn toàn (⚠️ *xóa sạch toàn bộ dữ liệu TaxFlow trên máy này, không khôi phục được*): mở PowerShell trong thư mục TaxFlow và chạy `docker compose down -v`, sau đó chạy lại file cài đặt và tạo tài khoản mới.

## 🔑 Quên mật khẩu?
Không sao, **dữ liệu của bạn không bị mất**. Làm như sau:
1. Mở **Docker Desktop**, đợi "Engine running".
2. Trong thư mục `TaxFlow`, bấm đúp **`quen-mat-khau-windows.bat`** (Mac: **`quen-mat-khau-mac.command`**).
3. Nhập **email** của tài khoản bạn đã tạo, rồi gõ **mật khẩu mới** hai lần (ít nhất 10 ký tự, có cả chữ và số; lúc gõ không hiện ký tự là bình thường).
4. Thấy dòng **"Xong"** là được. Mở `http://localhost:3000` và đăng nhập bằng mật khẩu mới.

Nếu báo *"Không tìm thấy tài khoản có email…"* nghĩa là bạn gõ sai email. Nếu cũng quên cả email: vào thư mục TaxFlow, mở Terminal/PowerShell tại đó và chạy `docker compose exec postgres psql -U taxflow -c "select email, \"fullName\" from users"` để xem danh sách email (chỉ hiện email, không hiện mật khẩu). Công cụ này cũng mở khóa tài khoản nếu bị khóa do nhập sai nhiều lần.

Với nhân viên khác quên mật khẩu: quản trị viên vào *Nhân viên & Team* → chọn người đó → *Đặt lại mật khẩu*.

## ⚠️ Giữ an toàn dữ liệu
* Dữ liệu nằm trong Docker trên máy bạn. **Không** dùng chức năng *"Reset to factory defaults"*, *"Clean / Purge data"* của Docker Desktop và không xóa các "Volumes" — việc này xóa sạch dữ liệu TaxFlow.
* **Sao lưu thường xuyên:** vào mục **Sao lưu** trong web → *Tạo bản sao lưu* → bấm biểu tượng tải xuống để lưu file về máy / USB / ổ đám mây. Nên làm hằng tuần.
* Đừng chia sẻ file `.env` trong thư mục TaxFlow (chứa mật khẩu hệ thống).
* Máy tính bị hỏng hoặc mất = mất dữ liệu nếu chưa có bản sao lưu bên ngoài.

## Muốn cả văn phòng cùng dùng?
Cách trên chạy cho **một máy**. Để nhiều người ở nhiều máy cùng dùng, cần cài TaxFlow lên **một máy chủ luôn bật** (máy trong văn phòng hoặc thuê máy chủ trên mạng), có địa chỉ riêng và HTTPS. Việc này cần thêm vài bước cấu hình (địa chỉ truy cập, chứng chỉ bảo mật, tường lửa) — nên nhờ người làm IT hoặc nhờ tôi chuẩn bị riêng cho bạn.

## Gặp lỗi? Thử theo bảng này

| Bạn thấy | Cách xử lý |
|---|---|
| "Chưa cài Docker" / "Docker chưa chạy" | Mở **Docker Desktop**, đợi "Engine running", rồi chạy lại file cài đặt. |
| Cửa sổ đen tắt ngay | Mở **Docker Desktop** trước. Nếu vẫn tắt, chụp màn hình và gửi cho người hỗ trợ. |
| Trang `localhost:3000` không mở được | Đợi thêm 1–2 phút sau khi báo XONG; kiểm tra Docker còn chạy; chạy lại file cài đặt. |
| Đăng nhập báo lỗi / bị đăng xuất liên tục | Chắc chắn bạn gõ `http://localhost:3000` (không phải `127.0.0.1`, không phải địa chỉ IP). |
| Quên mật khẩu | Làm theo mục **"Quên mật khẩu?"** ngay bên dưới. |
| Lỗi "port is already allocated" | Có phần mềm khác đang dùng cổng 3000/4000. Tắt phần mềm đó rồi chạy lại. |
| Cài rất chậm | Lần đầu tải ~4 GB nên chậm tùy mạng. Cứ để chạy. |

Khi nhờ hỗ trợ, hãy gửi **ảnh chụp màn hình cửa sổ đen** (không chứa mật khẩu của bạn).

## Một số điều cần biết về phiên bản hiện tại
* Email thông báo **chỉ gửi được khi cấu hình SMTP** (máy chủ email). Chưa cấu hình thì hệ thống ghi nhận "bỏ qua" chứ không giả vờ đã gửi; thông báo trong web vẫn hoạt động.
* Trợ lý AI trả lời theo các nhóm câu hỏi có sẵn dựa trên dữ liệu thật của bạn (không phải chatbot tự do).
* Cổng khách hàng (cho khách tự đăng nhập) chưa có giao diện.
* In/lưu PDF dùng nút **"In / PDF"** → chọn *Lưu dưới dạng PDF* trong hộp thoại in.
