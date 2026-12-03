# Bảo mật Calendar_TVT

## 1. Ai có thể sửa ứng dụng?

Calendar_TVT chạy trên GitHub Pages, tức là một **trang tĩnh**.

- Người có đường link chỉ **tải về và chạy** mã trên máy họ. Họ không ghi được gì lên máy chủ, không sửa được mã gốc, và không xem được dữ liệu của người khác.
- Dữ liệu lịch của mỗi người nằm trong trình duyệt của chính người đó, trên Google Drive/OneDrive riêng, hoặc trong file sao lưu của họ.
- Người duy nhất sửa được ứng dụng là người **ghi được vào kho (repository) GitHub**. Vì vậy, bảo vệ thật sự nằm ở **tài khoản GitHub và cài đặt của kho** (mục 3).

> "Mã hoá" hay làm rối mã JavaScript **không** làm ứng dụng an toàn hơn. Trình duyệt phải đọc được mã thì mới chạy được, nên ai cũng xem được mã. Mã của ứng dụng không chứa mật khẩu hay khoá bí mật nào. Client ID của Google/Microsoft trong `js/config.js` là thông tin công khai theo thiết kế của OAuth.

## 2. Các lớp bảo vệ đã có trong ứng dụng

| Lớp | Cách làm |
|---|---|
| Chính sách nội dung (CSP) | Chỉ chạy mã của chính trang (`script-src 'self'`). Cấm plugin, cấm nhúng khung, cấm đổi `<base>`, tự nâng kết nối lên HTTPS. Không tải thư viện từ bên ngoài, nên không có nguy cơ bị CDN chèn mã. |
| Chống chèn mã (XSS) | Mọi nội dung người dùng nhập hoặc nạp từ file đều được thoát ký tự HTML trước khi hiển thị. Dữ liệu nhập được kiểm tra từng trường: màu đúng mã `#rrggbb`, ảnh chỉ nhận `data:image/png\|jpeg\|webp`, độ dài có giới hạn. |
| Chống nhúng trang giả | Trên `*.github.io`, ứng dụng từ chối chạy bên trong khung của trang khác. Thêm `no-referrer` để không lộ địa chỉ trang ra ngoài. |
| Khoá mã PIN | Mã PIN không lưu ở dạng rõ, chỉ lưu bản băm PBKDF2-HMAC-SHA-256 (310.000 vòng, muối ngẫu nhiên). So sánh theo thời gian hằng. Sai 5 lần thì phải chờ, thời gian chờ tăng gấp đôi sau mỗi lần sai. Ứng dụng tự khoá khi không dùng. |
| Mã hoá file sao lưu | Dùng AES-256-GCM với khoá suy ra từ mật khẩu bằng PBKDF2. File bị sửa dù chỉ 1 byte cũng bị từ chối khi mở. |
| Toàn vẹn file JSON | Mỗi file xuất ra có mã SHA-256. Khi phục hồi, ứng dụng báo nếu file đã bị sửa tay hoặc hỏng. |
| Đăng nhập đám mây | Dùng OAuth: Google cấp quyền `drive.file`, OneDrive dùng PKCE với AppFolder. Ứng dụng chỉ thấy file do chính nó tạo. Mã truy cập chỉ giữ trong phiên (sessionStorage). |
| Hoàn tác | Ứng dụng tự tạo bản sao lưu trước mỗi lần phục hồi, gộp, dọn trùng hoặc xoá, nên luôn hoàn tác được. |

**Giới hạn cần biết:** mã PIN chặn người khác mở ứng dụng trên máy của bạn. Nhưng nếu ai đó có toàn quyền trên máy (tài khoản Windows của bạn, công cụ dành cho lập trình viên), họ vẫn có thể đọc dữ liệu thô của trình duyệt. Hãy đặt mật khẩu cho máy tính và điện thoại.

## 3. Việc chủ kho GitHub cần tự làm (quan trọng nhất)

1. **Bật xác thực 2 lớp (2FA)** cho tài khoản GitHub: *Settings → Password and authentication → Two-factor authentication*. Nên dùng ứng dụng xác thực hoặc passkey, không dùng SMS. Cất kỹ mã khôi phục.
2. **Không thêm cộng tác viên có quyền ghi**: *Repo → Settings → Collaborators*, chỉ để lại chính bạn.
3. **Bảo vệ nhánh `main`**: *Repo → Settings → Rules → Rulesets → New branch ruleset*, áp dụng cho `main`, rồi bật:
   - *Restrict deletions* (cấm xoá nhánh)
   - *Block force pushes* (cấm ghi đè lịch sử)
   - *Require a pull request before merging* (tuỳ chọn, nếu muốn mọi thay đổi phải qua bước xem lại)
   - *Require status checks to pass*, chọn "Kiểm thử" (bộ kiểm thử tự động trong `.github/workflows/test.yml`)
4. **Pages chỉ triển khai từ `main`**:
   - *Settings → Pages → Source*: chọn nhánh `main`.
   - Nếu dùng GitHub Actions: *Settings → Environments → github-pages → Deployment branches*, chọn "Selected branches", chỉ để `main`.
   - Bật **Enforce HTTPS**.
5. **Giới hạn quyền của GitHub Actions**: *Settings → Actions → General → Workflow permissions*, chọn **Read repository contents** và bỏ chọn "Allow GitHub Actions to create and approve pull requests".
6. **Bật quét bí mật**: *Settings → Code security*, bật *Secret scanning* và *Push protection*, để GitHub chặn nếu lỡ đưa mật khẩu hoặc token lên kho.
7. **Không lưu token hay mật khẩu trong kho.** Nếu cần token (personal access token), hãy dùng loại *fine-grained*, chỉ cấp cho đúng 1 kho, có hạn dùng ngắn.
8. **Thỉnh thoảng kiểm tra lịch sử**: xem *Insights → Commits* và *Settings → Pages → deployments*. Nếu thấy thay đổi lạ, đổi mật khẩu ngay, thu hồi token, rồi quay về bản commit cũ.

## 4. Báo lỗi bảo mật

Nếu phát hiện lỗ hổng, hãy báo riêng cho chủ kho qua *Security → Report a vulnerability* (Private vulnerability reporting). Đừng mở issue công khai.
