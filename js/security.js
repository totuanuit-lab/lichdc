// Bảo mật phía người dùng: khoá ứng dụng bằng mã PIN, mã hoá file sao lưu bằng mật khẩu.
// Chỉ dùng Web Crypto API có sẵn trong trình duyệt (không thư viện ngoài):
//  - Băm mã PIN / suy khoá từ mật khẩu: PBKDF2-HMAC-SHA-256, 310.000 vòng, muối ngẫu nhiên 16 byte
//  - Mã hoá: AES-256-GCM (có xác thực: file bị sửa dù 1 byte sẽ không giải mã được), IV ngẫu nhiên 12 byte
const LOCK_KEY = 'cdc.lock.v1';
const ITER = 310000;
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const rand = (n) => crypto.getRandomValues(new Uint8Array(n));
export const cryptoOk = () => !!(globalThis.crypto?.subtle);

async function pbkdf2(secret, salt, iter, bits = 256) {
  const k = await crypto.subtle.importKey('raw', enc.encode(secret.normalize('NFC')), 'PBKDF2', false, ['deriveBits', 'deriveKey']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, k, bits));
}
/** So sánh hằng thời gian (tránh đoán dần theo thời gian phản hồi) */
function sameBytes(a, b) { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a[i] ^ b[i]; return r === 0; }

// ---------- Khoá ứng dụng bằng mã PIN ----------
export function lockInfo() { try { const o = JSON.parse(localStorage.getItem(LOCK_KEY) || 'null'); return o && o.hash ? o : null; } catch { return null; } }
function saveLock(o) { try { o ? localStorage.setItem(LOCK_KEY, JSON.stringify(o)) : localStorage.removeItem(LOCK_KEY); } catch { /* */ } }
export async function setPin(pin, autoMin = 5) {
  const salt = rand(16);
  saveLock({ v: 1, salt: b64(salt), iter: ITER, hash: b64(await pbkdf2(pin, salt, ITER)), autoMin, fails: 0, until: 0 });
}
export function setAutoLock(min) { const o = lockInfo(); if (o) { o.autoMin = min; saveLock(o); } }
export function clearPin() { saveLock(null); }
/** Kiểm tra PIN; sai nhiều lần thì phải chờ lâu dần (30 giây, 1, 2, 4… phút) */
export async function verifyPin(pin) {
  const o = lockInfo(); if (!o) return { ok: true };
  const now = Date.now();
  if (o.until > now) return { ok: false, wait: Math.ceil((o.until - now) / 1000) };
  const ok = sameBytes(await pbkdf2(pin, unb64(o.salt), o.iter || ITER), unb64(o.hash));
  if (ok) { o.fails = 0; o.until = 0; saveLock(o); return { ok: true }; }
  o.fails = (o.fails || 0) + 1;
  if (o.fails >= 5) o.until = now + 30000 * 2 ** Math.min(o.fails - 5, 8);
  saveLock(o);
  return { ok: false, left: Math.max(0, 5 - o.fails), wait: o.until > now ? Math.ceil((o.until - now) / 1000) : 0 };
}

// ---------- Mã hoá / giải mã file sao lưu ----------
export const isEncrypted = (text) => /^\s*\{\s*"app"\s*:\s*"CalendarDC-Web"\s*,\s*"enc"\s*:/.test(text || '');
export async function encryptText(text, password) {
  const salt = rand(16), iv = rand(12);
  const key = await crypto.subtle.importKey('raw', await pbkdf2(password, salt, ITER), 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(text)));
  return JSON.stringify({ app: 'CalendarDC-Web', enc: 'AES-256-GCM', kdf: 'PBKDF2-SHA256', iter: ITER, salt: b64(salt), iv: b64(iv), data: b64(ct), createdAt: new Date().toISOString() });
}
export async function decryptText(text, password) {
  const o = JSON.parse(text);
  if (o.enc !== 'AES-256-GCM' || o.kdf !== 'PBKDF2-SHA256') throw new Error('Kiểu mã hoá không hỗ trợ.');
  const key = await crypto.subtle.importKey('raw', await pbkdf2(password, unb64(o.salt), +o.iter || ITER), 'AES-GCM', false, ['decrypt']);
  try { return dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(o.iv) }, key, unb64(o.data))); } catch { throw new Error('Sai mật khẩu, hoặc file đã bị sửa/hỏng.'); }
}
