// Nén ảnh đính kèm + đóng nhãn ngày. Mục tiêu: mỗi ảnh ~40–120 KB để app và file JSON luôn nhẹ.
const MAX_SIDE = 1024;      // cạnh dài tối đa (px)
const TARGET_BYTES = 120 * 1024;

async function loadBitmap(file) {
  if ('createImageBitmap' in window) {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* thử cách khác */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return img;
  } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}

const bytesOf = (dataUrl) => Math.round((dataUrl.length - dataUrl.indexOf(',') - 1) * 3 / 4);

function encode(canvas, quality) {
  // WebP nhẹ nhất; trình duyệt không hỗ trợ thì dùng JPEG
  const webp = canvas.toDataURL('image/webp', quality);
  if (webp.startsWith('data:image/webp')) return webp;
  return canvas.toDataURL('image/jpeg', Math.min(0.85, quality + 0.07));
}

function drawStamp(ctx, w, h, label) {
  if (!label) return;
  const fs = Math.max(14, Math.round(Math.min(w, h) * 0.045));
  ctx.font = `700 ${fs}px system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif`;
  const padX = Math.round(fs * 0.6), padY = Math.round(fs * 0.4);
  const tw = ctx.measureText(label).width;
  const bw = tw + padX * 2, bh = fs + padY * 2;
  const x = w - bw - Math.round(fs * 0.6), y = h - bh - Math.round(fs * 0.6);
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  const r = Math.round(bh / 3);
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + bw, y, x + bw, y + bh, r); ctx.arcTo(x + bw, y + bh, x, y + bh, r);
  ctx.arcTo(x, y + bh, x, y, r); ctx.arcTo(x, y, x + bw, y, r); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#ffd54f';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + padX, y + bh / 2 + 1);
}

/** Thu nhỏ, đóng nhãn và nén ảnh. Trả về { data, w, h, size, origSize } */
export async function compressImage(file, label) {
  const bmp = await loadBitmap(file);
  const iw = bmp.width || bmp.naturalWidth, ih = bmp.height || bmp.naturalHeight;
  let side = MAX_SIDE, quality = 0.62, data, w, h;
  for (let attempt = 0; attempt < 5; attempt++) {
    const scale = Math.min(1, side / Math.max(iw, ih));
    w = Math.max(1, Math.round(iw * scale)); h = Math.max(1, Math.round(ih * scale));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);   // nền trắng cho ảnh PNG trong suốt
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, w, h);
    drawStamp(ctx, w, h, label);
    data = encode(c, quality);
    if (bytesOf(data) <= TARGET_BYTES) break;
    if (quality > 0.45) quality -= 0.08; else side = Math.round(side * 0.8);
  }
  if (bmp.close) bmp.close();
  return { data, w, h, size: bytesOf(data), origSize: file.size };
}

export const fmtSize = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
