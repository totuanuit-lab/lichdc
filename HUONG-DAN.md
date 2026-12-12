# Calendar_TVT (trước đây: Lịch DC) — bản web HTML5 / PWA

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

## 8. Sự kiện chuyển từ CalendarDC cũ
File `lich-dc-tu-CalendarDC.json` chứa **392 sự kiện** lấy từ dữ liệu CalendarDC anh/chị gửi (`database/dcdata.db`, `dcevent.db`):
- **22 sự kiện âm lịch**: Tết Nguyên Đán, Giỗ Tổ Hùng Vương, Rằm Trung Thu, Vu Lan, Ông Táo, các lễ hội... Các sự kiện này lặp hằng năm theo ngày âm.
- **370 sự kiện dương lịch**: ngày lễ, kỷ niệm, sự kiện lịch sử, lịch nghỉ lễ từng năm 2021–2023, và đếm ngược "Sinh nhật" 22/09.
- Mỗi sự kiện có nhãn rõ ràng: **ÂM d/m** (tím) hoặc **DƯƠNG** (cam). Trên lưới lịch, sự kiện âm có biểu tượng 🌙 và viền chấm. Trang Công việc có bộ lọc *Chỉ âm lịch / Chỉ dương lịch*.
- Nhóm: **Ngày lễ** (đỏ, gồm ngày nghỉ) và **Sự kiện lịch sử**.

Cách nạp: vào **Đồng bộ & cài đặt → Nạp sự kiện từ CalendarDC cũ**. Bản `LichDC.html` có sẵn dữ liệu bên trong. Bản đưa lên mạng đọc file `lich-dc-tu-CalendarDC.json` đặt cạnh `index.html`. Bấm lại nhiều lần cũng không bị trùng. Cũng có thể dùng **Chọn file .json…** để chọn file này.

Bảng sự kiện cá nhân (`event`) và ghi chú (`note`) trong CalendarDC cũ đang **trống**, nên không có lịch hẹn riêng nào để chuyển. Nếu anh/chị còn bản CalendarDC khác (máy khác, hoặc bản sao lưu `.zip` của chương trình), gửi lên để chuyển tiếp.

Vì app mới cũng tự hiện ngày lễ Việt Nam, sau khi nạp có thể thấy một số ngày lễ lặp lại hai lần. Muốn tránh, tắt **Hiện ngày lễ Việt Nam** trong trang Đồng bộ.

## 9. Quy đổi ngày âm ↔ dương
- Tab **Đổi ngày** (trên điện thoại: menu cạnh màn hình → *Đổi ngày âm dương*): đổi dương → âm (kèm can chi ngày/tháng/năm, tiết khí), đổi âm → dương (có tuỳ chọn tháng nhuận), và **bảng tháng âm trong năm** (ngày mùng 1 của từng tháng, tháng đủ/thiếu, tháng nhuận). Bấm vào ngày trong bảng để mở trên lịch.
- Khi thêm sự kiện, chọn **🌙 Âm lịch** để gõ thẳng ngày/tháng/năm âm. App tự đổi sang ngày dương tương ứng.
- Chạm vào bất kỳ ngày nào trên lịch: khung bên cạnh hiện đầy đủ ngày âm, can chi và giờ hoàng đạo.

## 10. Nhóm sự kiện (tự quản lý)
Nhóm có sẵn: Công việc, Giỗ, Sinh nhật, Lãi ngân hàng, Thăm khám bệnh, Họp, Công tác, Cá nhân, Ngày lễ, Sự kiện lịch sử, Giảng dạy, Việc khác.
- Mở **Quản lý nhóm** bằng nút ⚙ cạnh ô *Nhóm* khi thêm sự kiện, hoặc trong trang Đồng bộ / Thống kê / menu điện thoại.
- Trong đó có thể **thêm nhóm mới** (VD "Đóng tiền điện"), **đổi tên**, **đổi màu**, **đưa lên trên** (↑), **xoá**. Khi xoá một nhóm, các sự kiện của nhóm đó chuyển sang "Việc khác". Nhóm "Việc khác" không xoá được.
- Danh sách nhóm được đồng bộ cùng file JSON / đám mây, nên PC và điện thoại dùng chung.
- **Icon nhóm**: mỗi nhóm có một biểu tượng (💼 Công việc, 🕯️ Giỗ, 🎂 Sinh nhật, 🏦 Lãi ngân hàng, 🏥 Khám bệnh, 🎓 Giảng dạy…). Đổi icon bằng ô chọn ở đầu mỗi dòng trong Quản lý nhóm. Icon hiện trên lịch tháng (điện thoại hiện icon thay cho vạch màu), danh sách công việc, ô lọc, bản in/ảnh xuất và thống kê.
- Tab **Công việc** có hàng nút icon nhóm để **lọc nhanh** bằng một chạm.

## 11. Ảnh đính kèm
- Trong hộp thoại sự kiện có mục **📎 Ảnh đính kèm**: **📷 Chụp ảnh** (điện thoại mở camera) hoặc **🖼 Chọn ảnh** (chọn được nhiều ảnh, tối đa 12 ảnh mỗi sự kiện).
- App tự **thu nhỏ** ảnh (cạnh dài tối đa 1024 px), **nén WebP** (trình duyệt cũ thì dùng JPEG), nhắm khoảng 50–120 KB mỗi ảnh. Ví dụ: ảnh chụp 4000×3000 nặng 870 KB còn **45 KB**. App cũng **đóng nhãn ngày** (dd/mm/yyyy) ở góc ảnh. Ngày trên nhãn lấy theo ô *Ngày ghi trên ảnh*, mặc định là ngày của sự kiện.
- Ảnh được lưu ở kho riêng của trình duyệt (IndexedDB), không làm chậm app. Khi xuất JSON hoặc đồng bộ đám mây, ảnh được gửi kèm để máy khác cũng xem được. Chạm vào ảnh để xem lớn hoặc tải về.

