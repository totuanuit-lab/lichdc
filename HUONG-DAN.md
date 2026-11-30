# Lịch DC (bản web HTML5 / PWA)

Ứng dụng lịch âm dương và lịch công việc, viết lại theo ý tưởng CalendarDC. Chạy trên **Chrome** và **Cốc Cốc**, cả máy tính và điện thoại (Android, iPhone). Cài được thành icon trên màn hình và **dùng được khi không có mạng**.

## Tính năng

- **Lịch tháng** có ngày âm (thuật toán Hồ Ngọc Đức, múi giờ Việt Nam), ngày lễ Việt Nam (dương và âm), can chi, tiết khí, giờ hoàng đạo.
- **Sự kiện**: theo dương lịch hoặc âm lịch, cả ngày hoặc có giờ, kéo dài nhiều ngày, lặp hằng ngày/tuần (chọn thứ)/tháng/năm, có địa điểm, ghi chú, màu, nhóm và nhắc trước.
- **Công việc**: danh sách việc hôm nay / 7 ngày / 30 ngày / quá hạn. Mỗi việc tick **đã xong** theo từng ngày, kèm thanh tiến độ.
- **Đếm ngược**, **lịch năm**, **ghi chú**, **đổi ngày âm ↔ dương**, tìm kiếm.
- **Đồng bộ một chạm với Google Drive hoặc OneDrive**, kèm sao lưu thủ công bằng file JSON và xuất **.ics**.
- **Trên điện thoại**: menu ẩn vào một nút nhỏ ở **cạnh phải màn hình**. Chạm vào nút, hoặc vuốt từ mép phải vào, để mở menu. Màn hình chính chỉ hiện nội dung lịch.

---

## 1. Đồng bộ đám mây: mở app → bấm "Đồng bộ" → xem

App đăng nhập Google hoặc Microsoft ngay trong trình duyệt và đọc/ghi một file `lich-dc.json`:
- **Google Drive**: file nằm ở thư mục gốc của Drive (*Drive của tôi*).
- **OneDrive**: file nằm ở `OneDrive › Ứng dụng › <tên app> › lich-dc.json`.

Bấm **Đồng bộ** thì app làm 3 việc: tải file mới nhất về, gộp với dữ liệu trên máy (bản sửa sau cùng thắng, việc đã xoá ở máy kia cũng bị xoá), rồi đẩy lên nếu máy này có thay đổi mới. Trên PC, sau mỗi lần sửa lịch app **tự đẩy lên mây**. Trên điện thoại, mở app lên là app tự đồng bộ nếu còn đăng nhập, hoặc anh/chị bấm **Đồng bộ ngay** trong menu cạnh màn hình.

Để Google/Microsoft cho phép app đăng nhập, anh/chị cần tạo **Client ID** một lần (miễn phí, khoảng 10 phút). Chỉ cần làm cho dịch vụ mình dùng. Trước đó phải có địa chỉ web của app (xem mục 2). Ví dụ địa chỉ: `https://ten-cua-ban.github.io/lich-dc/`. Địa chỉ chính xác của máy đang mở được hiện trong trang **Đồng bộ**, ở dòng "Redirect URI".

### 1a. Google Drive: lấy Google Client ID
1. Vào https://console.cloud.google.com, đăng nhập Gmail, bấm **Tạo dự án** (đặt tên ví dụ `Lich DC`).
2. Menu **APIs & Services → Library** → tìm **Google Drive API** → **Enable**.
3. **APIs & Services → OAuth consent screen** (hoặc *Google Auth Platform*): chọn **External**, điền tên app và email. Ở phần **Data access / Scopes**, thêm `.../auth/drive.file`. Ở **Audience / Test users**, thêm Gmail của anh/chị. Muốn khỏi giới hạn người dùng thử thì bấm **Publish app**. Quyền `drive.file` là quyền thường, không cần Google duyệt.
4. **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   - Application type: **Web application**
   - **Authorized JavaScript origins**: `https://ten-cua-ban.github.io`
   - **Authorized redirect URIs**: `https://ten-cua-ban.github.io/lich-dc/` (phải có dấu `/` ở cuối, đúng như dòng Redirect URI trong app)
5. Copy **Client ID** (dạng `1234…apps.googleusercontent.com`).

Với quyền `drive.file`, app chỉ thấy file do chính app tạo ra, không đọc được các file khác trong Drive. Vì vậy file `lich-dc.json` phải do app tạo: lần đầu bấm Đồng bộ trên PC thì app tự tạo file. Nếu anh/chị tự tải một file JSON lên Drive bằng tay, app sẽ không thấy file đó.

