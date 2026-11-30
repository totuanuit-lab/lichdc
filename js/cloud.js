// Đồng bộ đám mây: Google Drive & OneDrive, đăng nhập OAuth ngay trong trình duyệt (không cần máy chủ).
// - Google: OAuth 2.0 implicit (token 1 giờ), quyền drive.file (chỉ thấy file do app tạo).
// - OneDrive: Microsoft identity platform, Authorization Code + PKCE (SPA), quyền Files.ReadWrite.AppFolder
//   → file nằm trong OneDrive/Ứng dụng/<tên app>/lich-dc.json
import { CONFIG } from './config.js';

const LS = 'cdc.cloud.v1';
const PKCE = 'cdc.cloud.pkce';

// Mã truy cập (access token) chỉ giữ trong phiên (sessionStorage), không lưu lâu dài.
const SS = 'cdc.cloud.tok';
function readLS() {
  let s = {}, t = {};
  try { s = JSON.parse(localStorage.getItem(LS) || '{}'); } catch { /* */ }
  try { t = JSON.parse(sessionStorage.getItem(SS) || '{}'); } catch { /* */ }
  if (s.token) { t = { token: s.token, expires: s.expires }; delete s.token; delete s.expires; try { localStorage.setItem(LS, JSON.stringify(s)); sessionStorage.setItem(SS, JSON.stringify(t)); } catch { /* */ } }
  return { ...s, token: t.token || null, expires: t.expires || 0 };
}
function writeLS(v) {
  const { token, expires, ...rest } = v;
  try { localStorage.setItem(LS, JSON.stringify(rest)); } catch { /* */ }
  try { sessionStorage.setItem(SS, JSON.stringify({ token: token || null, expires: expires || 0 })); } catch { /* */ }
}

export function cloudState() {
  const s = readLS();
  return {
    provider: s.provider || '', // '' | 'google' | 'onedrive'
    googleClientId: s.googleClientId || CONFIG.googleClientId || '',
    microsoftClientId: s.microsoftClientId || CONFIG.microsoftClientId || '',
    fileName: CONFIG.fileName || 'lich-dc.json',
    token: s.token || null, expires: s.expires || 0, refresh: s.refresh || null,
    account: s.account || '', fileId: s.fileId || '',
    autoSyncOnOpen: s.autoSyncOnOpen ?? true,
    autoUpload: s.autoUpload ?? true,
  };
}
export function updateCloud(patch) { writeLS({ ...readLS(), ...patch }); }
export function signOut() { updateCloud({ token: null, expires: 0, refresh: null, account: '', fileId: '' }); }

export const redirectUri = () => location.origin + location.pathname.replace(/index\.html$/, '');
export const isConfigured = (s = cloudState()) =>
  (s.provider === 'google' && !!s.googleClientId) || (s.provider === 'onedrive' && !!s.microsoftClientId);
export const isSignedIn = (s = cloudState()) => (!!s.token && s.expires > Date.now() + 60000) || !!s.refresh;

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randStr = (n = 48) => b64url(crypto.getRandomValues(new Uint8Array(n)));