## 12. Tìm kiếm, in và xuất danh sách
- Nút **⌕ Tìm kiếm**: gõ từ khoá và/hoặc lọc theo **nhóm**, **âm/dương lịch**, **khoảng thời gian** (30 ngày tới, 3 tháng, 12 tháng, 90 ngày qua).
- Khi có kết quả: **🖨 In / Xuất PDF** mở hộp thoại in, chọn máy in hoặc *Lưu dưới dạng PDF*. Bảng gồm ngày dương, ngày âm, nhãn ÂM/DƯƠNG, nhóm, giờ, ghi chú và ảnh. **🖼 Xuất ảnh PNG** tạo một ảnh dài chứa toàn bộ danh sách. Trên điện thoại, nút này mở menu chia sẻ (Zalo, Drive…).

## 13. Thống kê
Tab **Thống kê** (điện thoại: menu → 📊 Thống kê):
- Chọn **Tháng / Quý / Năm**, bấm ‹ › để lùi hoặc tiến từng kỳ.
- Ô tổng hợp: tổng số việc (so với kỳ trước), tỉ lệ đã hoàn thành, nhóm làm nhiều nhất.
- **Biểu đồ thanh**: xếp hạng các nhóm theo số lần. Phần màu đậm trong thanh là số việc đã xong.
- **Biểu đồ cột**: phân bố theo ngày (tháng), theo tháng (quý, năm), mỗi cột chia màu theo nhóm. Rê chuột hoặc chạm vào cột để xem chi tiết.
- Mặc định không tính *Ngày lễ* và *Sự kiện lịch sử*. Tick ô tương ứng nếu muốn tính cả. Có thể chọn **Chỉ tính việc đã xong**.

## 14. Giảng dạy (thời khóa biểu tự sinh)
Tab **Giảng dạy** (điện thoại: menu → 🎓 Giảng dạy).

**Thêm học phần**: bấm **＋ Thêm học phần** rồi nhập đủ thông tin như trên thời khóa biểu: học phần, số tiết (tín chỉ), giáo viên, lớp, nơi học, GV chủ nhiệm, sĩ số, phòng, học kỳ, năm học, buổi (Sáng/Chiều/Tối) và giờ.
- **Tổng số tiết** và **Bắt đầu từ tiết số**: ví dụ học phần 45 tiết, tháng trước đã dạy đến tiết 37 thì nhập bắt đầu từ tiết 38.
- **Số tiết mỗi buổi** (thường là 4). Nếu buổi đầu khác (ví dụ 5 tiết) thì nhập vào ô *Số tiết buổi đầu*.
- **Ngày bắt đầu** và **Dạy vào các thứ** (ví dụ Thứ 2 + Thứ 3).
- Ứng dụng tự sinh các buổi tiếp theo, số tiết tự tịnh tiến (1-5, 6-9, 10-13 …) cho đến khi đủ tổng số tiết. Buổi cuối được ghi **Kết thúc**.
- Phần **Xem trước** cho thấy số buổi, ngày kết thúc và **cảnh báo đụng lịch** (buổi trùng giờ với sự kiện khác hoặc với lớp khác bị tô đỏ, ghi rõ trùng với việc gì) trước khi bấm **Lưu & sinh lịch**.
- Ngày nghỉ lễ, Tết và các ngày trong danh sách **🎌 Ngày nghỉ lễ** (mục 15) được bỏ qua tự động (có thể tắt). Ô *Ngày nghỉ / dời* để nhập thêm ngày không dạy.

**Xoá / nghỉ một buổi**: trong bảng bấm nút 🗑 ở buổi đó (hoặc mở buổi trên lịch rồi bấm *Xoá*). Ứng dụng hỏi:
- **OK** = xoá và **tịnh tiến lại số tiết**: tiết của buổi đó chuyển sang buổi kế tiếp, lịch kéo dài thêm.
- **Huỷ** rồi **OK** = chỉ xoá buổi đó, giữ nguyên số tiết. Thẻ học phần sẽ báo *thiếu tiết*; khi cần, bấm **↻ Cập nhật số tiết** để tịnh tiến lại. Tick ô ✓ khi đã dạy xong buổi. Thẻ học phần hiện tiến độ (đã dạy/tổng tiết), buổi tới và ngày kết thúc.

**Lọc và in**: lọc theo **Lớp, Môn, Phòng, Học kỳ, Tháng** (bấm *Tất cả* để xem mọi tháng). Bảng hiện đúng mẫu: tiêu đề cơ quan, THỜI KHÓA BIỂU THÁNG …, học kỳ, lớp, GVCN, sĩ số, danh sách học phần, rồi bảng Tuần | Ngày | Thứ | Buổi | Môn học | Giáo viên | Phòng. Bấm **🖨 In / PDF** (chọn *Lưu dưới dạng PDF* để ra file PDF) hoặc **🖼 Xuất ảnh PNG**. Sửa tiêu đề cơ quan ở mục *Tiêu đề cơ quan trên thời khóa biểu*.

