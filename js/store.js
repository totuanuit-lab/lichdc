// Lưu trữ cục bộ + định dạng file đồng bộ JSON
export const APP_ID = 'CalendarDC-Web';
export const SCHEMA_VERSION = 2; // 1: ≤v1.6 · 2: v1.7 (appVersion, checksum, dayoffs, courses.removedSessions)
const KEY = 'cdc.data.v1';
const SETTINGS_KEY = 'cdc.settings.v1';

// Nhóm mặc định (người dùng sửa / thêm / xoá được, đồng bộ cùng file JSON)
export const CATEGORIES = [
  { id: 'work', icon: '💼', name: 'Công việc', color: '#1f6fd1' },
  { id: 'gio', icon: '🕯️', name: 'Giỗ', color: '#8d5a3b' },
  { id: 'birthday', icon: '🎂', name: 'Sinh nhật', color: '#e0457b' },
  { id: 'bank', icon: '🏦', name: 'Lãi ngân hàng', color: '#2e9e5b' },
  { id: 'health', icon: '🏥', name: 'Thăm khám bệnh', color: '#0097a7' },
  { id: 'meeting', icon: '👥', name: 'Họp', color: '#7b3fc4' },
  { id: 'travel', icon: '🚗', name: 'Công tác', color: '#ef6c00' },
  { id: 'personal', icon: '🏠', name: 'Cá nhân', color: '#9aa51f' },
  { id: 'holiday', icon: '🎉', name: 'Ngày lễ', color: '#c62828' },
  { id: 'history', icon: '📜', name: 'Sự kiện lịch sử', color: '#8a7a6a' },
  { id: 'teach', icon: '🎓', name: 'Giảng dạy', color: '#3949ab' },
  { id: 'other', icon: '📌', name: 'Việc khác', color: '#78909c' },
];
const CATS_VERSION = 4;
/** Ngày nghỉ do người dùng quản lý (mẫu ban đầu) */
export const DEFAULT_DAYOFFS = [
  { id: 'off-van-hoa-vn', name: 'Ngày Văn hóa Việt Nam', calType: 'solar', d: 24, m: 11, y: 0, days: 1, yearly: true, off: true },
  { id: 'off-nha-giao-vn', name: 'Ngày Nhà giáo Việt Nam', calType: 'solar', d: 20, m: 11, y: 0, days: 1, yearly: true, off: true },
];
export function ensureCategories(data) {
  data.meta = data.meta || {}; data.deleted = data.deleted || {};
  if (!Array.isArray(data.categories) || !data.categories.length) {
    data.categories = CATEGORIES.map((c, i) => ({ ...c, order: i, updatedAt: 0 }));
  } else if ((data.meta.catsVersion || 1) < CATS_VERSION) {
    for (const [i, c] of CATEGORIES.entries()) {
      if (!data.categories.some((x) => x.id === c.id) && !data.deleted[c.id]) data.categories.push({ ...c, order: i, updatedAt: 0 });
    }
    for (const c of data.categories) { if (!c.icon) { const d = CATEGORIES.find((x) => x.id === c.id); if (d) c.icon = d.icon; } }
  }
  if (!data.categories.some((c) => c.id === 'other')) data.categories.push({ ...CATEGORIES.at(-1), order: 99, updatedAt: 0 });
  data.meta.catsVersion = CATS_VERSION;
  if (!Array.isArray(data.plans)) data.plans = [];
  if (!Array.isArray(data.dayoffs)) data.dayoffs = DEFAULT_DAYOFFS.filter((o) => !data.deleted[o.id]).map((o) => ({ ...o, updatedAt: 0 }));
  return data;
}

export const uid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2));

const empty = () => ({ events: [], notes: [], categories: [], deleted: {}, meta: { deviceId: uid() } });

function safeGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function safeSet(k, v) { try { localStorage.setItem(k, v); return true; } catch { return false; } }

export function loadData() {
  const raw = safeGet(KEY);
  if (!raw) return ensureCategories(empty());
  try {
    const d = JSON.parse(raw);
    return ensureCategories({ ...empty(), ...d, meta: { ...empty().meta, ...(d.meta || {}) } });
  } catch { return ensureCategories(empty()); }
}