/** Chuyển sang trang đăng nhập (toàn trang). Sau khi quay lại, gọi handleRedirect(). */
export async function signIn({ resumeSync = false } = {}) {
  const s = cloudState();
  if (!isConfigured(s)) throw new Error('Chưa nhập Client ID cho ' + (s.provider === 'google' ? 'Google' : 'OneDrive') + '.');
  const state = randStr(16);
  const pk = { state, provider: s.provider, resumeSync };
  if (s.provider === 'google') {
    sessionStorage.setItem(PKCE, JSON.stringify(pk)); localStorage.setItem(PKCE, JSON.stringify(pk));
    const p = new URLSearchParams({
      client_id: s.googleClientId, redirect_uri: redirectUri(), response_type: 'token',
      scope: 'https://www.googleapis.com/auth/drive.file', include_granted_scopes: 'true', state,
    });
    if (s.account) p.set('login_hint', s.account);
    location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + p);
  } else {
    const verifier = randStr(48);
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    pk.verifier = verifier;
    sessionStorage.setItem(PKCE, JSON.stringify(pk)); localStorage.setItem(PKCE, JSON.stringify(pk));
    const p = new URLSearchParams({
      client_id: s.microsoftClientId, redirect_uri: redirectUri(), response_type: 'code', response_mode: 'query',
      scope: 'Files.ReadWrite.AppFolder User.Read offline_access', state,
      code_challenge: challenge, code_challenge_method: 'S256',
    });
    if (s.account) p.set('login_hint', s.account);
    location.assign('https://login.microsoftonline.com/common/oauth2/v2.0/authorize?' + p);
  }
}

/** Xử lý khi quay lại từ trang đăng nhập. Trả về {ok, resumeSync, error} hoặc null nếu không phải redirect OAuth. */
export async function handleRedirect() {
  const q = new URLSearchParams(location.search);
  const h = new URLSearchParams(location.hash.startsWith('#') && location.hash.includes('=') ? location.hash.slice(1) : '');
  const state = q.get('state') || h.get('state');
  if (!state) return null;
  let pk = null;
  try { pk = JSON.parse(sessionStorage.getItem(PKCE) || localStorage.getItem(PKCE) || 'null'); } catch { /* */ }
  sessionStorage.removeItem(PKCE); localStorage.removeItem(PKCE);
  history.replaceState(null, '', redirectUri());
  const err = q.get('error_description') || q.get('error') || h.get('error_description') || h.get('error');
  if (err) return { ok: false, error: 'Đăng nhập thất bại: ' + err };
  if (!pk || pk.state !== state) return { ok: false, error: 'Phiên đăng nhập không hợp lệ, hãy thử lại.' };
  try {
    if (pk.provider === 'google') {
      const token = h.get('access_token');
      if (!token) throw new Error('Không nhận được mã truy cập từ Google.');
      updateCloud({ provider: 'google', token, expires: Date.now() + (+h.get('expires_in') || 3600) * 1000, refresh: null });
      try {
        const r = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', { headers: { Authorization: 'Bearer ' + token } });
        if (r.ok) updateCloud({ account: (await r.json()).user?.emailAddress || '' });
      } catch { /* */ }
    } else {
      const code = q.get('code');
      if (!code) throw new Error('Không nhận được mã đăng nhập từ Microsoft.');
      await msToken({ grant_type: 'authorization_code', code, code_verifier: pk.verifier, redirect_uri: redirectUri() });
      try {
        const r = await fetch('https://graph.microsoft.com/v1.0/me?$select=userPrincipalName,mail', { headers: { Authorization: 'Bearer ' + cloudState().token } });
        if (r.ok) { const j = await r.json(); updateCloud({ account: j.mail || j.userPrincipalName || '' }); }
      } catch { /* */ }
    }
    return { ok: true, resumeSync: !!pk.resumeSync };
  } catch (e) { return { ok: false, error: e.message }; }
}

