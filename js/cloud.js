// Đồng bộ đám mây: Google Drive & OneDrive, đăng nhập OAuth ngay trong trình duyệt (không cần máy chủ).
// - Google: OAuth 2.0 implicit (token 1 giờ), quyền drive.file (chỉ thấy file do app tạo).
// - OneDrive: Microsoft identity platform, Authorization Code + PKCE (SPA), quyền Files.ReadWrite.AppFolder
//   → file nằm trong OneDrive/Ứng dụng/<tên app>/lich-dc.json
//  - GitHub: file JSON trong một repo RIÊNG TƯ, xác thực bằng Fine-grained personal access token
//   (chỉ quyền Contents read/write cho đúng repo đó). Token mã hoá bằng mã PIN của app (AES-GCM).
import { CONFIG } from './config.js';
import { encryptText, decryptText, lockInfo } from './security.js';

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
    provider: s.provider || '', // '' | 'google' | 'onedrive' | 'github'
    githubRepo: s.githubRepo || CONFIG.githubRepo || '', githubSha: s.githubSha || '', hasGhSaved: !!s.ghTokEnc,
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
export function signOut() { updateCloud({ token: null, expires: 0, refresh: null, account: '', fileId: '', ghTokEnc: null, githubSha: '' }); }

export const redirectUri = () => location.origin + location.pathname.replace(/index\.html$/, '');
export const isConfigured = (s = cloudState()) =>
  (s.provider === 'google' && !!s.googleClientId) || (s.provider === 'onedrive' && !!s.microsoftClientId) || (s.provider === 'github' && validRepo(s.githubRepo));
export const isSignedIn = (s = cloudState()) => (!!s.token && s.expires > Date.now() + 60000) || !!s.refresh;

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randStr = (n = 48) => b64url(crypto.getRandomValues(new Uint8Array(n)));

/** Chuyển sang trang đăng nhập (toàn trang). Sau khi quay lại, gọi handleRedirect(). */
export async function signIn({ resumeSync = false } = {}) {
  const s = cloudState();
  if (s.provider === 'github') throw new Error('Hãy nhập token GitHub ở mục Đồng bộ › Đồng bộ đám mây.');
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
  if (cloudState().provider === 'github') return ghFetch(url, opts, token);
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

// ---------- GitHub (repo riêng tư) ----------
const GH = 'https://api.github.com';
export const validRepo = (r) => /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(r || '');
const ghPath = () => { const s = cloudState(); return `${GH}/repos/${s.githubRepo}/contents/${encodeURIComponent(s.fileName)}`; };
const utf8b64 = (text) => { const u = new TextEncoder().encode(text); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const b64utf8 = (b) => new TextDecoder().decode(Uint8Array.from(atob(b.replace(/\s/g, '')), (c) => c.charCodeAt(0)));

/** Máy khác vừa ghi file trước: cần tải lại, gộp rồi ghi lại. */
class Conflict extends Error { constructor() { super('Máy khác vừa cập nhật dữ liệu trên GitHub, đang gộp lại…'); this.conflict = true; } }

async function ghFetch(url, opts, token) {
  const r = await fetch(url, { cache: 'no-store', ...opts, headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(opts.headers || {}), Authorization: 'Bearer ' + token } });
  if (r.status === 401) { updateCloud({ token: null, expires: 0, ghTokEnc: null }); const e = new NeedLogin(); e.message = 'Token GitHub sai hoặc đã hết hạn. Hãy tạo token mới và nhập lại.'; throw e; }
  return r;
}
const ghErr = async (r, what) => {
  const j = await r.json().catch(() => ({}));
  if (r.status === 403 || r.status === 404) return new Error(`${what}: token không có quyền với repo ${cloudState().githubRepo} hoặc repo không tồn tại (${r.status}).`);
  return new Error(`${what} (${r.status}${j.message ? ': ' + j.message : ''})`);
};

/** Kiểm tra token + repo, trả về {repo, private, canWrite} */
export async function ghCheck(token, repo) {
  if (!validRepo(repo)) throw new Error('Tên repo phải có dạng chủ-sở-hữu/tên-repo.');
  const r = await fetch(`${GH}/repos/${repo}`, { cache: 'no-store', headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + token } });
  if (r.status === 401) throw new Error('Token sai hoặc đã hết hạn.');
  if (r.status === 404 || r.status === 403) throw new Error(`Không thấy repo ${repo}. Kiểm tra tên repo và quyền truy cập của token.`);
  if (!r.ok) throw new Error('GitHub báo lỗi ' + r.status);
  const j = await r.json();
  return { repo: j.full_name, private: !!j.private, canWrite: j.permissions ? !!(j.permissions.push || j.permissions.admin) : true };
}

