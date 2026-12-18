# Dùng máy tính cá nhân làm "máy chủ" cho cả team

**Làm được.** Máy tính của bạn (Windows hoặc Mac) chạy TaxFlow, còn nhân viên vào bằng một địa chỉ web như `https://taxflow.tencongty.com` từ bất cứ đâu. Cách này dùng **Cloudflare Tunnel**: máy bạn tự nối ra Cloudflare, nên **không cần mở cổng trên router, không cần IP tĩnh**, và có HTTPS (khóa xanh) sẵn.

> ⚠️ **Mình chưa chạy thử cách này trên máy thật** (môi trường của mình không có Windows/Mac và không nối được Cloudflare). Các bước được viết theo tài liệu của Cloudflare và đã kiểm tra cú pháp, nhưng lần đầu bạn làm có thể gặp trục trặc — khi đó chụp màn hình gửi mình. Giao diện Cloudflare đổi theo thời gian nên tên mục có thể hơi khác.

## Trước khi làm, hãy hiểu rõ đánh đổi

| Điều | Hệ quả |
|---|---|
| Máy tính phải **bật và có mạng 24/7** (hoặc ít nhất trong giờ làm việc của cả team) | Tắt máy, mất điện, mất mạng, máy ngủ đông → **cả team không vào được**. |
| Dữ liệu nằm **trên ổ cứng máy bạn** | Ổ cứng hỏng mà chưa sao lưu = **mất hết**. Phải sao lưu (Phần 6). |
| Cần **một tên miền** | **Không miễn phí**: khoảng vài trăm nghìn đồng/năm tùy đuôi (mình chưa tra giá cụ thể). Gói Cloudflare thì miễn phí. |
| Lưu lượng đi qua Cloudflare | Cloudflare giải mã HTTPS để chuyển tiếp, nên về kỹ thuật họ "nhìn thấy" lưu lượng. Cân nhắc với dữ liệu khách hàng. Theo hiểu biết của mình, gói miễn phí giới hạn mỗi lần tải lên tối đa ~100 MB. |
| Mình không khuyên dùng **Tailscale gói miễn phí** | Gói đó [chỉ dành cho mục đích phi thương mại](https://tailscale.com/blog/pricing-v4), không hợp với văn phòng kế toán. |

Nếu chấp nhận được, làm tiếp. Nếu không, thuê VPS giá rẻ (xem `HUONG-DAN-DAT-LEN-MAY-CHU.md`).

---

## Phần 1 – Cài TaxFlow trên máy tính (nếu chưa)

Làm theo `HUONG-DAN-CAI-DAT.md`, cho tới khi vào được `http://localhost:3000` và đăng nhập thành công. **Chưa đạt bước này thì đừng làm tiếp.**

> Gợi ý: giải nén TaxFlow vào thư mục cố định như `C:\TaxFlow` và không di chuyển nó nữa.

## Phần 2 – Mua tên miền và đưa vào Cloudflare

1. Tạo tài khoản miễn phí ở **cloudflare.com**.
2. Có tên miền rồi thì chọn **Add a domain / Onboard a domain**, nhập tên miền, chọn gói **Free**.
   - Nếu tên miền mua ở nơi khác, Cloudflare sẽ đưa cho bạn **2 địa chỉ nameserver**; bạn vào trang quản lý tên miền ở nơi đã mua và **đổi nameserver** sang 2 địa chỉ đó. Đợi vài phút đến vài giờ cho tới khi Cloudflare báo **Active**.
   - Chưa có tên miền: có thể mua ngay trong Cloudflare (mục **Domain Registration**) nếu đuôi bạn muốn được hỗ trợ, như vậy khỏi đổi nameserver.

## Phần 3 – Tạo "đường hầm" (tunnel) và lấy token

1. Trong Cloudflare, vào **Zero Trust** (còn gọi Cloudflare One). Lần đầu nó hỏi đặt tên "team" (đặt gì cũng được) và chọn gói **Free**. *Mình chưa xác nhận được bước này có đòi thêm thẻ thanh toán không.*
2. Vào **Networks → Tunnels → Create a tunnel** → chọn **Cloudflared** → đặt tên `taxflow` → **Save tunnel**.
3. Ở màn hình "Install and run connectors", bạn sẽ thấy một **lệnh có chuỗi rất dài bắt đầu bằng `eyJ...`**. Đó là **token**. **Đừng chạy lệnh đó**; chỉ **sao chép toàn bộ chuỗi** (hoặc cả lệnh, script sẽ tự lấy phần token) để dùng ở Phần 4.
4. Bấm **Next** để sang phần **Public hostname** (hoặc **Published application / Route**), điền:
   - **Subdomain**: `taxflow` (hoặc tên bạn thích)
   - **Domain**: chọn tên miền của bạn
   - **Service – Type**: `HTTP`
   - **URL**: `web:3000`  ← gõ chính xác như vậy
5. **Save**. Địa chỉ cuối cùng của bạn sẽ là `https://taxflow.tên-miền-của-bạn`.

> Token giống như chìa khóa: ai có nó có thể chạy đường hầm của bạn. Đừng gửi lên nhóm chat chung hay đăng lên mạng.

## Phần 4 – Bật truy cập từ xa trên máy bạn

1. **Windows**: bấm đúp **`truy-cap-tu-xa-windows.bat`**. **Mac**: bấm đúp **`truy-cap-tu-xa-mac.command`**.
2. Gõ **1** rồi Enter.
3. Nhập tên miền con đầy đủ, ví dụ `taxflow.tencongty.com`.
4. Dán token (chuột phải hoặc Ctrl+V; trong cửa sổ đen sẽ không thấy gì lạ, cứ Enter).
5. Đợi khoảng 15 giây. Script in vài dòng nhật ký; **có dòng "Registered tunnel connection" là đã nối thành công**.

## Phần 5 – Thử và mời team

1. Dùng **điện thoại, tắt Wi-Fi, dùng 4G**, mở `https://taxflow.tên-miền-của-bạn` → thấy trang đăng nhập có khóa xanh là thành công. Đăng nhập bằng tài khoản quản trị bạn đã tạo.
2. **Từ giờ luôn dùng địa chỉ tên miền**, đừng dùng `localhost:3000` nữa (hệ thống chỉ chấp nhận đúng địa chỉ đã khai báo).
3. Mời nhân viên: menu **Nhân viên → Thêm nhân viên**; hệ thống hiện **mật khẩu tạm** một lần để bạn gửi riêng cho họ; họ phải đổi mật khẩu ở lần đăng nhập đầu. (Chưa gửi email mời vì chưa cấu hình SMTP.)

**Muốn quay về chỉ dùng trên máy mình:** chạy lại file `truy-cap-tu-xa-...` và chọn **2**.

### Giữ máy luôn chạy (Windows)
- **Settings → System → Power & battery → Screen and sleep** → đặt "Sleep" là **Never** khi cắm điện.
- Mở **Docker Desktop → Settings → General** → bật **Start Docker Desktop when you sign in**.
- Docker Desktop chỉ chạy khi bạn **đã đăng nhập Windows** (mình chưa xác nhận có cách nào khác). Sau khi máy khởi động lại (ví dụ do Windows Update), hãy đăng nhập lại; hệ thống sẽ tự chạy lại sau khoảng 1–2 phút.
- Nên nối máy bằng **dây mạng** thay vì Wi-Fi, và nếu được thì cắm qua **bộ lưu điện (UPS)**.
- Đặt **Active hours** trong Windows Update để máy không tự khởi động lại giữa giờ làm việc.

## Phần 6 – Sao lưu (rất quan trọng)

**Chạy tay:** bấm đúp **`sao-luu-windows.bat`** (Mac: mở Terminal trong thư mục TaxFlow và chạy `bash scripts/sao-luu-may-chu.sh`). Kết quả nằm trong thư mục **`backups`** (giữ 14 ngày): một file cơ sở dữ liệu `db-....sql.gz` và một file tài liệu `files-....tgz`.

**Tự động mỗi đêm (Windows)** — mở PowerShell và chạy một lần (giả sử TaxFlow ở `C:\TaxFlow`):

```bash
schtasks /Create /SC DAILY /ST 02:00 /TN "TaxFlow-SaoLuu" /TR "C:\TaxFlow\sao-luu-windows.bat" /F
```

### Tự động đẩy bản sao lưu lên Google Drive / OneDrive
1. Cài **Google Drive for desktop** hoặc **OneDrive** trên máy và đăng nhập (OneDrive thường đã có sẵn trong Windows).
2. Tạo một thư mục trong đó, ví dụ `C:\Users\TenBan\OneDrive\TaxFlow-backups`.
3. Mở file **`.env`** trong thư mục TaxFlow bằng Notepad (file ẩn: trong File Explorer chọn View → Show → Hidden items) và thêm một dòng, thay đúng đường dẫn của bạn:
   ```
   BACKUP_DIR=C:\Users\TenBan\OneDrive\TaxFlow-backups
   ```
4. Chạy `sao-luu-windows.bat` một lần để thử. File sao lưu sẽ nằm ngay trong thư mục đó và ứng dụng Drive/OneDrive tự tải lên mạng.

**Lưu ý:** bản sao lưu chứa **toàn bộ dữ liệu khách hàng, không mã hóa**. Khi để trên Drive/OneDrive, dữ liệu nằm trên máy chủ của Google/Microsoft; hãy bảo đảm điều này phù hợp với cam kết bảo mật với khách hàng của bạn, và bật xác thực 2 bước cho tài khoản Drive/OneDrive đó. Dung lượng miễn phí có hạn (thường vài GB đến 15 GB), bản sao lưu tăng dần theo lượng tài liệu. **Đừng bao giờ** đặt thư mục chạy của TaxFlow hoặc dữ liệu Docker trong thư mục đồng bộ Drive/OneDrive: đồng bộ có thể làm hỏng cơ sở dữ liệu.

> ⚠️ Thư mục `backups` mặc định nằm **cùng ổ cứng** với dữ liệu. Hãy **định kỳ chép nó sang ổ USB hoặc Google Drive/OneDrive** — nếu không, ổ cứng hỏng là mất cả hai.

---

## Gặp lỗi?

| Hiện tượng | Cách xử lý |
|---|---|
| Mở tên miền ra **lỗi 1033 / 502 / 530** | Đường hầm chưa nối. Kiểm tra máy đang bật, Docker Desktop đang chạy; xem `docker compose logs --tail 30 cloudflared`. Token sai thì chạy lại `truy-cap-tu-xa` và dán lại. |
| Mở tên miền ra **lỗi 404 hoặc "Bad gateway"** của Cloudflare | Ở Phần 3 bước 4, ô **URL** phải đúng `web:3000` và **Type = HTTP** (không phải HTTPS). |
| Đăng nhập xong **bị văng ra / báo lỗi** | Bạn đang vào bằng `localhost` hoặc địa chỉ khác tên miền đã nhập. Chỉ dùng đúng `https://tên-miền-đã-nhập`. |
| Máy bị khởi động lại, team không vào được | Đăng nhập Windows, mở Docker Desktop, đợi 1–2 phút. |
| Muốn đổi tên miền | Chạy lại `truy-cap-tu-xa`, chọn 1 và nhập tên miền mới (đồng thời sửa Public hostname trong Cloudflare). |

## Nên làm thêm (tùy chọn): khóa thêm một lớp đăng nhập
Cloudflare có tính năng **Access** cho phép chỉ những **email trong danh sách của team** mới mở được trang đăng nhập TaxFlow (gói Zero Trust Free [hỗ trợ tới 50 người dùng](https://www.cloudflare.com/plans/sase-zero-trust.md)). Rất nên bật nếu bạn lo ngại việc để trang đăng nhập công khai trên Internet. Nếu bạn muốn, nhờ mình viết hướng dẫn riêng cho phần này.

## Giới hạn thẳng thắn
- Một máy duy nhất, không dự phòng. Máy hỏng/mất điện = ngừng làm việc.
- Địa chỉ IP trong nhật ký kiểm toán có thể không phản ánh đúng IP thật của người dùng khi đi qua Cloudflare (mình chưa kiểm chứng).
- Email chưa gửi được cho tới khi bạn cấu hình SMTP trong file `.env`.
- Cổng khách hàng (Customer Portal) chưa được xây dựng.