async function msToken(params) {
  const s = cloudState();
  const r = await fetch('https://login.microsoftonline.com/common/oauth2/v2.0/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: s.microsoftClientId, scope: 'Files.ReadWrite.AppFolder User.Read offline_access', ...params }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error_description?.split('\r\n')[0] || 'Không lấy được mã truy cập Microsoft.');
  updateCloud({ token: j.access_token, expires: Date.now() + (j.expires_in || 3600) * 1000, refresh: j.refresh_token || null });
}

class NeedLogin extends Error { constructor() { super('Cần đăng nhập lại.'); this.needLogin = true; } }

async function accessToken() {
  const s = cloudState();
  if (s.token && s.expires > Date.now() + 60000) return s.token;
  if (s.provider === 'onedrive' && s.refresh) {
    try { await msToken({ grant_type: 'refresh_token', refresh_token: s.refresh }); return cloudState().token; }
    catch { updateCloud({ refresh: null }); }
  }
  throw new NeedLogin();
}

async function api(url, opts = {}) {
  const token = await accessToken();
  const r = await fetch(url, { ...opts, headers: { ...(opts.headers || {}), Authorization: 'Bearer ' + token } });
  if (r.status === 401) { updateCloud({ token: null, expires: 0 }); throw new NeedLogin(); }
  return r;
}

// ---------- Google Drive ----------
const GD = 'https://www.googleapis.com/drive/v3/files';
const GDU = 'https://www.googleapis.com/upload/drive/v3/files';

async function gFind() {
  const s = cloudState();
  const q = encodeURIComponent(`name='${s.fileName.replace(/'/g, "\\'")}' and trashed=false`);
  const r = await api(`${GD}?q=${q}&orderBy=modifiedTime desc&fields=files(id,name,modifiedTime)&pageSize=5&spaces=drive`);
  if (!r.ok) throw new Error('Google Drive báo lỗi ' + r.status);
  const f = (await r.json()).files?.[0];
  if (f) updateCloud({ fileId: f.id });
  return f || null;
}

async function gDownload() {
  const f = await gFind();
  if (!f) return null;
  const r = await api(`${GD}/${f.id}?alt=media`);
  if (!r.ok) throw new Error('Không tải được file từ Google Drive (' + r.status + ')');
  return { text: await r.text(), modified: f.modifiedTime };
}

async function gUpload(text) {
  const s = cloudState();
  let id = s.fileId;
  if (!id) id = (await gFind())?.id;
  if (id) {
    const r = await api(`${GDU}/${id}?uploadType=media&fields=id,modifiedTime`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: text });
    if (r.ok) return (await r.json()).modifiedTime;
    if (r.status !== 404) throw new Error('Không ghi được lên Google Drive (' + r.status + ')');
  }
  const boundary = 'lichdc' + Date.now();
  const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: s.fileName, mimeType: 'application/json' })}\r\n` +
    `--${boundary}\r\nContent-Type: application/json\r\n\r\n${text}\r\n--${boundary}--`;
  const r = await api(`${GDU}?uploadType=multipart&fields=id,modifiedTime`, { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + boundary }, body });
  if (!r.ok) throw new Error('Không tạo được file trên Google Drive (' + r.status + ')');
  const j = await r.json(); updateCloud({ fileId: j.id });
  return j.modifiedTime;
}

// ---------- OneDrive ----------
const odPath = () => `https://graph.microsoft.com/v1.0/me/drive/special/approot:/${encodeURIComponent(cloudState().fileName)}`;

async function oDownload() {
  const meta = await api(odPath());
  if (meta.status === 404) return null;
  if (!meta.ok) throw new Error('OneDrive báo lỗi ' + meta.status);
  const m = await meta.json();
  const url = m['@microsoft.graph.downloadUrl'];
  const r = url ? await fetch(url) : await api(odPath() + ':/content');
  if (!r.ok) throw new Error('Không tải được file từ OneDrive (' + r.status + ')');
  return { text: await r.text(), modified: m.lastModifiedDateTime };
}

async function oUpload(text) {
  const r = await api(odPath() + ':/content', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: text });
  if (!r.ok) throw new Error('Không ghi được lên OneDrive (' + r.status + ')');
  return (await r.json()).lastModifiedDateTime;
}

/** Tải file mới nhất. Trả về {text, modified} hoặc null nếu chưa có file. */
export const download = () => (cloudState().provider === 'google' ? gDownload() : oDownload());
/** Ghi file lên đám mây. Trả về thời điểm sửa. */
export const upload = (text) => (cloudState().provider === 'google' ? gUpload(text) : oUpload(text));
export { NeedLogin };