/** Lưu token cho phiên này; nếu có mã PIN thì cất bản mã hoá để lần sau mở app tự dùng lại. */
export async function ghSetToken(token, repo, pin) {
  const info = await ghCheck(token, repo);
  const patch = { provider: 'github', githubRepo: info.repo, token, expires: Date.now() + 3650 * 864e5, account: info.repo, githubSha: '', ghTokEnc: null };
  if (pin) patch.ghTokEnc = await encryptText(token, pin);
  updateCloud(patch);
  return info;
}
/** Gọi sau khi nhập đúng PIN: giải mã token đã cất. */
export async function ghUnlock(pin) {
  const s = readLS();
  if (!s.ghTokEnc || s.token) return false;
  try { updateCloud({ token: await decryptText(s.ghTokEnc, pin), expires: Date.now() + 3650 * 864e5 }); return true; } catch { return false; }
}
/** Đổi/đặt/tắt PIN: mã hoá lại token đang dùng (pin rỗng → xoá bản cất). */
export async function ghRewrap(pin) {
  const s = readLS();
  if (s.provider !== 'github' && !s.ghTokEnc) return;
  updateCloud({ ghTokEnc: pin && s.token ? await encryptText(s.token, pin) : null });
}
export const ghCanRemember = () => !!lockInfo();

async function ghDownload() {
  const r = await api(ghPath());
  if (r.status === 404) { updateCloud({ githubSha: '' }); return null; }
  if (!r.ok) throw await ghErr(r, 'Không tải được file từ GitHub');
  const j = await r.json();
  let text;
  if (j.content && j.encoding === 'base64') text = b64utf8(j.content);
  else { // file > 1 MB: lấy nội dung thô
    const raw = await api(ghPath(), { headers: { Accept: 'application/vnd.github.raw' } });
    if (!raw.ok) throw await ghErr(raw, 'Không tải được file từ GitHub');
    text = await raw.text();
  }
  updateCloud({ githubSha: j.sha });
  return { text, modified: null, sha: j.sha };
}

async function ghCurrentSha() {
  const r = await api(ghPath(), { method: 'GET', headers: { Accept: 'application/vnd.github.object' } });
  if (r.status === 404) return '';
  if (!r.ok) throw await ghErr(r, 'GitHub báo lỗi');
  return (await r.json()).sha || '';
}

/** Ghi file. Dùng sha của lần tải gần nhất: nếu máy khác đã ghi xen vào, GitHub từ chối → Conflict. force=true: ghi đè. */
async function ghUpload(text, { force = false, tries = 0 } = {}) {
  const sha = force ? await ghCurrentSha() : cloudState().githubSha;
  const dev = /Android/i.test(navigator.userAgent) ? 'Android' : /iPhone|iPad/i.test(navigator.userAgent) ? 'iPhone/iPad' : /Windows/i.test(navigator.userAgent) ? 'Windows' : /Mac/i.test(navigator.userAgent) ? 'Mac' : 'máy khác';
  const body = { message: `Lịch DC: đồng bộ từ ${dev} lúc ${new Date().toLocaleString('vi-VN')}`, content: utf8b64(text) };
  if (sha) body.sha = sha;
  const r = await api(ghPath(), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (force && r.status === 409 && tries < 3) return ghUpload(text, { force, tries: tries + 1 });
  if (r.status === 409 || (r.status === 422 && !force)) { updateCloud({ githubSha: '' }); throw new Conflict(); }
  if (!r.ok) throw await ghErr(r, 'Không ghi được lên GitHub');
  const j = await r.json();
  updateCloud({ githubSha: j.content?.sha || '' });
  return j.commit?.committer?.date || new Date().toISOString();
}

/** Tải file mới nhất. Trả về {text, modified} hoặc null nếu chưa có file. */
export const download = () => { const p = cloudState().provider; return p === 'google' ? gDownload() : p === 'github' ? ghDownload() : oDownload(); };
/** Ghi file lên đám mây. Trả về thời điểm sửa. opts.force: ghi đè (GitHub). */
export const upload = (text, opts) => { const p = cloudState().provider; return p === 'google' ? gUpload(text) : p === 'github' ? ghUpload(text, opts) : oUpload(text); };
export { NeedLogin, Conflict };
