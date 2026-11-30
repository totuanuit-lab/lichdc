// Lưu trữ cục bộ + định dạng file đồng bộ JSON
export const APP_ID = 'CalendarDC-Web';
export const SCHEMA_VERSION = 1;
const KEY = 'cdc.data.v1';
const SETTINGS_KEY = 'cdc.settings.v1';

export const CATEGORIES = [
  { id: 'work', name: 'Công việc', color: '#1565c0' },
  { id: 'meeting', name: 'Họp', color: '#6a1b9a' },
  { id: 'personal', name: 'Cá nhân', color: '#2e7d32' },
  { id: 'birthday', name: 'Sinh nhật / Giỗ', color: '#c62828' },
  { id: 'travel', name: 'Công tác', color: '#ef6c00' },
  { id: 'other', name: 'Khác', color: '#546e7a' },
];

export const uid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2));

const empty = () => ({ events: [], notes: [], deleted: {}, meta: { deviceId: uid() } });

function safeGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function safeSet(k, v) { try { localStorage.setItem(k, v); return true; } catch { return false; } }

export function loadData() {
  const raw = safeGet(KEY);
  if (!raw) return empty();
  try {
    const d = JSON.parse(raw);
    return { ...empty(), ...d, meta: { ...empty().meta, ...(d.meta || {}) } };
  } catch { return empty(); }
}

export function saveData(data) {
  return safeSet(KEY, JSON.stringify(data));
}

export function loadSettings() {
  try { return { mondayFirst: false, holidays: true, readonly: false, autoSave: false, ...JSON.parse(safeGet(SETTINGS_KEY) || '{}') }; }
  catch { return { mondayFirst: false, holidays: true, readonly: false, autoSave: false }; }
}
export function saveSettings(s) { safeSet(SETTINGS_KEY, JSON.stringify(s)); }

/** Tạo nội dung file để xuất */
export function buildExport(data) {
  return {
    app: APP_ID,
    schema: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    deviceId: data.meta.deviceId,
    events: data.events,
    notes: data.notes,
    deleted: data.deleted,
  };
}

/** Kiểm tra & chuẩn hoá file nhập. Ném lỗi tiếng Việt nếu sai định dạng */
export function parseImport(text) {
  let obj;
  try { obj = JSON.parse(text.replace(/^﻿/, '')); }
  catch { throw new Error('File không phải JSON hợp lệ.'); }
  if (!obj || typeof obj !== 'object') throw new Error('Nội dung file không đúng định dạng.');
  if (obj.app && obj.app !== APP_ID) throw new Error('File không phải của ứng dụng Lịch DC.');
  if (!Array.isArray(obj.events)) throw new Error('File thiếu danh sách sự kiện (events).');
  if (obj.schema && obj.schema > SCHEMA_VERSION) throw new Error('File được tạo bởi phiên bản mới hơn. Hãy cập nhật ứng dụng.');
  const okStr = (v, max = 5000) => (typeof v === 'string' ? v.slice(0, max) : '');
  const okDate = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');
  const events = obj.events.filter((e) => e && typeof e.id === 'string' && okDate(e.date)).map((e) => ({
    id: e.id.slice(0, 100),
    title: okStr(e.title, 200) || '(Không tiêu đề)',
    date: e.date,
    endDate: okDate(e.endDate),
    calType: e.calType === 'lunar' ? 'lunar' : 'solar',
    lunar: e.lunar && typeof e.lunar === 'object' ? { d: +e.lunar.d || 1, m: +e.lunar.m || 1, y: +e.lunar.y || 0, leap: e.lunar.leap ? 1 : 0 } : null,
    allDay: !!e.allDay,
    start: /^\d{2}:\d{2}$/.test(e.start) ? e.start : '',
    end: /^\d{2}:\d{2}$/.test(e.end) ? e.end : '',
    location: okStr(e.location, 200),
    note: okStr(e.note),
    color: /^#[0-9a-f]{6}$/i.test(e.color) ? e.color : '#1565c0',
    category: okStr(e.category, 30) || 'work',
    repeat: {
      freq: ['none', 'daily', 'weekly', 'monthly', 'yearly'].includes(e.repeat?.freq) ? e.repeat.freq : 'none',
      interval: Math.max(1, Math.min(99, +e.repeat?.interval || 1)),
      weekdays: Array.isArray(e.repeat?.weekdays) ? e.repeat.weekdays.filter((n) => n >= 0 && n <= 6) : [],
      until: okDate(e.repeat?.until),
    },
    remind: e.remind === null || e.remind === '' || e.remind === undefined ? null : +e.remind,
    countdown: !!e.countdown,
    done: e.done && typeof e.done === 'object' ? e.done : {},
    createdAt: +e.createdAt || Date.now(),
    updatedAt: +e.updatedAt || 0,
  }));
  const notes = (Array.isArray(obj.notes) ? obj.notes : []).filter((n) => n && typeof n.id === 'string').map((n) => ({
    id: n.id.slice(0, 100),
    title: okStr(n.title, 200),
    content: okStr(n.content, 20000),
    color: okStr(n.color, 20) || 'yellow',
    pinned: !!n.pinned,
    createdAt: +n.createdAt || Date.now(),
    updatedAt: +n.updatedAt || 0,
  }));
  const deleted = {};
  if (obj.deleted && typeof obj.deleted === 'object') for (const [k, v] of Object.entries(obj.deleted)) if (+v) deleted[k] = +v;
  return { events, notes, deleted, exportedAt: obj.exportedAt || null };
}

/** Gộp theo id: bản nào sửa sau (updatedAt) thắng; có ghi nhận xoá (tombstone). */
export function mergeData(local, incoming) {
  const deleted = { ...local.deleted };
  for (const [id, t] of Object.entries(incoming.deleted)) deleted[id] = Math.max(deleted[id] || 0, t);
  const mergeList = (a, b) => {
    const map = new Map(a.map((x) => [x.id, x]));
    let added = 0, updated = 0;
    for (const x of b) {
      const cur = map.get(x.id);
      if (!cur) { map.set(x.id, x); added++; }
      else if ((x.updatedAt || 0) > (cur.updatedAt || 0)) {
        // gộp trạng thái "đã xong" của cả 2 phía
        if (cur.done || x.done) x.done = { ...(cur.done || {}), ...(x.done || {}) };
        map.set(x.id, x); updated++;
      }
    }
    let removed = 0;
    for (const [id, item] of map) {
      if (deleted[id] && deleted[id] >= (item.updatedAt || 0)) { map.delete(id); removed++; }
    }
    return { list: [...map.values()], added, updated, removed };
  };
  const ev = mergeList(local.events, incoming.events);
  const nt = mergeList(local.notes, incoming.notes);
  return {
    data: { ...local, events: ev.list, notes: nt.list, deleted },
    stats: { added: ev.added + nt.added, updated: ev.updated + nt.updated, removed: ev.removed + nt.removed },
  };
}

// ---- IndexedDB nhỏ để nhớ "file đã liên kết" (File System Access API trên PC) ----
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('cdc-handles', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
export async function idbGet(k) {
  try {
    const db = await idb();
    return await new Promise((res) => {
      const q = db.transaction('kv').objectStore('kv').get(k);
      q.onsuccess = () => res(q.result); q.onerror = () => res(undefined);
    });
  } catch { return undefined; }
}
export async function idbSet(k, v) {
  try {
    const db = await idb();
    await new Promise((res) => {
      const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k);
      t.oncomplete = res; t.onerror = res;
    });
  } catch { /* bỏ qua */ }
}