### 1b. OneDrive: lấy Microsoft Client ID
1. Vào https://portal.azure.com (đăng nhập bằng tài khoản Microsoft/Outlook, miễn phí) → tìm **App registrations** → **New registration**.
2. Name: `Lich DC`. Supported account types: chọn **Accounts in any organizational directory and personal Microsoft accounts**.
3. Redirect URI: chọn nền tảng **Single-page application (SPA)**, nhập `https://ten-cua-ban.github.io/lich-dc/` → **Register**.
4. Ở trang **Overview**, copy **Application (client) ID**.
5. (Tuỳ chọn) **API permissions → Add → Microsoft Graph → Delegated** → thêm `Files.ReadWrite.AppFolder`, `User.Read`, `offline_access`. Nếu bỏ qua bước này, app vẫn tự xin các quyền đó khi đăng nhập lần đầu.

### 1c. Điền Client ID
- **Cách khuyên dùng**: mở file `js/config.js`, dán vào `googleClientId` hoặc `microsoftClientId`, rồi tải lên GitHub. Như vậy mọi thiết bị dùng chung cấu hình, không phải gõ lại.
- **Hoặc**: trong app vào **Đồng bộ & cài đặt** → chọn dịch vụ → dán Client ID vào ô (lưu riêng cho từng máy).

Client ID không phải mật khẩu, để công khai là bình thường. App không có máy chủ riêng: dữ liệu đi thẳng giữa trình duyệt và Google/Microsoft.

### 1d. Dùng hằng ngày
- **PC**: mở app → **Đồng bộ** → đăng nhập lần đầu → nhập lịch. Mỗi lần sửa, app tự đẩy lên mây sau khoảng 2 giây.
- **Điện thoại**: mở app → chạm nút cạnh phải → **Đồng bộ ngay** → xem lịch.
- **Đăng nhập lại**: Google giữ phiên đăng nhập 1 giờ, OneDrive khoảng 24 giờ. Hết hạn thì bấm Đồng bộ, app chuyển sang trang đăng nhập rồi tự quay về và đồng bộ tiếp. Thường chỉ cần chọn tài khoản, không phải gõ lại mật khẩu.
- Muốn điện thoại chỉ để xem: bật **Chế độ chỉ xem** trong trang Đồng bộ. Khi đó mỗi lần đồng bộ, điện thoại nạp nguyên bản trên mây và không đẩy gì lên.

---

## 2. Đưa app lên mạng miễn phí (GitHub Pages)

App cần chạy qua **https** để cài được và để đăng nhập Google/Microsoft.

1. Tạo tài khoản tại https://github.com.
2. **New repository**, tên ví dụ `lich-dc`, chọn **Public** → **Create**.
3. Bấm **uploading an existing file**, kéo **toàn bộ nội dung** thư mục app (`index.html`, `sw.js`, `manifest.webmanifest`, các thư mục `css`, `js`, `icons`) vào → **Commit changes**.
4. **Settings → Pages** → Source: **Deploy from a branch**, Branch `main`, thư mục `/ (root)` → **Save**.
5. Khoảng 1 phút sau, app có tại `https://<tên-github>.github.io/lich-dc/`. Dùng địa chỉ này khi tạo Client ID ở mục 1.

Dữ liệu lịch **không** nằm trên GitHub. GitHub chỉ chứa mã nguồn app. Dữ liệu nằm trên máy của anh/chị và trong Drive/OneDrive.

## 3. Tạo icon trên màn hình
- **Android (Chrome / Cốc Cốc)**: mở địa chỉ app → menu ⋮ → **Cài đặt ứng dụng** / **Thêm vào màn hình chính**.
- **iPhone/iPad**: mở bằng **Safari** → nút **Chia sẻ** → **Thêm vào MH chính**. Trên iPhone, Chrome và Cốc Cốc cũng có mục *Thêm vào MH chính* trong menu Chia sẻ.
- **Laptop (Chrome / Cốc Cốc / Edge)**: biểu tượng **Cài đặt** ở cuối thanh địa chỉ, hoặc menu ⋮ → *Lưu và chia sẻ → Cài đặt trang dưới dạng ứng dụng* (hay *Tạo lối tắt*, nhớ tick *Mở dưới dạng cửa sổ*).