/** Lưu: IndexedDB là kho chính (không giới hạn 5 MB); localStorage giữ bản dự phòng khi còn chỗ. */
let idbChecked = false, pendingSave = null;
export function saveData(data) {
  if (!idbChecked) { pendingSave = data; return true; } // chưa đọc xong IndexedDB: không ghi đè bản mới hơn
  data.meta = data.meta || {};
  data.meta.savedAt = Date.now();
  const json = JSON.stringify(data);
  idbSet('mainData', json);
  safeSet(KEY, json); // có thể thất bại khi dữ liệu quá lớn: không sao, IndexedDB vẫn giữ
  return true;
}
/** Đọc kho IndexedDB; trả về dữ liệu nếu mới hơn bản đang có (đọc nhanh từ localStorage) */
export async function loadDataAsync(cur) {
  let out = null;
  try {
    const raw = await idbGet('mainData');
    if (raw) {
      const d = JSON.parse(raw);
      if ((d.meta?.savedAt || 0) > (cur?.meta?.savedAt || 0)) out = ensureCategories({ ...empty(), ...d, meta: { ...empty().meta, ...(d.meta || {}) } });
    }
  } catch { /* */ }
  idbChecked = true;
  const p = pendingSave; pendingSave = null;
  if (out) saveData(out); // khôi phục cả bản localStorage
  else if (p || cur) saveData(p || cur);
  return out;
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
    // "schema" giữ là 1 để mọi bản cũ (v1.0+) vẫn đọc được; định dạng thật nằm ở "format"
    schema: 1, format: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    deviceId: data.meta.deviceId,
    categories: data.categories,
    courses: data.courses || [],
    plans: data.plans || [],
    dayoffs: data.dayoffs || [],
    teachInfo: data.teachInfo || null,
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
  if (obj.app && obj.app !== APP_ID) throw new Error('File không phải của ứng dụng Calendar_TVT (Lịch DC).');
  if (!Array.isArray(obj.events)) throw new Error('File thiếu danh sách sự kiện (events).');
  // File từ phiên bản mới hơn: vẫn nạp những trường đã biết (trường lạ bị bỏ qua), giao diện sẽ cảnh báo
  if ((obj.format || obj.schema) && +(obj.format || obj.schema) > SCHEMA_VERSION + 50) throw new Error('File có định dạng không nhận ra (schema ' + obj.schema + ').');
  const okStr = (v, max = 5000) => (typeof v === 'string' ? v.slice(0, max) : '');
  const okTime = (v) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : '');
  const okDate = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');
  const events = obj.events.filter((e) => e && typeof e.id === 'string' && okDate(e.date)).map((e) => ({
    id: e.id.slice(0, 100),
    title: okStr(e.title, 200) || '(Không tiêu đề)',
    date: e.date,
    endDate: okDate(e.endDate),
    calType: e.calType === 'lunar' ? 'lunar' : 'solar',
    lunar: e.lunar && typeof e.lunar === 'object' ? { d: +e.lunar.d || 1, m: +e.lunar.m || 1, y: +e.lunar.y || 0, leap: e.lunar.leap ? 1 : 0 } : null,
    allDay: !!e.allDay,
    start: /^([01]\d|2[0-3]):[0-5]\d$/.test(e.start) ? e.start : '',
    end: /^([01]\d|2[0-3]):[0-5]\d$/.test(e.end) ? e.end : '',
    location: okStr(e.location, 200),
    note: okStr(e.note),
    color: /^#[0-9a-f]{6}$/i.test(e.color) ? e.color : '#1565c0',
    category: okStr(e.category, 30) || 'work',
    repeat: {
      freq: ['none', 'daily', 'weekly', 'monthly', 'yearly'].includes(e.repeat?.freq) ? e.repeat.freq : 'none',
      interval: Math.max(1, Math.min(99, +e.repeat?.interval || 1)),
      weekdays: Array.isArray(e.repeat?.weekdays) ? e.repeat.weekdays.filter((n) => n >= 0 && n <= 6) : [],
      until: okDate(e.repeat?.until),
      ...(e.repeat?.nth && +e.repeat.nth.week ? { nth: { week: +e.repeat.nth.week, weekday: +e.repeat.nth.weekday % 7, month: +e.repeat.nth.month } } : {}),
    },
    remind: e.remind === null || e.remind === '' || e.remind === undefined ? null : +e.remind,
    countdown: !!e.countdown,
    ...(e.teach && typeof e.teach === 'object' && typeof e.teach.courseId === 'string' ? { teach: {
      courseId: e.teach.courseId.slice(0, 100), from: +e.teach.from || 0, to: +e.teach.to || 0, n: +e.teach.n || 0, last: !!e.teach.last, ...(e.teach.manual ? { manual: true } : {}), ...(typeof e.teach.uid === 'string' && e.teach.uid ? { uid: e.teach.uid.slice(0, 200) } : {}),
      ...(e.teach.keep && typeof e.teach.keep === 'object' ? { keep: { note: okStr(e.teach.keep.note), location: okStr(e.teach.keep.location, 200), start: okTime(e.teach.keep.start), end: okTime(e.teach.keep.end), allDay: !!e.teach.keep.allDay } } : {}),
    } } : {}),
    images: (Array.isArray(e.images) ? e.images : []).filter((im) => im && typeof im.id === 'string').slice(0, 20).map((im) => ({
      id: im.id.slice(0, 100), date: okDate(im.date), w: +im.w || 0, h: +im.h || 0, size: +im.size || 0,
      ...(typeof im.data === 'string' && /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(im.data) ? { data: im.data } : {}),
    })),
    ...(e.source ? { source: okStr(e.source, 50) } : {}),
    ...(e.plan && typeof e.plan === 'object' && typeof e.plan.id === 'string' ? { plan: {
      id: e.plan.id.slice(0, 60), phase: Math.max(0, +e.plan.phase || 0), slot: okStr(e.plan.slot, 20),
      ...(e.plan.keep && typeof e.plan.keep === 'object' ? { keep: { title: okStr(e.plan.keep.title, 200), note: okStr(e.plan.keep.note), location: okStr(e.plan.keep.location, 200), start: okTime(e.plan.keep.start), end: okTime(e.plan.keep.end), allDay: !!e.plan.keep.allDay } } : {}),
    } } : {}),
    done: e.done && typeof e.done === 'object' ? e.done : {},
    ...(e.skip && typeof e.skip === 'object' ? { skip: Object.fromEntries(Object.entries(e.skip).filter(([k, v]) => okDate(k) && v && ['conflict', 'cancel'].includes(v.why)).slice(0, 3000)
      .map(([k, v]) => [k, { why: v.why, ...(v.by ? { by: okStr(v.by, 200) } : {}), ...(v.note ? { note: okStr(v.note, 500) } : {}) }])) } : {}),
    ...(e.extra ? { extra: true } : {}),
    ...(typeof e.planRef === 'string' && e.planRef ? { planRef: e.planRef.slice(0, 60) } : {}),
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
  const str = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : '');
  const courses = (Array.isArray(obj.courses) ? obj.courses : []).filter((c) => c && typeof c.id === 'string').map((c) => ({
    id: c.id.slice(0, 100), subject: str(c.subject) || '(Môn học)', creditsLabel: str(c.creditsLabel, 60),
    total: Math.max(1, Math.min(2000, +c.total || 1)), startPeriod: Math.max(1, +c.startPeriod || 1),
    pps: Math.max(1, Math.min(20, +c.pps || 4)), firstPps: Math.max(0, Math.min(20, +c.firstPps || 0)),
    className: str(c.className, 60), place: str(c.place, 100), homeroom: str(c.homeroom, 100), size: Math.max(0, +c.size || 0),
    teacher: str(c.teacher, 100), room: str(c.room, 60), semester: str(c.semester, 40), schoolYear: str(c.schoolYear, 40),
    startDate: okDate(c.startDate) || '2026-01-01', weekdays: Array.isArray(c.weekdays) ? c.weekdays.map(Number).filter((n) => n >= 0 && n <= 6) : [1],
    shift: ['Sáng', 'Chiều', 'Tối'].includes(c.shift) ? c.shift : 'Sáng',
    start: /^([01]\d|2[0-3]):[0-5]\d$/.test(c.start) ? c.start : '07:00', end: /^([01]\d|2[0-3]):[0-5]\d$/.test(c.end) ? c.end : '11:00',
    skipDates: Array.isArray(c.skipDates) ? c.skipDates.filter((d) => okDate(d)).slice(0, 300) : [],
    skipHolidays: c.skipHolidays !== false, color: /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : '#3949ab',
    note: str(c.note, 2000), updatedAt: +c.updatedAt || 0, fixed: !!c.fixed,
    removedSessions: Array.isArray(c.removedSessions) ? c.removedSessions.filter((s) => s && okDate(s.date)).slice(0, 200).map((s) => ({ date: s.date, from: +s.from || 0, to: +s.to || 0 })) : [],
  }));
  const plans = (Array.isArray(obj.plans) ? obj.plans : []).filter((p) => p && typeof p.id === 'string').slice(0, 200).map((p) => ({
    id: p.id.slice(0, 60), title: str(p.title) || '(Lịch tự sinh)', location: str(p.location), note: str(p.note, 2000),
    startDate: okDate(p.startDate) || '2026-01-01', endDate: okDate(p.endDate), autoEnd: p.autoEnd !== false, extendLast: !!p.extendLast,
    phases: (Array.isArray(p.phases) ? p.phases : []).slice(0, 24).map((x) => ({
      name: str(x?.name, 100), amount: Math.max(0, Math.min(600, +x?.amount || 0)), unit: ['month', 'week', 'day', 'all'].includes(x?.unit) ? x.unit : 'month',
      category: str(x?.category, 40), location: str(x?.location), color: /^#[0-9a-f]{6}$/i.test(x?.color) ? x.color : '',
    })),
    slots: (Array.isArray(p.slots) ? p.slots : []).slice(0, 30).map((x, i) => ({
      id: str(x?.id, 20) || 's' + i, label: str(x?.label, 40), start: okTime(x?.start) || '07:00', end: okTime(x?.end) || '11:00',
      weekdays: Array.isArray(x?.weekdays) ? [...new Set(x.weekdays.map(Number).filter((n) => n >= 0 && n <= 6))] : [],
      phase: Number.isInteger(+x?.phase) && +x.phase >= 0 ? +x.phase : -1,
    })),
    skipHolidays: p.skipHolidays !== false, skipDates: Array.isArray(p.skipDates) ? p.skipDates.filter((d) => okDate(d)).slice(0, 500) : [],
    removed: Array.isArray(p.removed) ? p.removed.filter((x) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}\|/.test(x)).slice(0, 3000) : [],
    remind: p.remind === null || p.remind === '' || p.remind === undefined ? null : +p.remind || 0,
    category: str(p.category, 40), updatedAt: +p.updatedAt || 0,
  }));
  const teachInfo = obj.teachInfo && typeof obj.teachInfo === 'object'
    ? { org1: str(obj.teachInfo.org1), org2: str(obj.teachInfo.org2), org3: str(obj.teachInfo.org3), updatedAt: +obj.teachInfo.updatedAt || 0 } : null;
  const categories = (Array.isArray(obj.categories) ? obj.categories : []).filter((c) => c && typeof c.id === 'string' && c.name).map((c, i) => ({
    id: c.id.slice(0, 40), name: okStr(c.name, 60), icon: typeof c.icon === 'string' ? c.icon.slice(0, 8) : '', color: /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : '#78909c',
    order: Number.isFinite(+c.order) ? +c.order : i, updatedAt: +c.updatedAt || 0,
  }));
  const dayoffs = Array.isArray(obj.dayoffs) ? obj.dayoffs.filter((o) => o && typeof o.id === 'string' && o.name).map((o) => ({
    id: o.id.slice(0, 60), name: okStr(o.name, 100), calType: o.calType === 'lunar' ? 'lunar' : 'solar',
    d: Math.max(1, Math.min(31, +o.d || 1)), m: Math.max(1, Math.min(12, +o.m || 1)), y: Math.max(0, +o.y || 0),
    days: Math.max(1, Math.min(60, +o.days || 1)), yearly: o.yearly !== false, off: o.off !== false, updatedAt: +o.updatedAt || 0,
  })) : null;
  const deleted = {};
  if (obj.deleted && typeof obj.deleted === 'object') for (const [k, v] of Object.entries(obj.deleted)) if (+v) deleted[k] = +v;
  return { events, notes, categories, courses, plans, dayoffs, teachInfo, deleted, exportedAt: obj.exportedAt || null };
}

