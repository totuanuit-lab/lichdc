// ===== CẤU HÌNH ĐỒNG BỘ ĐÁM MÂY =====
// Điền Client ID một lần trước khi đưa app lên GitHub Pages, để mọi thiết bị
// (PC, điện thoại) dùng chung mà không phải gõ lại. Xem HUONG-DAN.md, mục "Đồng bộ đám mây".
// Client ID không phải mật khẩu, để công khai trong mã nguồn là bình thường.
export const CONFIG = {
  // Google Cloud Console → APIs & Services → Credentials → OAuth client ID (Web application)
  googleClientId: '',
  // Azure Portal → App registrations → Application (client) ID (nền tảng "Single-page application")
  microsoftClientId: '',
  // Tên file dữ liệu trên đám mây
  fileName: 'lich-dc.json',
};