## 4. Cập nhật phiên bản
Sửa file xong, tăng `VERSION` trong `sw.js` (ví dụ `lichdc-v1.1.1`) rồi tải lên lại. Các máy sẽ nhận bản mới ở lần mở sau.

Chạy thử trên máy: trong thư mục app chạy `python -m http.server 8080` rồi mở http://localhost:8080. Nếu muốn thử đăng nhập trên máy, thêm `http://localhost:8080/` vào Redirect URI ở Google/Azure.

## 5. Sao lưu thủ công (không cần Client ID)
Trang **Đồng bộ** vẫn có **Tải file .json** và **Chọn file .json…**. Anh/chị có thể lưu file vào thư mục Google Drive/OneDrive trên PC, rồi trên điện thoại chọn file đó qua trình chọn file (mục Drive/OneDrive). Cách này chậm hơn nhưng không phải cài đặt gì.

## 6. Lưu ý
- **Nhắc việc**: thông báo chỉ hiện khi app đang mở. Nếu cần chuông nhắc chắc chắn, dùng **Xuất .ics** để đưa lịch vào ứng dụng Lịch của điện thoại.
- **Xoá dữ liệu trình duyệt** sẽ xoá lịch trên máy đó. Bản trên Drive/OneDrive vẫn còn, chỉ cần bấm Đồng bộ để nạp lại.
- **Lỗi `redirect_uri_mismatch`** (Google) hoặc **`AADSTS50011`** (Microsoft): địa chỉ đăng ký chưa khớp. Copy đúng dòng Redirect URI hiện trong app, nhớ cả dấu `/` cuối.
- **Lỗi `access_denied` / "app chưa được xác minh"** (Google): thêm Gmail của anh/chị vào Test users hoặc bấm Publish app (mục 1a, bước 3).

## 7. Bản một file `LichDC.html`
`LichDC.html` gói toàn bộ app (giao diện, CSS, JavaScript, icon) trong **một file duy nhất**.
- **Mở trực tiếp** (nhấp đúp, mở bằng Chrome / Cốc Cốc): xem lịch, âm lịch, thêm/sửa sự kiện, công việc, ghi chú, đổi ngày, xuất/nhập file JSON, xuất .ics đều chạy được, không cần mạng. Dữ liệu lưu trong trình duyệt của máy đó.
- **Không chạy khi mở từ file**: đăng nhập Google Drive/OneDrive (Google/Microsoft chỉ chấp nhận địa chỉ https đã đăng ký) và cài thành app (PWA). Muốn dùng hai chức năng này thì đưa **bộ thư mục đầy đủ** lên GitHub Pages như mục 2.
- Trên điện thoại, mở file HTML trực tiếp thường bị hạn chế (Android/iPhone hay mở bằng trình xem file, không lưu được dữ liệu). Với điện thoại nên dùng bản đưa lên mạng.

## Định dạng file JSON
```json
{
  "app": "CalendarDC-Web", "schema": 1, "exportedAt": "2026-11-30T08:00:00.000Z",
  "events": [{
    "id": "…", "title": "Họp giao ban", "date": "2026-12-01", "endDate": "",
    "calType": "solar", "lunar": {"d": 2, "m": 11, "y": 2026, "leap": 0},
    "allDay": false, "start": "08:00", "end": "09:00",
    "repeat": {"freq": "weekly", "interval": 1, "weekdays": [1], "until": ""},
    "category": "work", "color": "#1565c0", "remind": 15, "location": "", "note": "",
    "countdown": false, "done": {"2026-12-01": true}, "createdAt": 0, "updatedAt": 0
  }],
  "notes": [], "deleted": {}
}
```

## Cấu trúc thư mục
```
index.html             giao diện
css/styles.css         kiểu dáng (PC: thanh tab; điện thoại: menu ẩn cạnh màn hình)
js/config.js           ĐIỀN CLIENT ID Ở ĐÂY
js/cloud.js            đăng nhập & đọc/ghi Google Drive, OneDrive
js/app.js              giao diện, đồng bộ, ICS, nhắc việc
js/lunar.js            âm lịch, can chi, tiết khí, giờ hoàng đạo
js/recurrence.js       sự kiện lặp
js/store.js            lưu trữ, xuất/nhập/gộp JSON
js/holidays.js         ngày lễ Việt Nam
sw.js                  chạy offline
manifest.webmanifest   thông tin cài đặt
icons/                 biểu tượng
mau-du-lieu.json       dữ liệu mẫu để thử
LichDC.html            bản một file (mở trực tiếp không cần cài)
```