/** Gộp theo id: bản nào sửa sau (updatedAt) thắng; có ghi nhận xoá (tombstone). */
export function mergeData(local, incoming, since = 0) {
  const conflicts = [];
  const deleted = { ...local.deleted };
  for (const [id, t] of Object.entries(incoming.deleted)) deleted[id] = Math.max(deleted[id] || 0, t);
  const sig = (o) => { const { updatedAt, done, ...r } = o; return JSON.stringify(r); };
  const mergeList = (a, b) => {
    const map = new Map(a.map((x) => [x.id, x]));
    let added = 0, updated = 0;
    for (const x of b) {
      const cur = map.get(x.id);
      if (!cur) { map.set(x.id, x); added++; }
      else if ((x.updatedAt || 0) !== (cur.updatedAt || 0) && since && (x.updatedAt || 0) > since && (cur.updatedAt || 0) > since && (x.title !== undefined || x.content !== undefined) && !x.teach && sig(x) !== sig(cur)) {
        conflicts.push({ id: x.id, title: x.title || cur.title || '(không tên)', kept: (x.updatedAt || 0) > (cur.updatedAt || 0) ? 'incoming' : 'local' });
      }
      if (cur && (x.updatedAt || 0) > (cur.updatedAt || 0)) {
        // gộp trạng thái "đã xong" của cả 2 phía
        if (cur.done || x.done) x.done = { ...(cur.done || {}), ...(x.done || {}) };
        // buổi bị đụng/huỷ: gộp hai phía, nhưng ngày bên mới đánh dấu "đã xong" thì thôi bị đụng/huỷ
        if (cur.skip || x.skip) { const sk = { ...(cur.skip || {}), ...(x.skip || {}) }; for (const k of Object.keys(sk)) if (x.done?.[k] && !x.skip?.[k]) delete sk[k]; x.skip = sk; }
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
  const ct = mergeList(local.categories || [], incoming.categories || []);
  const cr = mergeList(local.courses || [], incoming.courses || []);
  const dof = mergeList(local.dayoffs || [], incoming.dayoffs || []);
  const pl = mergeList(local.plans || [], incoming.plans || []);
  const ti = (incoming.teachInfo?.updatedAt || 0) > (local.teachInfo?.updatedAt || 0) ? incoming.teachInfo : local.teachInfo;
  const d = ensureCategories({ ...local, events: ev.list, notes: nt.list, categories: ct.list, courses: cr.list, plans: pl.list, dayoffs: dof.list, teachInfo: ti || null, deleted });
  const dupes = dedupeData(d, Math.max(Date.now(), newestStamp(d) + 1));
  d.meta = { ...d.meta, clock: Math.max(d.meta.clock || 0, newestStamp(d)) };
  return {
    data: d,
    stats: { added: ev.added + nt.added, updated: ev.updated + nt.updated, removed: ev.removed + nt.removed, conflicts, dupes, catChanged: ct.added + ct.updated + ct.removed + cr.added + cr.updated + cr.removed + dof.added + dof.updated + dof.removed + pl.added + pl.updated + pl.removed + (ti && ti !== local.teachInfo ? 1 : 0) + dupes.total },
  };
}

// ---- Chống trùng lặp theo NỘI DUNG (cùng một việc nhưng mang mã khác nhau) ----
// Sinh ra khi: nhập nhiều bản sao lưu từ nhiều máy, tạo cùng việc trên 2 máy, nạp lại .ics đời cũ/mới…
// Quy tắc: giữ bản sửa sau cùng (hoà thì mã nhỏ hơn → mọi máy chọn giống nhau), gộp "đã xong"/ảnh/ghi chú,
// bản thua được ghi vào `deleted` để các máy khác cũng tự dọn khi đồng bộ.
const foldTxt = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/\s+/g, ' ').trim();
const pick = (a, b) => ((a.updatedAt || 0) !== (b.updatedAt || 0) ? ((a.updatedAt || 0) > (b.updatedAt || 0) ? a : b) : (String(a.id) < String(b.id) ? a : b));
/** Dấu vân tay nội dung của sự kiện */
export function eventKey(e) {
  if (e.teach?.courseId) return `T|${e.teach.courseId}|${e.date}|${e.teach.from}`;
  if (e.plan?.id) return `P|${e.plan.id}|${e.date}|${e.plan.slot}`;
  const r = e.repeat || {}; const freq = r.freq || 'none';
  const when = e.calType === 'lunar' && freq !== 'none' ? `L${e.lunar?.d}/${e.lunar?.m}${e.lunar?.leap ? 'n' : ''}`
    : freq === 'yearly' ? 'Y' + String(e.date).slice(5) : String(e.date);
  return `E|${foldTxt(e.title)}|${e.calType || 'solar'}|${when}|${e.allDay || !e.start ? '' : e.start}|${freq}|${r.interval || 1}|${(r.weekdays || []).join('')}`;
}
const courseKey = (c) => `${foldTxt(c.className).replace(/\s/g, '')}|${foldTxt(c.subject)}`;
/** Gom các mục cùng khoá; trả về Map idThua → bản thắng */
function groupDupes(list, keyOf, prefer = pick) {
  const best = new Map(), loser = new Map();
  for (const x of list) {
    const k = keyOf(x); if (!k) continue;
    const cur = best.get(k);
    if (!cur) { best.set(k, x); continue; }
    const w = prefer(cur, x), l = w === cur ? x : cur;
    best.set(k, w); loser.set(l.id, w);
    for (const [id, ww] of loser) if (ww === l) loser.set(id, w); // dồn chuỗi thua về bản thắng cuối
  }
  return loser;
}
/**
 * Dọn mục trùng nội dung trong dữ liệu (sửa trực tiếp `d`). stamp: mốc thời gian ghi cho bản bị bỏ.
 * Trả { events, notes, courses, categories, dayoffs, samples: [tiêu đề…] }
 */
export function dedupeData(d, stamp = Date.now()) {
  const st = { events: 0, notes: 0, courses: 0, categories: 0, dayoffs: 0, samples: [] };
  d.deleted = d.deleted || {};
  const kill = (x) => { d.deleted[x.id] = Math.max(stamp, (x.updatedAt || 0) + 1); return true; };
  const bump = (x) => { x.updatedAt = Math.max(stamp, (x.updatedAt || 0) + 1); };
  const touched = new Set(); // sự kiện đổi nhóm/học phần: đánh dấu mới sau khi đã chọn bản thắng
  // 1) Nhóm trùng tên → chuyển sự kiện về nhóm giữ lại (ưu tiên nhóm có sẵn của ứng dụng)
  const builtin = (c) => !String(c.id).startsWith('cat-');
  const catL = groupDupes(d.categories || [], (c) => foldTxt(c.name), (a, b) => (builtin(a) !== builtin(b) ? (builtin(a) ? a : b) : pick(a, b)));
  if (catL.size) {
    for (const e of d.events) { const w = catL.get(e.category); if (w) { e.category = w.id; touched.add(e); } }
    d.categories = d.categories.filter((c) => !(catL.has(c.id) && kill(c))); st.categories = catL.size;
  }
  // 2) Học phần trùng lớp + môn → buổi dạy chuyển về học phần giữ lại
  const crL = groupDupes(d.courses || [], courseKey);
  if (crL.size) {
    for (const e of d.events) { const w = e.teach && crL.get(e.teach.courseId); if (w) { e.teach = { ...e.teach, courseId: w.id }; if (w.color) e.color = w.color; touched.add(e); } }
    d.courses = d.courses.filter((c) => !(crL.has(c.id) && kill(c))); st.courses = crL.size;
  }
  // 3) Sự kiện / buổi dạy trùng nội dung
  const evL = groupDupes(d.events, eventKey);
  if (evL.size) {
    const winners = new Set(evL.values());
    for (const w of winners) {
      const ls = d.events.filter((e) => evL.get(e.id) === w); let changed = false;
      for (const l of ls) {
        if (l.done && Object.keys(l.done).some((k) => !w.done?.[k])) { w.done = { ...(l.done || {}), ...(w.done || {}) }; changed = true; }
        const ims = (l.images || []).filter((im) => !(w.images || []).some((x) => x.id === im.id));
        if (ims.length) { w.images = [...(w.images || []), ...ims]; changed = true; }
        if (!w.note && l.note) { w.note = l.note; changed = true; }
        if (w.remind == null && l.remind != null) { w.remind = l.remind; changed = true; }
        if (l.teach?.manual && w.teach && !w.teach.manual) { w.teach = { ...w.teach, manual: true }; changed = true; }
        if (l.teach?.uid && w.teach && !w.teach.uid) { w.teach = { ...w.teach, uid: l.teach.uid }; changed = true; }
        if (st.samples.length < 5 && !st.samples.includes(w.title)) st.samples.push(w.title);
      }
      if (changed) touched.add(w);
    }
    d.events = d.events.filter((e) => !(evL.has(e.id) && kill(e))); st.events = evL.size;
  }
  for (const e of d.events) if (touched.has(e)) bump(e);
  // 4) Ghi chú, ngày nghỉ trùng
  const ntL = groupDupes(d.notes || [], (n) => `${foldTxt(n.title)}|${foldTxt(n.content).slice(0, 500)}`);
  if (ntL.size) { d.notes = d.notes.filter((n) => !(ntL.has(n.id) && kill(n))); st.notes = ntL.size; }
  const dfL = groupDupes(d.dayoffs || [], (o) => `${o.calType}|${o.d}|${o.m}|${o.yearly ? 0 : o.y}|${foldTxt(o.name)}`);
  if (dfL.size) { d.dayoffs = d.dayoffs.filter((o) => !(dfL.has(o.id) && kill(o))); st.dayoffs = dfL.size; }
  st.total = st.events + st.notes + st.courses + st.categories + st.dayoffs;
  return st;
}
/** Mốc sửa đổi mới nhất trong dữ liệu (để so bản sao lưu cũ/mới) */
export function newestStamp(d) {
  let mx = 0;
  for (const l of [d.events, d.notes, d.courses, d.dayoffs, d.categories, d.plans]) for (const x of l || []) if ((x.updatedAt || 0) > mx) mx = x.updatedAt;
  for (const t of Object.values(d.deleted || {})) if (+t > mx) mx = +t;
  return mx;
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

// ---- Kho ảnh đính kèm (IndexedDB riêng, không làm nặng bộ nhớ chính) ----
function imgDb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('cdc-images', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('img');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function imgTx(mode, fn) {
  const db = await imgDb();
  return new Promise((res, rej) => {
    const t = db.transaction('img', mode); const st = t.objectStore('img');
    let out; const q = fn(st); if (q) q.onsuccess = () => { out = q.result; };
    t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  });
}
export const imgPut = (id, dataUrl) => imgTx('readwrite', (st) => st.put(dataUrl, id));
export const imgGet = (id) => imgTx('readonly', (st) => st.get(id)).catch(() => undefined);
export const imgDel = (id) => imgTx('readwrite', (st) => st.delete(id)).catch(() => undefined);
export const imgKeys = () => imgTx('readonly', (st) => st.getAllKeys()).catch(() => []);