**Mẫu có sẵn**: nút **Nạp TKB lớp 04THA4 (mẫu)** nạp đúng thời khóa biểu tháng 11/2026 trong ảnh (Thiết kế và xây dựng mạng LAN tiết 38-45; An toàn và bảo mật mạng 45 tiết, buổi đầu 5 tiết, tự nghỉ 24/11 Ngày Văn hóa Việt Nam), tự sinh tiếp sang tháng 12 đến khi kết thúc 15/12/2026.

Các buổi dạy là sự kiện nhóm **Giảng dạy**, nên hiện trên lịch tháng, Công việc, Tìm kiếm, Thống kê và được đồng bộ cùng file JSON (gồm cả học phần). Nếu sửa trực tiếp một buổi trên lịch thì lần bấm *Sửa / sinh lại* học phần sau sẽ ghi đè thay đổi đó.

## 15. Quản lý ngày nghỉ lễ
Mở bằng nút **🎌 Ngày nghỉ lễ** ở tab Giảng dạy, tab Đồng bộ, hoặc menu điện thoại.
- Sẵn có: **24/11 Ngày Văn hóa Việt Nam** và **20/11 Ngày Nhà giáo Việt Nam** (hằng năm, nghỉ). Sửa hoặc xoá được.
- Thêm ngày nghỉ: tên, **Dương lịch** hoặc **Âm lịch**, ngày/tháng, **số ngày nghỉ** (ví dụ Tết của trường: 28/12 âm lịch, 10 ngày), **Lặp lại hằng năm** hoặc chỉ một lần (nhập năm).
- Bỏ tick **Nghỉ** nếu chỉ muốn ghi nhớ ngày kỷ niệm mà vẫn xếp lịch dạy.
- Ngày nghỉ hiện màu đỏ trên lịch tháng. Sau mỗi lần thêm, sửa, xoá, ứng dụng hỏi có **sinh lại lịch giảng dạy** không: các buổi trùng ngày nghỉ được bỏ và số tiết tự dời sang buổi sau.
- Ngày nghỉ theo luật (Tết Dương lịch, Tết Nguyên Đán, Giỗ Tổ, 30/4, 1/5, 2/9) luôn được áp dụng. Danh sách ngày nghỉ được đồng bộ cùng file JSON.

## 16. Các kiểu xem lịch
Trên PC: bấm tab **Lịch**, rồi chọn kiểu xem trên thanh bên dưới. Trên điện thoại: mở menu ở cạnh phải màn hình.
- **Lịch trang chủ**: lịch tháng như cũ, kèm thông tin ngày đang chọn.
- **Lịch bloc**: lịch lốc từng tờ với ngày dương thật to, thứ, ngày/tháng/năm âm lịch, can chi ngày và tháng, tiết khí, giờ hoàng đạo, ngày lễ, một câu ca dao/tục ngữ mỗi ngày, và danh sách việc trong ngày. Vuốt trái/phải (hoặc bấm ‹ ›) để lật sang ngày khác.
- **Lịch 1 ngày**, **Lịch cột 3 ngày**, **Lịch theo tuần**: lưới theo giờ. Các việc nằm đúng khung giờ, việc trùng giờ được xếp cạnh nhau. Việc cả ngày và ngày nghỉ hiện ở hàng "Cả ngày", vạch đỏ là giờ hiện tại. Bấm vào một ô trống để thêm việc đúng giờ đó, bấm vào tiêu đề ngày để mở lịch 1 ngày.
- **Lịch trình tháng**: danh sách từng ngày trong tháng có việc hoặc ngày lễ. Có thể tick *Hiện cả ngày trống*.
- **Danh sách sự kiện**: toàn bộ sự kiện chia thành *Sắp tới* và *Đã qua*. Lọc bằng nút icon nhóm, ô tìm chữ, hoặc âm/dương lịch.
- **Đến ngày**: nhảy tới một ngày dương hoặc **âm lịch** (ví dụ Rằm tháng Giêng 2027). Có nút nhanh +7, +30, +100 ngày và cho biết còn bao nhiêu ngày nữa. Ở các kiểu xem ngày/tuần, bấm vào tiêu đề trên cùng cũng mở Đến ngày.

## 17. Sao lưu & phục hồi, lịch sử nâng cấp (v1.7)
Trang **Đồng bộ → 3. Sao lưu & phục hồi**:
- Ứng dụng **tự chụp bản sao lưu trên máy** mỗi ngày và trước mỗi thao tác lớn (nhập file, đồng bộ đám mây, phục hồi, xoá toàn bộ, nạp mẫu, sinh lại lịch dạy, xoá học phần). Chọn số bản giữ lại (10–50). Bấm **📸 Tạo bản sao lưu ngay** khi muốn chụp tay.
- **Xem & phục hồi**: hiện bảng so sánh với dữ liệu đang có (số sự kiện mới, khác phiên bản, sẽ mất) rồi chọn **Thay thế** hoặc **Gộp**. Sau khi phục hồi có nút **Hoàn tác** ở dưới màn hình.
- **♻ Phục hồi từ file .json**: dùng cho file đã xuất trước đó. Nhập file thông thường (mục 2) giờ cũng hiện màn hình xem trước này.
- **Kiểm tra toàn vẹn**: file xuất từ v1.7 có mã SHA-256. Nếu file bị sửa tay hoặc hỏng, ứng dụng cảnh báo trước khi phục hồi. File từ phiên bản cũ vẫn nạp được và được tự chuyển sang định dạng mới.
- Bản sao lưu trên máy nằm trong trình duyệt của máy đó. Vẫn nên xuất file JSON lên Google Drive/OneDrive định kỳ để phòng hỏng máy.
- Xoá toàn bộ dữ liệu giờ giữ lại danh sách nhóm và ngày nghỉ, và có thể hoàn tác.

