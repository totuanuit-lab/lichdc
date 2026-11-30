// npm run serve → mở ứng dụng ở http://127.0.0.1:8080/ để thử trên máy
import { serve } from './server.mjs';
const { url } = await serve(+process.env.PORT || 8080);
console.log('Lịch DC đang chạy tại ' + url + ' (Ctrl+C để dừng)');