**Lịch sử nâng cấp**: menu → 🆕 Lịch sử nâng cấp (hoặc nút ở trang Đồng bộ). Trang này liệt kê các phiên bản và cho biết số liệu dữ liệu, dung lượng đã dùng, trạng thái *lưu trữ bền vững*. Trên iPhone, nếu trạng thái là *Chưa*, hãy cài ứng dụng ra màn hình chính để Safari không tự xoá dữ liệu.

**Lịch dạy**: hộp thoại học phần có ô *Giữ nguyên các buổi đã qua*. Khi thêm hay sửa ngày nghỉ, các buổi trước hôm nay không bị xê dịch nữa.

## 18. Nhắc việc khi tắt app, lưu trữ, bảo mật (v1.8)
- **Nhắc việc khi app đang tắt:** trình duyệt web không được phép tự bật báo thức khi trang đã đóng. Cách chắc chắn nhất: tab **Đồng bộ → Khác → ⏰ Gửi nhắc việc sang lịch điện thoại (.ics)**. Chọn *90 ngày tới* và báo thức mặc định (ví dụ trước 30 phút), bấm **Tạo file .ics**, rồi mở file: iPhone thêm vào ứng dụng Lịch, Android mở bằng Google Calendar, PC mở bằng Outlook. Từ đó điện thoại tự báo đúng giờ kể cả khi Calendar_TVT tắt. Khi lịch thay đổi nhiều, gửi lại. Mỗi việc có mã riêng nên Google/Outlook thường cập nhật thay vì nhân đôi; nếu ứng dụng Lịch của bạn bị trùng, hãy xoá bản cũ trước khi nhập lại.
- **Android đã cài app:** sau khi bật thông báo, Chrome có thể gửi một thông báo tóm tắt việc trong ngày cả khi app đóng (tần suất do Chrome quyết định, thường 1 lần/ngày).
- **iPhone:** khi mở bằng Safari mà chưa cài, app hiện banner hướng dẫn **Chia sẻ → Thêm vào MH chính**. Cài ra màn hình chính để iOS không xoá dữ liệu của trang web sau 7 ngày không mở.
- **Nhắc sao lưu:** nếu quá 7 ngày chưa xuất file hay đồng bộ đám mây, app hiện banner **Xuất file ngay**. Bản sao lưu tự động chỉ nằm trên máy, nên vẫn cần một bản trên Drive/OneDrive.
- **Dung lượng:** dữ liệu chính lưu trong IndexedDB (không còn giới hạn 5 MB); localStorage chỉ giữ bản dự phòng.
- **Đồng bộ nhiều máy:** mốc thời gian sửa dùng đồng hồ logic, nên máy chạy sai giờ không đè được bản mới. Nếu cùng một việc bị sửa trên hai máy giữa hai lần đồng bộ, app báo tên việc đó; bản sửa sau được giữ, bản còn lại nằm trong *Sao lưu → "Trước khi đồng bộ đám mây"*.
- **Lịch dạy:** ghi chú, phòng, giờ bạn sửa tay ở một buổi dạy được giữ lại khi bấm *Sửa / sinh lại* (miễn buổi đó vẫn rơi vào cùng ngày).
- **Bảo mật:** mã đăng nhập Google/OneDrive chỉ giữ trong phiên trình duyệt; trang có Content-Security-Policy chặn chạy mã lạ.
- **Bàn phím:** Tab để di chuyển, Enter để mở sự kiện trong lưới giờ, ← → để đổi tháng, N để thêm việc.

## 18b. Nhập lịch từ file .ics (v1.8.2)
Tab **Giảng dạy → 📥 Nhập lịch dạy (.ics)**, hoặc **Đồng bộ → Khác → 📥 Nhập lịch từ file .ics**. Nhận file xuất từ Google Calendar, Outlook, GioDayPro…
- Mục có tiêu đề dạng `Lớp Môn (tiết a-b)`, ví dụ `04THA2 An toàn và bảo mật mạng (tiết 42-45)`, tự thành buổi dạy trong nhóm **Giảng dạy**. Các buổi cùng lớp và môn gộp thành một học phần; tổng tiết lấy theo tiết lớn nhất. Địa điểm `TH02 – Krông Pắc` được tách thành phòng và cơ sở.
- Học phần nhập từ file giữ đúng ngày giờ từng buổi; nút *Sửa / sinh lại* không xếp lại lịch.
- Học phần đã có cùng lớp và môn được thay bằng lịch trong file. Nạp lại file mới hơn sẽ cập nhật, không nhân đôi.
- Mục khác vào nhóm *Việc khác*, giữ báo thức và quy tắc lặp đơn giản.

## 18c. Bật/tắt nhóm sự kiện, giao diện mới (v1.9)
- Ngay trên lịch có thanh **Hiển thị**. Bấm từng nút để bật/tắt nhóm: 👤 Việc của tôi, 🎓 Giảng dạy, 🎉 Lễ, kỷ niệm VN, 🌙 Lễ tết âm lịch, 📜 Sự kiện lịch sử, 🌍 Ngày quốc tế, 🏮 Ngày lễ trên lịch. Nút đang tắt có chữ gạch ngang.
- Mẫu nhanh: **Tất cả**, **Gọn mắt** (ẩn ngày quốc tế và lịch sử), **Chỉ việc của tôi**, **Chỉ giảng dạy**. Lựa chọn được nhớ trên máy. Mặc định ẩn Ngày quốc tế.
- Ngày có sự kiện bị ẩn: khung "Lịch trong ngày" ghi "+N sự kiện thuộc nhóm đang ẩn · Hiện tất cả".
- Giao diện dùng phông Be Vietnam Pro (có sẵn trong app, chạy cả khi offline), tự đổi sáng/tối theo máy. Mỗi học phần một màu riêng.

## 18d. Đồng bộ lịch dạy với GioDayPro (v1.10)

Tab **Giảng dạy** có 3 nút:

- **📥 Nhập lịch .ics**: trong GioDayPro mở tab *Thời khóa biểu* → **Xuất lịch .ics**, rồi nạp file đó vào đây. Các buổi vào nhóm *Giảng dạy*, mỗi học phần một màu. Mỗi buổi được nhận theo mã UID của GioDayPro, nên nạp lại bao nhiêu lần cũng chỉ cập nhật (buổi đổi ngày/phòng được sửa, buổi đã xoá bên GioDayPro bị bỏ), không nhân đôi. Ghi chú bạn tự viết, dấu "đã dạy" và ảnh đính kèm của từng buổi được giữ nguyên; buổi bạn thêm tay ở Calendar_TVT không bị xoá.
- **📤 Xuất lịch .ics**: xuất các buổi dạy (theo bộ lọc *Lớp*/*Môn* đang chọn, để trống là tất cả) ra .ics cùng định dạng GioDayPro: `Lớp Môn (tiết a-b)`, địa điểm `Phòng – Cơ sở`, giữ UID gốc, nhắc trước 60 phút. Mở được bằng Google Calendar, Outlook, Lịch iPhone/Android, và nạp lại vào Calendar_TVT trên máy khác.
- **📤 Xuất cho GioDayPro (.csv)**: GioDayPro **chưa có chức năng nhập .ics**, chỉ nhập được Excel/.csv theo mẫu *Mau_Nhap_LichDay_GioDayPro.xlsx*. Nút này xuất .csv đúng các cột của mẫu đó. Trong GioDayPro vào **Nhập dữ liệu** → kéo thả file .csv. GioDayPro tự kiểm tra từng dòng: buổi đã có thì bỏ qua, buổi mới thì nhập, buổi đụng lịch thì báo lỗi đúng ô.

Lưu ý: GioDayPro chỉ nhập khi **toàn bộ** các dòng hợp lệ. Nếu báo đụng lịch (VD các buổi bù chưa xếp ngày), hãy sửa ngày/giờ buổi đó trong Calendar_TVT hoặc chọn bộ lọc lớp khác rồi xuất lại.

## 18e. Phục hồi không sinh dữ liệu trùng (v1.11)

- **Gộp thông minh theo nội dung**: khi gộp, phục hồi hay đồng bộ đám mây, ứng dụng nhận ra các mục *cùng nội dung nhưng khác mã* (thường do nhập nhiều bản sao lưu từ nhiều máy, hoặc tạo cùng một việc trên 2 máy):
  - Sự kiện: cùng tên (không phân biệt hoa thường, dấu cách), cùng ngày, cùng giờ, cùng kiểu lặp.
  - Buổi dạy: cùng học phần (lớp + môn), cùng ngày, cùng tiết bắt đầu.
  - Học phần cùng lớp + môn; nhóm cùng tên; ghi chú cùng tiêu đề + nội dung; ngày nghỉ cùng ngày + tên.
  Mỗi nhóm trùng chỉ giữ **1 bản sửa sau cùng**; dấu "đã xong", ảnh, ghi chú của bản bị thay được gộp vào. Bản bị thay được ghi nhận là "đã xoá", nên máy khác cũng tự dọn khi đồng bộ.
- **Chọn nhiều file một lần** (Đồng bộ › *Phục hồi từ file .json…* hoặc *Chọn file .json…*, giữ Ctrl/Shift để chọn nhiều): các file được gộp với nhau trước theo thứ tự cũ → mới, bỏ trùng, rồi hiện **một** hộp xem trước.
- **Cảnh báo bản cũ**: nếu bản sao lưu cũ hơn dữ liệu trên máy, hộp xem trước báo rõ mốc thời gian và số mục trên máy mới hơn, tự chọn **Gộp**. Muốn **Thay thế** phải đánh dấu xác nhận.
- Hộp xem trước cho biết trước: bao nhiêu mục mới, cập nhật, và bao nhiêu mục trùng sẽ được thay thế.
- **🧹 Dọn dữ liệu trùng** (Đồng bộ › Sao lưu): dọn rác đã sinh ra từ trước. Luôn tạo bản sao lưu trước khi dọn và có nút **Hoàn tác**.

## 18f. Bảo mật (v1.12)

Vào **Đồng bộ › 5. Bảo mật**:

- **🔒 Đặt mã PIN khoá ứng dụng**: dùng mã từ 4 đến 12 chữ số. Mỗi lần mở ứng dụng phải nhập mã. Ứng dụng tự khoá khi không dùng sau thời gian chọn (mặc định 5 phút). Nhập sai 5 lần thì phải chờ, thời gian chờ tăng dần. Quên mã PIN thì chỉ có cách xoá dữ liệu trên máy rồi nạp lại từ file sao lưu hoặc đám mây.
- **Mã hoá file sao lưu (AES-256)**: khi bật, file tải về hoặc chia sẻ được khoá bằng mật khẩu bạn đặt. Mở file ở máy khác cần nhập đúng mật khẩu. **Quên mật khẩu thì không mở được file.**

Hướng dẫn tự bảo vệ kho GitHub (bật 2FA, khoá nhánh `main`, giới hạn quyền triển khai…) nằm trong file **SECURITY.md**.

## 18g. Tự sinh lịch theo ràng buộc và quản lý nhóm (v1.13)

**🪄 Lịch tự sinh** (máy tính: nút **🪄 Tự sinh lịch** ở cuối thanh tab trên cùng; điện thoại: menu ☰ › 🪄 Lịch tự sinh) tạo sẵn cả chuỗi sự kiện từ các ràng buộc bạn đặt, cho tới ngày kết thúc.

1. Bấm **＋ Tạo lịch tự sinh** (hoặc **📋 Tạo từ ví dụ học việc** để có sẵn mẫu bên dưới rồi sửa).
2. Nhập **Tên lịch**, **Địa điểm**, **Ngày bắt đầu**. Để ô *Tự tính ngày kết thúc* được đánh dấu thì ngày kết thúc bằng tổng thời gian các giai đoạn; bỏ đánh dấu nếu muốn tự chọn ngày kết thúc (giai đoạn vượt quá sẽ bị cắt).
3. **Các giai đoạn** nối tiếp nhau: tên, thời lượng (tháng / tuần / ngày), nhóm của giai đoạn (chọn *➕ Nhóm mới theo tên giai đoạn* để ứng dụng tự tạo nhóm cùng tên, có màu riêng), địa điểm riêng nếu khác.
4. **Các buổi trong tuần**: chọn buổi (Sáng / Chiều / Tối / Cả ngày, giờ tự điền và sửa được), bấm chọn các thứ. Ô *Áp dụng* cho phép một buổi chỉ có ở một giai đoạn.
5. **Tuỳ chọn**: bỏ qua ngày nghỉ lễ, Tết và ngày nghỉ trong 🎌 Ngày nghỉ; ngày nghỉ riêng; nhắc trước; ghi chú chung.
6. Xem phần **Xem trước**: tổng số buổi, số buổi từng giai đoạn, từng tháng, các ngày lễ được bỏ qua, các buổi trùng giờ với lịch dạy hoặc sự kiện khác (tô đỏ). Bấm **Lưu & sinh lịch**.

**Ví dụ:** học việc tại Bệnh viện Đại học Tây Nguyên 6 tháng ở khoa Y học cổ truyền rồi 3 tháng ở khoa Cấp cứu, bắt đầu 01/12/2026, sáng thứ 3, 4, 5, 6 và chiều thứ 4, 5.
- Giai đoạn 1: *Khoa Y học cổ truyền*, 6 tháng, từ 01/12/2026 đến 31/05/2027.
- Giai đoạn 2: *Khoa Cấp cứu*, 3 tháng, từ 01/06/2027 đến 31/08/2027 (tự tính ra đúng cuối tháng 8/2027).
- Buổi 1: Sáng 07:00–11:00, chọn T3 T4 T5 T6. Buổi 2: Chiều 13:30–17:00, chọn T4 T5.
- Kết quả: 231 buổi (152 ở khoa YHCT, 79 ở khoa Cấp cứu), đã bỏ 4 buổi rơi vào Tết Dương lịch, Tết Nguyên Đán, Giỗ Tổ và 30/4.

**Quản lý cả chuỗi:** mỗi lịch tự sinh có thẻ riêng với các nút **✎ Sửa ràng buộc**, **↻ Sinh lại**, **📅 Xem trên lịch**, **🗑 Xoá chuỗi**.
- Sửa ràng buộc rồi lưu: các buổi được thêm, đổi hoặc bỏ cho khớp; mặc định giữ nguyên các buổi đã qua. Ghi chú, ảnh, đánh dấu *đã xong* và những gì bạn sửa tay trên từng buổi (tiêu đề, giờ, địa điểm, ghi chú) được giữ lại.
- Xoá lẻ một buổi (mở buổi đó › Xoá): lần sinh lại sau không tạo lại buổi đó. Muốn tạo lại, mở *Sửa ràng buộc* và bấm *Khôi phục* trong phần xem trước.
- Xoá chuỗi và sinh lại đều có bản sao lưu tự động, bấm **Hoàn tác** trên thông báo nếu lỡ tay.

**🏷 Quản lý nhóm** (menu ☰ › 🏷 Quản lý nhóm):
- Gõ tên mới vào ô để **đổi tên**; đổi **biểu tượng** và **màu** ngay trên dòng; ↑ để đổi thứ tự; ✕ để xoá (sự kiện chuyển sang *Việc khác*).
- **👁 / 🙈**: ẩn hoặc hiện riêng nhóm đó trên lịch. Khi có nhóm đang ẩn, dòng *Đang ẩn nhóm…* hiện trên lịch, bấm *Hiện lại* để bật hết.
- **⇄**: chuyển toàn bộ sự kiện của nhóm sang nhóm khác; đánh dấu *rồi xoá nhóm này* để **gộp hai nhóm**. Lịch tự sinh đang dùng nhóm cũ cũng được đổi theo.
- **Gán nhóm hàng loạt:** mở ⌕ Tìm kiếm, lọc ra các sự kiện cần gán, chọn nhóm ở ô *Gán nhóm cho kết quả* rồi bấm nút. (Buổi dạy và lịch tự sinh đổi nhóm trong học phần hoặc lịch tự sinh của chúng.)

Lịch tự sinh và nhóm được lưu trong file sao lưu và đồng bộ đám mây như mọi dữ liệu khác. Máy còn cài bản cũ vẫn thấy đủ các buổi đã sinh, chỉ chưa sửa được ràng buộc.

## 18h. Đụng lịch, trạng thái từng buổi và báo cáo thống kê (v1.14)

**Cảnh báo đụng lịch (không chặn).** Khi hai việc có giờ trùng nhau trong cùng một ngày:
- Ô ngày trên lịch tháng có dấu ⚠. Lưu một việc mới trùng giờ thì có thông báo, nhưng việc vẫn được lưu.
- Trong khung ngày, mỗi việc trùng giờ có dòng *⚠ Trùng giờ với…* và nút **✔ Chọn việc này**.
- Đến hôm đó, bấm **✔ Chọn việc này** ở việc thầy thực sự làm. Việc đó được đánh dấu *đã thực hiện*. Các việc trùng giờ còn lại được ghi *⚡ bị đụng lịch, không thực hiện*, kèm tên việc đã làm thay.
- Chọn nhầm thì bấm **↺ Bỏ đánh dấu** ở việc bị đụng.

**Trạng thái của từng buổi** (dùng cho báo cáo):
- ✔ **Đã thực hiện**: tick ô vuông bên trái buổi đó.
- ⚡ **Bị đụng lịch**: do chọn việc khác khi trùng giờ.
- ⛔ **Đã huỷ**: bấm *⛔ Huỷ buổi này* (VD: nghỉ ốm, khoa cho nghỉ). Bấm *↺ Bỏ đánh dấu* để trả lại.
- ❔ **Đã qua, chưa xác nhận**: buổi đã qua mà chưa đánh dấu gì. Nên tick hoặc huỷ cho đủ để báo cáo chính xác.
- 🕒 **Sắp tới**.
- ➕ **Buổi tăng cường (ngoài lịch)**: khi thêm/sửa sự kiện, đánh dấu ô *➕ Buổi tăng cường* và chọn *Tính vào lịch* nếu thuộc một lịch tự sinh. Nhanh hơn: 🪄 Lịch tự sinh › thẻ của lịch › **➕ Buổi tăng cường** (tự điền tên, nhóm, địa điểm).

**📈 Báo cáo thống kê** (menu ☰ › 📈 Báo cáo thống kê, tab Thống kê › *Báo cáo & xuất file*, hoặc nút **📈 Báo cáo** trên thẻ lịch tự sinh):
1. **Phạm vi**: một lịch tự sinh (VD: Học việc BV ĐH Tây Nguyên), hoặc *Theo nhóm việc* rồi chọn các nhóm (Giảng dạy, Giỗ, Học việc…).
2. **Khoảng thời gian**: toàn bộ lịch tự sinh, tháng này, tháng trước, năm học, năm nay, năm trước hoặc tự chọn từ ngày – đến ngày.
3. **Gom theo**: nhóm việc, giai đoạn, tháng hoặc tên công việc.
4. Xem các ô tổng: buổi theo lịch, đã thực hiện, bị đụng, đã huỷ, chưa xác nhận, sắp tới, tăng cường, **tỉ lệ đi đúng lịch** (= đã thực hiện / các buổi theo lịch đã tới hạn).
5. **Danh sách chi tiết** lọc được theo trạng thái (VD: chỉ các buổi bị đụng lịch), có cột ghi chú *Đụng với: …*.
6. Bấm **⬇ Xuất Excel (.csv)** (mở bằng Excel, tiếng Việt hiển thị đúng) hoặc **🖨 In / Xuất PDF** (có chỗ ký người lập báo cáo).

**Ví dụ cuối đợt học việc 9 tháng:** mở 🪄 Lịch tự sinh › *Học việc BV ĐH Tây Nguyên* › **📈 Báo cáo**. Khoảng thời gian tự đặt 01/12/2026 – 31/08/2027, gom theo giai đoạn (khoa YHCT, khoa Cấp cứu). Báo cáo cho biết số buổi đi đúng lịch, số buổi không đi vì đụng lịch (kèm việc đã làm thay), số buổi huỷ và các buổi tăng cường ngoài lịch.

Trạng thái được lưu và đồng bộ cùng dữ liệu. Máy cài bản cũ vẫn mở được dữ liệu, chỉ không hiện trạng thái bị đụng/huỷ.

## 18i. Giao diện mới lịch tháng & lịch tuần (v1.15)

**Lịch tháng**
- Đầu tháng có **dải màu riêng của tháng** (mỗi tháng một màu và một chủ đề: 11 tri ân thầy cô, 12 cà phê chín đỏ…) để dễ nhớ đang xem tháng nào. Bên phải là số buổi dạy, việc riêng, ngày nghỉ lễ, **ngày bận nhất** (bấm vào để mở ngày đó) và số việc còn lại.
- **Việc của tôi và giờ dạy** hiện nổi bật: giờ gọn (7h, 13h30), mã lớp in đậm, tên môn ở dòng thứ hai. **Ngày lễ, sự kiện lịch sử** chỉ là chấm màu nhỏ chữ nhạt, không lấn át lịch dạy.
- **Thanh độ bận** dưới mỗi ô: xanh (rảnh) → cam → đỏ (kín 8 giờ).
- Ngày đã qua mờ đi; **mùng 1 🌑, rằm 🌕** có biểu tượng; ngày nghỉ lễ có dải đỏ; Chủ nhật tô hồng nhạt. Tháng chỉ cần 5 hàng thì ẩn hàng thừa.
- Trên **điện thoại**: mỗi buổi dạy là một thanh màu ghi mã lớp, sự kiện khác là chấm màu. Chạm vào ngày để xem chi tiết bên dưới.

**Lịch tuần (và 3 ngày, 1 ngày)**
- Cột giờ chia **Sáng / Chiều / Tối**, ban đêm (22h–6h) tô xám, có vạch nửa giờ.
- Dưới mỗi ngày có thanh độ bận; ô ngày ghi cả ngày âm (🌑 mùng 1, 🌕 rằm).
- Khối việc ghi rõ **giờ, mã lớp, tên môn, phòng**; việc đã qua mờ đi; việc **đụng giờ** có viền và sọc cam ⚠.
- Mở tuần là tự cuộn tới việc sớm nhất; đường đỏ "bây giờ" ghi giờ hiện tại.
- Điện thoại: khối việc chỉ ghi mã lớp (hoặc tên ngắn) cho gọn, chạm để xem đầy đủ.

## 18j. Đồng bộ nhiều thiết bị qua GitHub (v1.16)

Dùng khi muốn PC, điện thoại, máy tính bảng cùng một dữ liệu mà không phải đăng ký Client ID Google/Microsoft.

**Chuẩn bị (làm một lần)**
1. Đăng nhập github.com → **New repository** → đặt tên, ví dụ `lich-dc-data`, chọn **Private** → Create. (Repo trống là được.)
2. Ảnh đại diện → **Settings** → **Developer settings** → **Personal access tokens** → **Fine-grained tokens** → **Generate new token**.
   - *Expiration*: chọn thời hạn (tối đa 1 năm; hết hạn thì tạo token mới và nhập lại).
   - *Repository access*: **Only select repositories** → chọn `lich-dc-data`.
   - *Permissions* → *Repository permissions* → **Contents: Read and write**. Không cần quyền nào khác.
   - Bấm **Generate token**, chép chuỗi `github_pat_…` (GitHub chỉ hiện một lần).

**Trên mỗi máy**
1. Nên đặt **mã PIN** trước (Đồng bộ › Bảo mật). Có PIN thì token được mã hoá AES-256-GCM và lưu trên máy; mỗi lần mở app nhập PIN là dùng lại. Không có PIN thì token chỉ giữ tới khi đóng app.
2. Đồng bộ › Đồng bộ đám mây › Dịch vụ: **GitHub (repo riêng tư)**.
3. Ô **Repo riêng tư**: `ten-tai-khoan/lich-dc-data` (dán cả link `https://github.com/…` cũng được).
4. Dán token → **🔑 Lưu token**. App kiểm tra quyền rồi đồng bộ ngay. Máy đầu tiên tạo file `lich-dc.json` trong repo; các máy sau tải về và gộp.

**Cách gộp khi nhiều máy cùng sửa**
- Bấm **Đồng bộ ngay** (hoặc để app tự đồng bộ khi mở / tự đẩy sau mỗi lần sửa): app tải bản mới nhất, gộp theo từng việc (bản sửa sau thắng, việc đã xoá ở máy nào thì các máy khác cũng xoá), rồi mới ghi lên.
- Nếu đúng lúc đó máy khác vừa ghi, GitHub từ chối lần ghi này; app tự tải lại, gộp lại và ghi lần nữa (tối đa 3 lần), nên không mất thay đổi của máy nào.
- Mỗi lần ghi là một **commit** ("Lịch DC: đồng bộ từ Android lúc …"). Muốn lấy lại bản cũ: mở repo → `lich-dc.json` → **History** → chọn bản → tải file → nạp bằng **Chọn file .json**.
- **Ghi đè lên mây** thay hẳn file trên GitHub bằng dữ liệu máy này; **Thay bằng bản trên mây** làm ngược lại.

**Lưu ý bảo mật**
- Repo phải để **Private**; app cảnh báo nếu repo đang công khai.
- Token chỉ có quyền với đúng một repo, nên lộ token cũng không ảnh hưởng repo khác (trang GitHub Pages vẫn an toàn). Nghi lộ thì vào GitHub xoá token và tạo cái mới.
- **Đăng xuất** xoá token khỏi máy này. Ảnh đính kèm không được đồng bộ (giống Google Drive/OneDrive).

## 19. Kiểm thử tự động (cho người phát triển)
```
npm install
npx playwright install chromium
npm test            # kiểm thử đơn vị (âm lịch 1900–2199, lặp, gộp) + giao diện
npm run serve       # chạy thử ở http://127.0.0.1:8080/
node tools/build-single.mjs   # đóng gói lại bản một file Calendar_TVT.html
```
Khi đưa mã lên GitHub, file `.github/workflows/test.yml` tự chạy bộ kiểm thử ở mỗi lần đẩy mã.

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
js/media.js            nén ảnh, đóng nhãn ngày
js/cloud.js            đăng nhập & đọc/ghi Google Drive, OneDrive
js/app.js              giao diện, đồng bộ, ICS, nhắc việc
js/lunar.js            âm lịch, can chi, tiết khí, giờ hoàng đạo
js/recurrence.js       sự kiện lặp
js/autoplan.js         tự sinh lịch theo ràng buộc (giai đoạn, buổi trong tuần)
js/report.js           trạng thái buổi, phát hiện đụng lịch, tổng hợp báo cáo
js/store.js            lưu trữ, xuất/nhập/gộp JSON
js/holidays.js         ngày lễ Việt Nam
sw.js                  chạy offline
manifest.webmanifest   thông tin cài đặt
icons/                 biểu tượng
mau-du-lieu.json       dữ liệu mẫu để thử
Calendar_TVT.html      bản một file (mở trực tiếp không cần cài)
tools/build-single.mjs đóng gói bản một file
lich-dc-tu-CalendarDC.json  392 sự kiện chuyển từ CalendarDC cũ
tests/                 kiểm thử tự động (npm test)
.github/workflows/     chạy kiểm thử trên GitHub Actions
```
