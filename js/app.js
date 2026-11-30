import { solarToLunar, lunarToSolar, lunarInfo, canChiYear } from './lunar.js';
import { SOLAR_HOLIDAYS, LUNAR_HOLIDAYS } from './holidays.js';
import * as cloud from './cloud.js';
import {
  loadData, saveData, loadSettings, saveSettings, buildExport, parseImport, mergeData,
  CATEGORIES, uid, idbGet, idbSet,
} from './store.js';
import {
  pad, keyOf, parseKey, dayNum, fromDayNum, weekday, occursOn, occurrencesBetween, nextOccurrence, timeOrder,
} from './recurrence.js';

// ---------- Trạng thái ----------
let data = loadData();
let settings = loadSettings();
const now = new Date();
const state = {
  view: 'month',
  y: now.getFullYear(), m: now.getMonth() + 1,
  selected: keyOf(now.getFullYear(), now.getMonth() + 1, now.getDate()),
  agendaRange: 'week',
  importMode: 'merge',
  editingId: null, editingNoteId: null,
  fileHandle: null,
};

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const todayKey = () => { const t = new Date(); return keyOf(t.getFullYear(), t.getMonth() + 1, t.getDate()); };
const WD = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const WD_FULL = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
const catById = (id) => CATEGORIES.find((c) => c.id === id) || CATEGORIES[CATEGORIES.length - 1];
const fmtVN = (k) => { const [y, m, d] = parseKey(k); return `${pad(d)}/${pad(m)}/${y}`; };

function toast(msg, ms = 2800) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), ms);
}

function persist({ silent = false } = {}) {
  data.meta.lastLocalChange = Date.now();
  if (!saveData(data)) toast('Không lưu được vào bộ nhớ trình duyệt!');
  if (settings.autoSave && state.fileHandle && !silent) autoSaveDebounced();
  if (!silent && !settings.readonly) cloudAutoUpload();
  render();
}

// ---------- Ngày lễ ----------
function holidaysOn(y, m, d) {
  if (!settings.holidays) return [];
  const out = SOLAR_HOLIDAYS.filter((h) => h.d === d && h.m === m);
  const l = solarToLunar(d, m, y);
  if (!l.leap) out.push(...LUNAR_HOLIDAYS.filter((h) => h.d === l.day && h.m === l.month).map((h) => ({ ...h, lunar: true })));
  // Giao thừa: ngày cuối tháng Chạp
  if (l.month === 12 && !l.leap) {
    const nx = fromDayNum(dayNum(y, m, d) + 1);
    const ln = solarToLunar(nx[2], nx[1], nx[0]);
    if (ln.month === 1 && ln.day === 1) out.push({ name: 'Giao thừa', lunar: true, off: true });
  }
  return out;
}

const eventsOn = (y, m, d) =>
  data.events.filter((ev) => occursOn(ev, y, m, d)).sort((a, b) => timeOrder(a).localeCompare(timeOrder(b)));

// ---------- Render chung ----------
function render() {
  const LABEL = { agenda: 'Công việc', notes: 'Ghi chú', convert: 'Đổi ngày', sync: 'Đồng bộ' };
  $('#btnTitle').innerHTML = state.view === 'year' ? `Năm ${state.y}` : state.view === 'month' ? `<span class="hide-sm">Tháng </span>${state.m}/${state.y}` : LABEL[state.view];
  const nav = ['month', 'year'].includes(state.view);
  $('#btnPrev').style.visibility = $('#btnNext').style.visibility = nav ? 'visible' : 'hidden';
  $('#btnTitle').disabled = !nav;
  document.body.classList.toggle('readonly', settings.readonly);
  if (state.view === 'month') renderMonth();
  if (state.view === 'agenda') renderAgenda();
  if (state.view === 'year') renderYear();
  if (state.view === 'notes') renderNotes();
  if (state.view === 'sync') renderSync();
}

function setView(v) {
  state.view = v;
  $$('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
  $$('#drawer [data-go]').forEach((b) => b.classList.toggle('active', b.dataset.go === v));
  $$('.view').forEach((s) => s.classList.toggle('active', s.id === 'view-' + v));
  $('#fab').hidden = !['month', 'agenda', 'notes'].includes(v) || settings.readonly;
  try { sessionStorage.setItem('cdc.view', v); } catch { /* */ }
  render();
}

// ---------- Tháng ----------
function renderMonth() {
  const first = settings.mondayFirst ? 1 : 0;
  $('#weekdays').innerHTML = Array.from({ length: 7 }, (_, i) => {
    const w = (i + first) % 7;
    return `<div class="${w === 0 ? 'sun' : w === 6 ? 'sat' : ''}">${WD[w]}</div>`;
  }).join('');

  const { y, m } = state;
  const startW = (weekday(y, m, 1) - first + 7) % 7;
  const start = dayNum(y, m, 1) - startW;
  const tk = todayKey();
  let html = '';
  for (let i = 0; i < 42; i++) {
    const [yy, mm, dd] = fromDayNum(start + i);
    const k = keyOf(yy, mm, dd);
    const l = solarToLunar(dd, mm, yy);
    const hol = holidaysOn(yy, mm, dd);
    const evs = eventsOn(yy, mm, dd);
    const w = weekday(yy, mm, dd);
    const cls = ['cell',
      mm !== m ? 'other' : '', k === tk ? 'today' : '', k === state.selected ? 'sel' : '',
      w === 0 ? 'sun' : '', w === 6 ? 'sat' : '', hol.some((h) => h.off) ? 'off' : '',
      l.day === 1 || l.day === 15 ? 'moon' : ''].filter(Boolean).join(' ');
    const lunarTxt = l.day === 1 ? `${l.day}/${l.month}${l.leap ? 'N' : ''}` : l.day;
    const dots = evs.slice(0, 4).map((ev) => {
      const done = ev.done?.[k];
      return `<span class="chip${done ? ' done' : ''}" style="--c:${esc(ev.color)}">${esc(ev.allDay || !ev.start ? '' : ev.start + ' ')}${esc(ev.title)}</span>`;
    }).join('') + (evs.length > 4 ? `<span class="more">+${evs.length - 4}</span>` : '');
    html += `<button class="${cls}" data-k="${k}" title="${esc(hol.map((h) => h.name).join(', '))}">
      <span class="sd">${dd}</span><span class="ld">${lunarTxt}</span>
      ${hol.length ? `<span class="hol">${esc(hol[0].name)}</span>` : ''}
      <span class="chips">${dots}</span>
    </button>`;
  }
  $('#monthGrid').innerHTML = html;
  renderDayPanel();
  renderCountdowns();
}

function renderDayPanel() {
  const [y, m, d] = parseKey(state.selected);
  const li = lunarInfo(d, m, y);
  const hol = holidaysOn(y, m, d);
  const evs = eventsOn(y, m, d);
  const w = weekday(y, m, d);
  $('#dayPanel').innerHTML = `
    <div class="big-date ${w === 0 || hol.some((h) => h.off) ? 'red' : ''}">
      <div class="bd-month">Tháng ${m} năm ${y}</div>
      <div class="bd-day">${d}</div>
      <div class="bd-wd">${WD_FULL[w]}</div>
      <div class="bd-lunar">
        <div><b>${li.day}</b><small>Ngày ${li.dayName}</small></div>
        <div><b>Tháng ${li.month}${li.leap ? ' (nhuận)' : ''}</b><small>Tháng ${li.monthName}</small></div>
        <div><b>Năm ${li.yearName}</b><small>Tiết ${li.tietKhi}</small></div>
      </div>
      <div class="bd-hd"><b>Giờ hoàng đạo:</b> ${li.hoangDao.join(', ')}</div>
    </div>
    ${hol.length ? `<div class="hol-list">${hol.map((h) => `<div class="hol-item ${h.off ? 'off' : ''}">🎌 ${esc(h.name)}${h.lunar ? ' <small>(âm lịch)</small>' : ''}${h.off ? ' <small>· nghỉ lễ</small>' : ''}</div>`).join('')}</div>` : ''}
    <div class="panel-head"><h3>Lịch trong ngày (${evs.length})</h3>
      <button class="btn small primary no-ro" data-add="${state.selected}">+ Thêm</button></div>
    <div class="ev-list">${evs.length ? evs.map((ev) => evItem(ev, state.selected)).join('') : '<p class="muted">Không có sự kiện.</p>'}</div>`;
}

function evItem(ev, k, showDate = false) {
  const done = !!ev.done?.[k];
  const cat = catById(ev.category);
  const time = ev.allDay || !ev.start ? 'Cả ngày' : `${ev.start}${ev.end ? '–' + ev.end : ''}`;
  const rep = ev.repeat?.freq && ev.repeat.freq !== 'none'
    ? ({ daily: 'Hằng ngày', weekly: 'Hằng tuần', monthly: 'Hằng tháng', yearly: 'Hằng năm' }[ev.repeat.freq] + (ev.calType === 'lunar' ? ' (âm)' : ''))
    : '';
  return `<div class="ev ${done ? 'done' : ''}" style="--c:${esc(ev.color)}">
    <label class="ev-check" title="Đánh dấu đã xong"><input type="checkbox" data-done="${esc(ev.id)}" data-k="${k}" ${done ? 'checked' : ''}></label>
    <div class="ev-body" data-edit="${esc(ev.id)}" role="button" tabindex="0">
      <div class="ev-title">${esc(ev.title)}</div>
      <div class="ev-meta">${showDate ? `<b>${WD[weekday(...parseKey(k))]} ${fmtVN(k)}</b> · ` : ''}${time} · ${esc(cat.name)}${rep ? ' · ↻ ' + rep : ''}${ev.location ? ' · 📍 ' + esc(ev.location) : ''}</div>
      ${ev.note ? `<div class="ev-note">${esc(ev.note)}</div>` : ''}
    </div>
  </div>`;
}

function renderCountdowns() {
  const tk = todayKey();
  const list = data.events.filter((e) => e.countdown).map((ev) => ({ ev, next: nextOccurrence(ev, tk) })).filter((x) => x.next)
    .sort((a, b) => a.next.localeCompare(b.next)).slice(0, 6);
  const t = dayNum(...parseKey(tk));
  $('#countdowns').innerHTML = list.map(({ ev, next }) => {
    const n = dayNum(...parseKey(next)) - t;
    return `<div class="cd" style="--c:${esc(ev.color)}" data-edit="${esc(ev.id)}"><b>${n === 0 ? 'Hôm nay' : n}</b>${n ? '<small>ngày nữa</small>' : ''}<span>${esc(ev.title)}</span><small>${fmtVN(next)}</small></div>`;
  }).join('');
}

// ---------- Công việc (agenda) ----------
function renderAgenda() {
  const sel = $('#agendaCat');
  if (!sel.options.length) sel.innerHTML = `<option value="">Tất cả nhóm</option>` + CATEGORIES.map((c) => `<option value="${c.id}">${c.name}</option>`).join('');
  const cat = sel.value, hideDone = $('#agendaHideDone').checked;
  const tk = todayKey(), t = dayNum(...parseKey(tk));
  let from = tk, to = tk;
  if (state.agendaRange === 'week') to = keyOf(...fromDayNum(t + 6));
  if (state.agendaRange === 'month') to = keyOf(...fromDayNum(t + 29));
  if (state.agendaRange === 'overdue') { from = keyOf(...fromDayNum(t - 60)); to = keyOf(...fromDayNum(t - 1)); }
  const evs = data.events.filter((e) => !cat || e.category === cat);
  let occ = occurrencesBetween(evs, from, to);
  if (state.agendaRange === 'overdue') occ = occ.filter((o) => !o.ev.done?.[o.key]);
  const total = occ.length, doneN = occ.filter((o) => o.ev.done?.[o.key]).length;
  if (hideDone) occ = occ.filter((o) => !o.ev.done?.[o.key]);
  $('#agendaStats').innerHTML = total
    ? `<div class="progress"><div style="width:${Math.round((doneN / total) * 100)}%"></div></div><span>${doneN}/${total} việc đã xong</span>`
    : '';
  const groups = new Map();
  for (const o of occ) { if (!groups.has(o.key)) groups.set(o.key, []); groups.get(o.key).push(o.ev); }
  const keys = [...groups.keys()].sort(state.agendaRange === 'overdue' ? (a, b) => b.localeCompare(a) : undefined);
  $('#agendaList').innerHTML = keys.length ? keys.map((k) => {
    const [y, m, d] = parseKey(k); const l = solarToLunar(d, m, y);
    const list = groups.get(k).sort((a, b) => timeOrder(a).localeCompare(timeOrder(b)));
    return `<div class="ag-group"><div class="ag-date ${k === tk ? 'today' : ''}">${WD_FULL[weekday(y, m, d)]}, ${fmtVN(k)} <small>· Âm ${l.day}/${l.month}</small></div>
      ${list.map((ev) => evItem(ev, k)).join('')}</div>`;
  }).join('') : `<p class="muted center">${state.agendaRange === 'overdue' ? 'Không có việc quá hạn. 👍' : 'Không có việc nào trong khoảng này.'}</p>`;
}

// ---------- Năm ----------
function renderYear() {
  const y = state.y, tk = todayKey(), first = settings.mondayFirst ? 1 : 0;
  let html = '';
  for (let m = 1; m <= 12; m++) {
    const startW = (weekday(y, m, 1) - first + 7) % 7;
    const days = new Date(y, m, 0).getDate();
    let cells = Array.from({ length: 7 }, (_, i) => `<b class="${(i + first) % 7 === 0 ? 'sun' : ''}">${WD[(i + first) % 7]}</b>`).join('');
    cells += '<span></span>'.repeat(startW);
    for (let d = 1; d <= days; d++) {
      const k = keyOf(y, m, d), w = weekday(y, m, d);
      const has = data.events.some((ev) => occursOn(ev, y, m, d));
      const hol = holidaysOn(y, m, d).some((h) => h.off);
      cells += `<button data-k="${k}" class="${k === tk ? 'today' : ''} ${w === 0 || hol ? 'sun' : ''} ${has ? 'has' : ''}">${d}</button>`;
    }
    html += `<div class="mini"><h4 data-month="${m}">Tháng ${m}</h4><div class="mini-grid">${cells}</div></div>`;
  }
  $('#yearGrid').innerHTML = `<p class="muted year-cap">Năm âm lịch: ${canChiYear(y)} · chạm vào ngày để xem chi tiết</p>` + html;
}

// ---------- Ghi chú ----------
function renderNotes() {
  const notes = [...data.notes].sort((a, b) => (b.pinned - a.pinned) || (b.updatedAt - a.updatedAt));
  $('#notesGrid').innerHTML = notes.length ? notes.map((n) => `
    <div class="note ${esc(n.color)}" data-note="${esc(n.id)}" role="button" tabindex="0">
      ${n.pinned ? '<span class="pin">📌</span>' : ''}
      <h4>${esc(n.title || 'Không tiêu đề')}</h4>
      <p>${esc(n.content).slice(0, 400)}</p>
      <small>${new Date(n.updatedAt).toLocaleString('vi-VN')}</small>
    </div>`).join('') : '<p class="muted center">Chưa có ghi chú.</p>';
}

// ---------- Hộp thoại sự kiện ----------
function openEvent(id, dateKey) {
  if (settings.readonly && !id) return;
  const f = $('#evForm');
  const ev = id ? data.events.find((e) => e.id === id) : null;
  state.editingId = ev ? ev.id : null;
  $('#evTitleH').textContent = ev ? (settings.readonly ? 'Chi tiết sự kiện' : 'Sửa sự kiện') : 'Thêm sự kiện';
  f.category.innerHTML = CATEGORIES.map((c) => `<option value="${c.id}">${c.name}</option>`).join('');
  const e = ev || {
    title: '', date: dateKey || state.selected, endDate: '', calType: 'solar', allDay: false, start: '08:00', end: '09:00',
    repeat: { freq: 'none', interval: 1, weekdays: [], until: '' }, category: 'work', color: catById('work').color,
    remind: null, location: '', note: '', countdown: false,
  };
  f.title.value = e.title; f.date.value = e.date; f.endDate.value = e.endDate || ''; f.calType.value = e.calType;
  f.allDay.checked = e.allDay; f.start.value = e.start || '08:00'; f.end.value = e.end || '';
  f.freq.value = e.repeat.freq; f.interval.value = e.repeat.interval || 1; f.until.value = e.repeat.until || '';
  f.category.value = e.category; f.color.value = e.color; f.remind.value = e.remind ?? '';
  f.location.value = e.location || ''; f.note.value = e.note || ''; f.countdown.checked = !!e.countdown;
  const [sy, sm, sd] = parseKey(e.date);
  const wds = e.repeat.weekdays?.length ? e.repeat.weekdays : [weekday(sy, sm, sd)];
  $('#evWeekdays').innerHTML = [1, 2, 3, 4, 5, 6, 0].map((w) => `<label><input type="checkbox" value="${w}" ${wds.includes(w) ? 'checked' : ''}><span>${WD[w]}</span></label>`).join('');
  $('#evDelete').hidden = !ev || settings.readonly;
  $$('input,select,textarea', f).forEach((el) => { el.disabled = settings.readonly; });
  $('button[type=submit]', f).hidden = settings.readonly;
  syncEvForm();
  $('#evDialog').showModal();
  if (!ev) f.title.focus();
}

function syncEvForm() {
  const f = $('#evForm');
  const freq = f.freq.value;
  $$('.rep', f).forEach((el) => (el.hidden = freq === 'none'));
  $('#evWeekdays').hidden = freq !== 'weekly';
  $$('.time', f).forEach((el) => (el.hidden = f.allDay.checked));
  $('.solar-only', f).hidden = freq !== 'none';
  const lunar = f.calType.value === 'lunar';
  // Âm lịch chỉ có ý nghĩa với lặp hằng tháng/hằng năm
  [...f.freq.options].forEach((o) => { o.disabled = lunar && ['daily', 'weekly'].includes(o.value); });
  if (lunar && ['daily', 'weekly'].includes(freq)) f.freq.value = 'yearly';
  const hint = $('#evLunarHint');
  if (f.date.value) {
    const [y, m, d] = parseKey(f.date.value);
    const l = solarToLunar(d, m, y);
    hint.innerHTML = `Ngày âm: <b>${l.day}/${l.month}${l.leap ? ' (nhuận)' : ''} năm ${canChiYear(l.year)}</b>` +
      (lunar ? ' — sự kiện sẽ lặp theo ngày âm này.' : '');
  } else hint.textContent = '';
}

function saveEventFromForm() {
  const f = $('#evForm');
  const [y, m, d] = parseKey(f.date.value);
  const l = solarToLunar(d, m, y);
  const old = state.editingId ? data.events.find((e) => e.id === state.editingId) : null;
  const ev = {
    id: old?.id || uid(),
    title: f.title.value.trim() || '(Không tiêu đề)',
    date: f.date.value,
    endDate: f.freq.value === 'none' && f.endDate.value > f.date.value ? f.endDate.value : '',
    calType: f.calType.value,
    lunar: { d: l.day, m: l.month, y: l.year, leap: l.leap },
    allDay: f.allDay.checked,
    start: f.allDay.checked ? '' : f.start.value,
    end: f.allDay.checked ? '' : f.end.value,
    location: f.location.value.trim(),
    note: f.note.value.trim(),
    color: f.color.value,
    category: f.category.value,
    repeat: {
      freq: f.freq.value,
      interval: Math.max(1, +f.interval.value || 1),
      weekdays: f.freq.value === 'weekly' ? $$('#evWeekdays input:checked').map((i) => +i.value) : [],
      until: f.freq.value !== 'none' ? f.until.value : '',
    },
    remind: f.remind.value === '' ? null : +f.remind.value,
    countdown: f.countdown.checked,
    done: old?.done || {},
    createdAt: old?.createdAt || Date.now(),
    updatedAt: Date.now(),
  };
  if (old) Object.assign(old, ev); else data.events.push(ev);
  state.selected = ev.date;
  [state.y, state.m] = parseKey(ev.date);
  persist();
  toast(old ? 'Đã cập nhật sự kiện' : 'Đã thêm sự kiện');
}

function deleteEvent(id) {
  data.events = data.events.filter((e) => e.id !== id);
  data.deleted[id] = Date.now();
  persist();
  toast('Đã xoá sự kiện');
}

function toggleDone(id, k, checked) {
  const ev = data.events.find((e) => e.id === id);
  if (!ev) return;
  ev.done = ev.done || {};
  if (checked) ev.done[k] = true; else delete ev.done[k];
  ev.updatedAt = Date.now();
  persist();
}

// ---------- Ghi chú ----------
function openNote(id) {
  if (settings.readonly && !id) return;
  const f = $('#noteForm');
  const n = id ? data.notes.find((x) => x.id === id) : null;
  state.editingNoteId = n?.id || null;
  f.title.value = n?.title || ''; f.content.value = n?.content || ''; f.color.value = n?.color || 'yellow'; f.pinned.checked = !!n?.pinned;
  $('#noteDelete').hidden = !n || settings.readonly;
  $$('input,select,textarea', f).forEach((el) => { el.disabled = settings.readonly; });
  $('button[type=submit]', f).hidden = settings.readonly;
  $('#noteDialog').showModal();
}

function saveNoteFromForm() {
  const f = $('#noteForm');
  const old = state.editingNoteId ? data.notes.find((x) => x.id === state.editingNoteId) : null;
  const n = {
    id: old?.id || uid(), title: f.title.value.trim(), content: f.content.value, color: f.color.value,
    pinned: f.pinned.checked, createdAt: old?.createdAt || Date.now(), updatedAt: Date.now(),
  };
  if (old) Object.assign(old, n); else data.notes.push(n);
  persist();
}

// ---------- Đồng bộ ----------
const hasFSA = 'showSaveFilePicker' in window;
const FILE_NAME = 'lich-dc.json';

function exportText() { return JSON.stringify(buildExport(data), null, 2); }

function markExported(how) {
  data.meta.lastExport = Date.now(); data.meta.lastExportHow = how;
  saveData(data); renderSync();
}

function downloadJson() {
  const blob = new Blob([exportText()], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  const t = new Date();
  a.download = `lich-dc-${t.getFullYear()}${pad(t.getMonth() + 1)}${pad(t.getDate())}-${pad(t.getHours())}${pad(t.getMinutes())}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  markExported('tải xuống');
  toast('Đã tải file JSON. Hãy chuyển/lưu file vào thư mục OneDrive.');
}

async function shareJson() {
  const file = new File([exportText()], FILE_NAME, { type: 'application/json' });
  try {
    await navigator.share({ files: [file], title: 'Lịch DC' });
    markExported('chia sẻ');
  } catch (e) { if (e.name !== 'AbortError') toast('Không chia sẻ được: ' + e.message); }
}

async function ensurePerm(handle, mode) {
  const opts = { mode };
  if ((await handle.queryPermission(opts)) === 'granted') return true;
  return (await handle.requestPermission(opts)) === 'granted';
}

async function writeToHandle(handle) {
  const w = await handle.createWritable();
  await w.write(exportText());
  await w.close();
}

async function saveAs() {
  try {
    const h = await window.showSaveFilePicker({
      suggestedName: FILE_NAME,
      types: [{ description: 'Lịch DC JSON', accept: { 'application/json': ['.json'] } }],
    });
    await writeToHandle(h);
    state.fileHandle = h; await idbSet('fileHandle', h);
    markExported('file ' + h.name);
    toast('Đã lưu và liên kết file ' + h.name);
  } catch (e) { if (e.name !== 'AbortError') toast('Lỗi lưu file: ' + e.message); }
}

async function saveLinked(quiet = false) {
  if (!state.fileHandle) return saveAs();
  try {
    if (!(await ensurePerm(state.fileHandle, 'readwrite'))) { if (!quiet) toast('Chưa được cấp quyền ghi file.'); return; }
    await writeToHandle(state.fileHandle);
    markExported('file ' + state.fileHandle.name);
    if (!quiet) toast('Đã lưu vào ' + state.fileHandle.name);
  } catch (e) { toast('Lỗi lưu file: ' + e.message); }
}

let autoSaveTimer;
function autoSaveDebounced() {
  clearTimeout(autoSaveTimer);
  autoSaveTimer = setTimeout(() => saveLinked(true), 1200);
}

function applyImport(text, source) {
  let inc;
  try { inc = parseImport(text); } catch (e) { toast('❌ ' + e.message, 5000); return; }
  if (state.importMode === 'replace') {
    if (!confirm(`Thay thế toàn bộ dữ liệu trên máy này bằng ${inc.events.length} sự kiện và ${inc.notes.length} ghi chú từ file?`)) return;
    data = { ...data, events: inc.events, notes: inc.notes, deleted: inc.deleted };
    data.meta.lastImport = Date.now(); data.meta.lastImportFrom = source; data.meta.lastImportFileDate = inc.exportedAt;
    saveData(data); render();
    toast(`✅ Đã nạp ${inc.events.length} sự kiện, ${inc.notes.length} ghi chú.`, 4000);
  } else {
    const { data: merged, stats } = mergeData(data, inc);
    data = merged;
    data.meta.lastImport = Date.now(); data.meta.lastImportFrom = source; data.meta.lastImportFileDate = inc.exportedAt;
    saveData(data); render();
    toast(`✅ Đồng bộ xong: +${stats.added} mới, ${stats.updated} cập nhật, ${stats.removed} xoá.`, 4500);
  }
}

async function importFile(file) {
  if (!file) return;
  if (file.size > 20 * 1024 * 1024) { toast('File quá lớn (>20MB).'); return; }
  applyImport(await file.text(), file.name);
}

async function pickImport() {
  // PC Chrome/Edge: dùng showOpenFilePicker để có thể liên kết file
  if ('showOpenFilePicker' in window) {
    try {
      const [h] = await window.showOpenFilePicker({ types: [{ description: 'Lịch DC JSON', accept: { 'application/json': ['.json'] } }] });
      const file = await h.getFile();
      state.fileHandle = h; await idbSet('fileHandle', h);
      await importFile(file);
      renderSync();
    } catch (e) { if (e.name !== 'AbortError') toast('Lỗi mở file: ' + e.message); }
    return;
  }
  $('#fileInput').click();
}

async function reloadLinked() {
  if (!state.fileHandle) return;
  try {
    if (!(await ensurePerm(state.fileHandle, 'read'))) return;
    await importFile(await state.fileHandle.getFile());
  } catch (e) { toast('Không đọc được file: ' + e.message); }
}

// ---------- Đồng bộ đám mây (Google Drive / OneDrive) ----------
const PROVIDER_NAME = { google: 'Google Drive', onedrive: 'OneDrive' };
let syncing = false;
function setSyncBusy(b) {
  syncing = b;
  $$('.js-sync').forEach((el) => { el.classList.toggle('spin', b); el.disabled = b; });
}

/** Một chạm: tải file mới nhất → gộp → đẩy lên nếu đám mây thiếu thay đổi của máy này */
async function cloudSync({ quiet = false } = {}) {
  const cs = cloud.cloudState();
  if (!cloud.isConfigured(cs)) {
    if (!quiet) { closeDrawer(); setView('sync'); toast('Hãy chọn Google Drive hoặc OneDrive và nhập Client ID trước.', 4000); }
    return;
  }
  if (syncing) return;
  setSyncBusy(true);
  try {
    const remote = await cloud.download();
    let pushed = false, msg;
    if (remote) {
      const inc = parseImport(remote.text);
      if (settings.readonly) {
        data = { ...data, events: inc.events, notes: inc.notes, deleted: inc.deleted };
        msg = `Đã nạp ${inc.events.length} sự kiện từ ${PROVIDER_NAME[cs.provider]}.`;
      } else {
        // Đám mây có thiếu gì so với máy này không? (tính trước khi gộp)
        const back = mergeData(parseImport(remote.text), JSON.parse(JSON.stringify(data))).stats;
        const { data: merged, stats } = mergeData(data, inc);
        data = merged;
        if (back.added + back.updated + back.removed > 0) { await cloud.upload(exportText()); pushed = true; }
        msg = `Đồng bộ xong: +${stats.added} mới, ${stats.updated} cập nhật, ${stats.removed} xoá${pushed ? ', đã đẩy thay đổi lên' : ''}.`;
      }
      data.meta.lastImportFileDate = remote.modified;
      data.meta.lastImport = Date.now(); data.meta.lastImportFrom = PROVIDER_NAME[cs.provider];
    } else if (!settings.readonly) {
      await cloud.upload(exportText()); pushed = true;
      msg = `Chưa có file trên ${PROVIDER_NAME[cs.provider]}, đã tạo mới từ dữ liệu máy này.`;
    } else msg = `Chưa có file dữ liệu trên ${PROVIDER_NAME[cs.provider]}.`;
    data.meta.lastCloudSync = Date.now();
    if (pushed) { data.meta.lastExport = Date.now(); data.meta.lastExportHow = PROVIDER_NAME[cs.provider]; }
    saveData(data); render();
    toast('✅ ' + msg, 4000);
  } catch (e) {
    if (e.needLogin) {
      toast('Đang chuyển sang trang đăng nhập ' + PROVIDER_NAME[cs.provider] + '…');
      try { await cloud.signIn({ resumeSync: true }); } catch (e2) { toast('❌ ' + e2.message, 5000); }
    } else toast('❌ ' + e.message, 6000);
  } finally { setSyncBusy(false); renderSyncBadge(); }
}

let cloudUpTimer;
function cloudAutoUpload() {
  const cs = cloud.cloudState();
  if (!cs.autoUpload || !cloud.isConfigured(cs) || !cloud.isSignedIn(cs)) return;
  clearTimeout(cloudUpTimer);
  cloudUpTimer = setTimeout(async () => {
    try {
      // Gộp với bản trên mây trước để không ghi đè thay đổi từ máy khác
      const remote = await cloud.download();
      if (remote) data = mergeData(data, parseImport(remote.text)).data;
      await cloud.upload(exportText());
      data.meta.lastCloudSync = data.meta.lastExport = Date.now(); data.meta.lastExportHow = PROVIDER_NAME[cs.provider];
      saveData(data); renderSyncBadge();
      if (state.view === 'sync') renderSync();
    } catch (e) { if (!e.needLogin) toast('Chưa đẩy được lên mây: ' + e.message); }
  }, 2500);
}

function renderSyncBadge() {
  const cs = cloud.cloudState();
  const t = data.meta.lastCloudSync;
  const txt = cloud.isConfigured(cs)
    ? (t ? 'Lần cuối: ' + new Date(t).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }) : 'Chưa đồng bộ') + ' · ' + PROVIDER_NAME[cs.provider]
    : 'Chưa kết nối Google Drive / OneDrive';
  $$('.js-sync-time').forEach((el) => (el.textContent = txt));
}

function renderCloud() {
  const cs = cloud.cloudState();
  $('#cloudProvider').value = cs.provider;
  $('#cloudGoogleId').value = cs.googleClientId;
  $('#cloudMsId').value = cs.microsoftClientId;
  $('#cloudGoogleWrap').hidden = cs.provider !== 'google';
  $('#cloudMsWrap').hidden = cs.provider !== 'onedrive';
  $('#cloudActions').hidden = !cs.provider;
  $$('.cloud-redirect').forEach((el) => (el.textContent = cloud.redirectUri()));
  $('#cloudAutoOpen').checked = cs.autoSyncOnOpen;
  $('#cloudAutoUp').checked = cs.autoUpload;
  const signed = cloud.isSignedIn(cs);
  $('#cloudStatus').innerHTML = !cs.provider ? 'Chưa chọn dịch vụ đám mây.'
    : !cloud.isConfigured(cs) ? '⚠ Chưa có Client ID. Xem HUONG-DAN.md, mục "Đồng bộ đám mây".'
    : signed ? `✅ Đã đăng nhập ${esc(PROVIDER_NAME[cs.provider])}${cs.account ? ' · <b>' + esc(cs.account) + '</b>' : ''}. File: <b>${esc(cs.fileName)}</b>${cs.provider === 'onedrive' ? ' (OneDrive › Ứng dụng)' : ''}`
    : `Chưa đăng nhập ${esc(PROVIDER_NAME[cs.provider])}${cs.account ? ' (lần trước: ' + esc(cs.account) + ')' : ''}. Bấm "Đồng bộ ngay" để đăng nhập.`;
  $('#cloudSignOut').hidden = !signed && !cs.account;
}

function renderSync() {
  renderCloud();
  const m = data.meta;
  const fmt = (t) => (t ? new Date(t).toLocaleString('vi-VN') : 'chưa có');
  $('#syncStatus').innerHTML = `
    <div><span>Sự kiện</span><b>${data.events.length}</b></div>
    <div><span>Ghi chú</span><b>${data.notes.length}</b></div>
    <div><span>Xuất gần nhất</span><b>${fmt(m.lastExport)}</b></div>
    <div><span>Nhập gần nhất</span><b>${fmt(m.lastImport)}${m.lastImportFileDate ? `<small>file tạo lúc ${fmt(Date.parse(m.lastImportFileDate))}</small>` : ''}</b></div>
    ${state.fileHandle ? `<div class="wide"><span>File đã liên kết</span><b>${esc(state.fileHandle.name)}</b></div>` : ''}
    ${m.lastLocalChange && (!m.lastExport || m.lastLocalChange > m.lastExport) ? '<div class="wide warn">⚠ Có thay đổi chưa xuất ra file.</div>' : ''}`;
  $('#btnSaveLinked').hidden = !hasFSA || !state.fileHandle;
  $('#btnSaveAs').hidden = !hasFSA;
  $('#btnReloadLinked').hidden = !state.fileHandle;
  $('#autoSaveWrap').hidden = !hasFSA || !state.fileHandle;
  $('#autoSave').checked = settings.autoSave;
  $('#btnShare').hidden = !(navigator.canShare && navigator.canShare({ files: [new File(['{}'], 'a.json', { type: 'application/json' })] }));
  $('#exportHint').textContent = hasFSA
    ? 'Máy tính (Chrome/Edge): bấm "Chọn file để lưu" và chọn thư mục OneDrive (VD: C:\\Users\\<tên>\\OneDrive\\Lich). Lần sau chỉ cần bấm "Lưu vào file đã liên kết" hoặc bật tự động lưu.'
    : 'Trình duyệt này không ghi thẳng vào thư mục được: hãy tải file về rồi chuyển vào OneDrive, hoặc dùng "Chia sẻ" → OneDrive trên điện thoại.';
  $('#importModeHint').textContent = state.importMode === 'merge'
    ? 'Gộp: thêm sự kiện mới, cập nhật sự kiện đã sửa (bản sửa sau cùng thắng), xoá sự kiện đã bị xoá ở máy kia. Không mất dữ liệu riêng của máy này.'
    : 'Thay thế: xoá toàn bộ dữ liệu trên máy này rồi nạp lại từ file. Dùng khi điện thoại chỉ để xem.';
  $('#optMondayFirst').checked = settings.mondayFirst;
  $('#optHolidays').checked = settings.holidays;
  $('#optReadonly').checked = settings.readonly;
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  $('#iosHint').textContent = isIOS && !navigator.standalone
    ? 'iPhone/iPad: mở bằng Safari → nút Chia sẻ → "Thêm vào MH chính" để cài ứng dụng và dùng offline.'
    : '';
}

// ---------- Xuất ICS ----------
function buildIcs() {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//LichDC//VI', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Lịch DC',
    'BEGIN:VTIMEZONE', 'TZID:Asia/Ho_Chi_Minh', 'BEGIN:STANDARD', 'DTSTART:19700101T000000', 'TZOFFSETFROM:+0700', 'TZOFFSETTO:+0700', 'TZNAME:ICT', 'END:STANDARD', 'END:VTIMEZONE'];
  const icsEsc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  const dt = (k, t) => k.replace(/-/g, '') + (t ? 'T' + t.replace(':', '') + '00' : '');
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const push = (ev, k, uidSuffix = '', rrule = '') => {
    lines.push('BEGIN:VEVENT', `UID:${ev.id}${uidSuffix}@lichdc`, `DTSTAMP:${stamp}`);
    if (ev.allDay || !ev.start) {
      const endK = ev.endDate && !uidSuffix ? ev.endDate : k;
      lines.push(`DTSTART;VALUE=DATE:${dt(k)}`, `DTEND;VALUE=DATE:${dt(keyOf(...fromDayNum(dayNum(...parseKey(endK)) + 1)))}`);
    } else {
      lines.push(`DTSTART;TZID=Asia/Ho_Chi_Minh:${dt(k, ev.start)}`);
      if (ev.end && ev.end > ev.start) lines.push(`DTEND;TZID=Asia/Ho_Chi_Minh:${dt(k, ev.end)}`);
    }
    lines.push(`SUMMARY:${icsEsc(ev.title)}`);
    if (ev.location) lines.push(`LOCATION:${icsEsc(ev.location)}`);
    if (ev.note) lines.push(`DESCRIPTION:${icsEsc(ev.note)}`);
    if (rrule) lines.push(rrule);
    if (ev.remind !== null && ev.remind !== undefined) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEsc(ev.title)}`, `TRIGGER:-PT${ev.remind}M`, 'END:VALARM');
    lines.push('END:VEVENT');
  };
  const tk = todayKey();
  for (const ev of data.events) {
    const r = ev.repeat || { freq: 'none' };
    if (ev.calType === 'lunar' && r.freq !== 'none') {
      // Lịch điện thoại không hiểu âm lịch → trải ra từng lần trong 5 năm tới
      const to = keyOf(...fromDayNum(dayNum(...parseKey(tk)) + 365 * 5));
      const from = ev.date > tk ? ev.date : keyOf(...fromDayNum(dayNum(...parseKey(tk)) - 31));
      occurrencesBetween([ev], from, to).forEach((o) => push(ev, o.key, '-' + o.key));
    } else if (r.freq !== 'none') {
      const map = { daily: 'DAILY', weekly: 'WEEKLY', monthly: 'MONTHLY', yearly: 'YEARLY' };
      let rule = `RRULE:FREQ=${map[r.freq]};INTERVAL=${r.interval || 1}`;
      if (r.freq === 'weekly' && r.weekdays?.length) rule += ';BYDAY=' + r.weekdays.map((w) => ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'][w]).join(',');
      if (r.until) rule += `;UNTIL=${dt(r.until)}T235959Z`;
      push(ev, ev.date, '', rule);
    } else push(ev, ev.date);
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

function downloadIcs() {
  const blob = new Blob([buildIcs()], { type: 'text/calendar' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = 'lich-dc.ics';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('Đã xuất file .ics');
}

// ---------- Nhắc việc (khi ứng dụng đang mở) ----------
const notified = new Set();
function checkReminders() {
  const t = new Date(), tk = todayKey(), nowMin = t.getHours() * 60 + t.getMinutes();
  const tomorrow = keyOf(...fromDayNum(dayNum(...parseKey(tk)) + 1));
  for (const ev of data.events) {
    if (ev.remind === null || ev.remind === undefined || ev.allDay || !ev.start) continue;
    const [h, mi] = ev.start.split(':').map(Number);
    for (const k of [tk, tomorrow]) {
      const [y, m, d] = parseKey(k);
      if (!occursOn(ev, y, m, d) || ev.done?.[k]) continue;
      const startMin = h * 60 + mi + (k === tk ? 0 : 1440);
      const diff = startMin - nowMin;
      const key = ev.id + k;
      if (diff <= ev.remind && diff >= ev.remind - 2 && !notified.has(key)) {
        notified.add(key);
        const body = `${ev.start} ${fmtVN(k)}${ev.location ? ' · ' + ev.location : ''}`;
        toast(`🔔 ${ev.title} — ${body}`, 8000);
        if ('Notification' in window && Notification.permission === 'granted') {
          navigator.serviceWorker?.ready.then((reg) => reg.showNotification(ev.title, { body, icon: 'icons/icon-192.png', tag: key }))
            .catch(() => { try { new Notification(ev.title, { body }); } catch { /* */ } });
        }
      }
    }
  }
}

// ---------- Tìm kiếm ----------
function runSearch(q) {
  q = q.trim().toLowerCase();
  const out = $('#searchResults');
  if (!q) { out.innerHTML = ''; return; }
  const tk = todayKey();
  const evs = data.events.filter((e) => (e.title + ' ' + e.note + ' ' + e.location).toLowerCase().includes(q)).slice(0, 50);
  const notes = data.notes.filter((n) => (n.title + ' ' + n.content).toLowerCase().includes(q)).slice(0, 20);
  out.innerHTML = (evs.map((ev) => evItem(ev, nextOccurrence(ev, tk) || ev.date, true)).join('') +
    notes.map((n) => `<div class="note ${esc(n.color)} small" data-note="${esc(n.id)}"><h4>📝 ${esc(n.title || 'Ghi chú')}</h4><p>${esc(n.content).slice(0, 160)}</p></div>`).join(''))
    || '<p class="muted">Không tìm thấy.</p>';
}

// ---------- Sự kiện giao diện ----------
function shiftMonth(delta) {
  if (state.view === 'year') state.y += delta;
  else { state.m += delta; if (state.m < 1) { state.m = 12; state.y--; } if (state.m > 12) { state.m = 1; state.y++; } }
  render();
}

function selectDay(k) {
  const [y, m] = parseKey(k);
  state.selected = k;
  if (y !== state.y || m !== state.m) { state.y = y; state.m = m; }
  if (state.view !== 'month') setView('month'); else render();
}

function bind() {
  $('#btnPrev').onclick = () => shiftMonth(-1);
  $('#btnNext').onclick = () => shiftMonth(1);
  $('#btnTitle').onclick = () => setView(state.view === 'year' ? 'month' : 'year');
  $('#btnToday').onclick = () => { const t = new Date(); state.y = t.getFullYear(); state.m = t.getMonth() + 1; selectDay(todayKey()); };
  $$('.js-sync').forEach((b) => (b.onclick = () => { closeDrawer(); cloudSync(); }));
  // Ngăn kéo menu (điện thoại)
  $('#edgeMenu').onclick = openDrawer;
  $('#drawerBackdrop').onclick = closeDrawer;
  $('#drawer').addEventListener('click', (e) => {
    const b = e.target.closest('[data-go]'); if (!b) return;
    const go = b.dataset.go;
    closeDrawer();
    if (go === 'today') $('#btnToday').click();
    else if (go === 'search') $('#btnSearch').click();
    else if (go === 'add') openEvent(null, state.selected);
    else setView(go);
  });
  // Vuốt từ mép phải vào để mở menu, vuốt ngược lại để đóng
  let ex = null;
  document.addEventListener('touchstart', (e) => { const x = e.touches[0].clientX; ex = x > window.innerWidth - 22 ? x : null; }, { passive: true });
  document.addEventListener('touchend', (e) => { if (ex !== null && ex - e.changedTouches[0].clientX > 50) openDrawer(); ex = null; });
  let dx0 = null;
  $('#drawer').addEventListener('touchstart', (e) => { dx0 = e.touches[0].clientX; }, { passive: true });
  $('#drawer').addEventListener('touchend', (e) => { if (dx0 !== null && e.changedTouches[0].clientX - dx0 > 60) closeDrawer(); dx0 = null; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDrawer(); });

  // Đám mây
  $('#cloudProvider').onchange = (e) => { cloud.updateCloud({ provider: e.target.value, token: null, expires: 0, refresh: null, fileId: '' }); renderSync(); renderSyncBadge(); };
  $('#cloudGoogleId').onchange = (e) => { cloud.updateCloud({ googleClientId: e.target.value.trim() }); renderSync(); renderSyncBadge(); };
  $('#cloudMsId').onchange = (e) => { cloud.updateCloud({ microsoftClientId: e.target.value.trim() }); renderSync(); renderSyncBadge(); };
  $('#cloudAutoOpen').onchange = (e) => cloud.updateCloud({ autoSyncOnOpen: e.target.checked });
  $('#cloudAutoUp').onchange = (e) => cloud.updateCloud({ autoUpload: e.target.checked });
  $('#cloudSignOut').onclick = () => { cloud.signOut(); renderSync(); toast('Đã đăng xuất khỏi đám mây trên máy này.'); };
  const cloudErr = (e) => { if (e.needLogin) cloud.signIn().catch((x) => toast('❌ ' + x.message)); else toast('❌ ' + e.message, 5000); };
  $('#cloudPush').onclick = async () => {
    if (!confirm('Ghi đè file trên đám mây bằng dữ liệu của máy này?')) return;
    setSyncBusy(true);
    try { await cloud.upload(exportText()); data.meta.lastCloudSync = data.meta.lastExport = Date.now(); saveData(data); renderSync(); toast('✅ Đã tải lên đám mây.'); }
    catch (e) { cloudErr(e); } finally { setSyncBusy(false); renderSyncBadge(); }
  };
  $('#cloudPull').onclick = async () => {
    if (!confirm('Thay toàn bộ dữ liệu máy này bằng file trên đám mây?')) return;
    setSyncBusy(true);
    try {
      const r = await cloud.download();
      if (!r) { toast('Chưa có file trên đám mây.'); return; }
      const inc = parseImport(r.text);
      data = { ...data, events: inc.events, notes: inc.notes, deleted: inc.deleted };
      data.meta.lastCloudSync = Date.now(); saveData(data); render(); toast(`✅ Đã nạp ${inc.events.length} sự kiện.`);
    } catch (e) { cloudErr(e); } finally { setSyncBusy(false); renderSyncBadge(); }
  };

  $('#tabs').onclick = (e) => { const b = e.target.closest('button[data-view]'); if (b) setView(b.dataset.view); };
  $('#fab').onclick = () => (state.view === 'notes' ? openNote() : openEvent(null, state.selected));

  // Vuốt trái/phải để đổi tháng
  let sx = null, sy = null;
  const grid = $('#view-month .month-wrap');
  grid.addEventListener('touchstart', (e) => {
    sx = e.touches[0].clientX; sy = e.touches[0].clientY;
    if (sx > window.innerWidth - 22) sx = null; // mép phải dành cho mở menu
  }, { passive: true });
  grid.addEventListener('touchend', (e) => {
    if (sx === null) return;
    const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) shiftMonth(dx < 0 ? 1 : -1);
    sx = null;
  });

  // Uỷ quyền click
  document.addEventListener('click', (e) => {
    const cell = e.target.closest('[data-k]');
    const done = e.target.closest('input[data-done]');
    if (done) { if (settings.readonly) { e.preventDefault(); toast('Đang ở chế độ chỉ xem'); return; } toggleDone(done.dataset.done, done.dataset.k, done.checked); return; }
    const add = e.target.closest('[data-add]');
    if (add) { openEvent(null, add.dataset.add); return; }
    const edit = e.target.closest('[data-edit]');
    if (edit) { if ($('#searchDialog').open) $('#searchDialog').close(); openEvent(edit.dataset.edit); return; }
    const note = e.target.closest('[data-note]');
    if (note) { if ($('#searchDialog').open) $('#searchDialog').close(); openNote(note.dataset.note); return; }
    const hm = e.target.closest('[data-month]');
    if (hm) { state.m = +hm.dataset.month; setView('month'); return; }
    if (cell && (cell.closest('#monthGrid') || cell.closest('#yearGrid'))) {
      if (cell.dataset.k === state.selected && cell.closest('#monthGrid') && window.matchMedia('(min-width: 900px)').matches && !settings.readonly) openEvent(null, cell.dataset.k);
      else selectDay(cell.dataset.k);
      if (window.matchMedia('(max-width: 899px)').matches && cell.closest('#monthGrid')) $('#dayPanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('[data-edit],[data-note]')) e.target.click();
    if (document.querySelector('dialog[open]') || e.target.matches('input,textarea,select')) return;
    if (e.key === 'ArrowLeft') shiftMonth(-1);
    if (e.key === 'ArrowRight') shiftMonth(1);
    if (e.key === 'n' && !settings.readonly) openEvent(null, state.selected);
  });

  $$('dialog [data-close]').forEach((b) => (b.onclick = () => b.closest('dialog').close()));
  $$('dialog').forEach((d) => d.addEventListener('click', (e) => { if (e.target === d) d.close(); }));

  const f = $('#evForm');
  ['freq', 'allDay', 'date'].forEach((n) => f[n].addEventListener('change', syncEvForm));
  f.calType.addEventListener('change', () => { if (f.calType.value === 'lunar' && f.freq.value === 'none') f.freq.value = 'yearly'; syncEvForm(); });
  f.category.addEventListener('change', () => { f.color.value = catById(f.category.value).color; });
  f.addEventListener('submit', (e) => { e.preventDefault(); if (settings.readonly) return; saveEventFromForm(); $('#evDialog').close(); });
  $('#evDelete').onclick = () => {
    if (state.editingId && confirm('Xoá sự kiện này (tất cả các lần lặp)?')) { deleteEvent(state.editingId); $('#evDialog').close(); }
  };

  $('#btnAddNote').onclick = () => openNote();
  $('#noteForm').addEventListener('submit', (e) => { e.preventDefault(); if (settings.readonly) return; saveNoteFromForm(); $('#noteDialog').close(); });
  $('#noteDelete').onclick = () => {
    if (state.editingNoteId && confirm('Xoá ghi chú này?')) {
      data.notes = data.notes.filter((n) => n.id !== state.editingNoteId);
      data.deleted[state.editingNoteId] = Date.now(); persist(); $('#noteDialog').close();
    }
  };

  $('#agendaRange').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    state.agendaRange = b.dataset.r; $$('#agendaRange button').forEach((x) => x.classList.toggle('active', x === b)); renderAgenda();
  };
  $('#agendaHideDone').onchange = renderAgenda;
  $('#agendaCat').onchange = renderAgenda;

  // Đổi ngày
  const t = new Date();
  $('#cvSolar').value = todayKey(); $('#cvLY').value = t.getFullYear();
  const cvS = () => {
    if (!$('#cvSolar').value) return;
    const [y, m, d] = parseKey($('#cvSolar').value); const li = lunarInfo(d, m, y);
    $('#cvSolarOut').innerHTML = `<b>${li.day}/${li.month}${li.leap ? ' (nhuận)' : ''}/${li.year}</b> — ngày ${li.dayName}, tháng ${li.monthName}, năm ${li.yearName}<br><small>${WD_FULL[weekday(y, m, d)]} · Tiết ${li.tietKhi}</small>`;
  };
  const cvL = () => {
    const r = lunarToSolar(+$('#cvLD').value, +$('#cvLM').value, +$('#cvLY').value, $('#cvLeap').checked ? 1 : 0);
    if (!r) { $('#cvLunarOut').innerHTML = '<span class="warn">Năm này không có tháng nhuận đó.</span>'; return; }
    const [d, m, y] = r; const l = solarToLunar(d, m, y);
    $('#cvLunarOut').innerHTML = (l.day !== +$('#cvLD').value ? '<span class="warn">Tháng âm này không có ngày 30.</span><br>' : '') +
      `<b>${WD_FULL[weekday(y, m, d)]}, ${pad(d)}/${pad(m)}/${y}</b> <button class="btn small" data-k="${keyOf(y, m, d)}">Xem trên lịch</button>`;
  };
  $('#cvSolar').oninput = cvS; ['cvLD', 'cvLM', 'cvLY', 'cvLeap'].forEach((id) => ($('#' + id).oninput = cvL));
  $('#cvLunarOut').addEventListener('click', (e) => { const b = e.target.closest('[data-k]'); if (b) selectDay(b.dataset.k); });
  cvS(); cvL();

  // Đồng bộ
  $('#btnDownload').onclick = downloadJson;
  $('#btnShare').onclick = shareJson;
  $('#btnSaveAs').onclick = saveAs;
  $('#btnSaveLinked').onclick = () => saveLinked();
  $('#btnImport').onclick = pickImport;
  $('#btnReloadLinked').onclick = reloadLinked;
  $('#fileInput').onchange = (e) => { importFile(e.target.files[0]); e.target.value = ''; };
  $('#importMode').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    state.importMode = b.dataset.m; $$('#importMode button').forEach((x) => x.classList.toggle('active', x === b)); renderSync();
  };
  $('#autoSave').onchange = (e) => { settings.autoSave = e.target.checked; saveSettings(settings); if (settings.autoSave) saveLinked(); };
  $('#btnIcs').onclick = downloadIcs;
  $('#btnNotify').onclick = async () => {
    if (!('Notification' in window)) { toast('Trình duyệt này không hỗ trợ thông báo. Trên iPhone hãy cài ứng dụng ra màn hình chính trước.'); return; }
    const p = await Notification.requestPermission();
    toast(p === 'granted' ? 'Đã bật thông báo (nhắc khi ứng dụng đang mở).' : 'Thông báo bị từ chối.');
  };
  $('#btnClear').onclick = () => {
    if (!confirm('Xoá TOÀN BỘ sự kiện và ghi chú trên thiết bị này? (Không ảnh hưởng file JSON đã lưu)')) return;
    data = { events: [], notes: [], deleted: {}, meta: { deviceId: data.meta.deviceId } }; saveData(data); render(); toast('Đã xoá dữ liệu.');
  };
  $('#optMondayFirst').onchange = (e) => { settings.mondayFirst = e.target.checked; saveSettings(settings); };
  $('#optHolidays').onchange = (e) => { settings.holidays = e.target.checked; saveSettings(settings); };
  $('#optReadonly').onchange = (e) => { settings.readonly = e.target.checked; saveSettings(settings); setView(state.view); };

  // Tìm kiếm
  $('#btnSearch').onclick = () => { $('#searchDialog').showModal(); $('#searchInput').focus(); };
  $('#searchInput').oninput = (e) => runSearch(e.target.value);

  // Kéo thả file JSON vào cửa sổ (PC)
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => { e.preventDefault(); const file = e.dataTransfer.files?.[0]; if (file) importFile(file); });

  // Cài đặt PWA
  let deferred;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; $('#btnInstall').hidden = false; });
  $('#btnInstall').onclick = async () => { if (!deferred) return; deferred.prompt(); await deferred.userChoice; deferred = null; $('#btnInstall').hidden = true; };

  // Mở file .json từ hệ điều hành (PWA đã cài trên PC: "Mở bằng Lịch DC")
  if ('launchQueue' in window) {
    window.launchQueue.setConsumer(async (params) => {
      const h = params.files?.[0]; if (!h) return;
      state.fileHandle = h; await idbSet('fileHandle', h);
      await importFile(await h.getFile()); setView('sync');
    });
  }

  // Đồng bộ giữa các tab cùng máy
  window.addEventListener('storage', (e) => { if (e.key === 'cdc.data.v1') { data = loadData(); render(); } });
}

function openDrawer() { document.body.classList.add('drawer-open'); $('#drawer').setAttribute('aria-hidden', 'false'); renderSyncBadge(); }
function closeDrawer() { document.body.classList.remove('drawer-open'); $('#drawer').setAttribute('aria-hidden', 'true'); }

async function init() {
  bind();
  const auth = await cloud.handleRedirect();
  try { state.fileHandle = (await idbGet('fileHandle')) || null; } catch { /* */ }
  let v = 'month';
  try { v = sessionStorage.getItem('cdc.view') || 'month'; } catch { /* */ }
  const hashView = location.hash.slice(1);
  if (['month', 'agenda', 'year', 'notes', 'convert', 'sync'].includes(hashView)) v = hashView;
  setView(v);
  renderSyncBadge();
  if (auth && !auth.ok) toast('❌ ' + auth.error, 6000);
  if (auth?.ok) { toast('Đã đăng nhập ' + PROVIDER_NAME[cloud.cloudState().provider]); if (auth.resumeSync) cloudSync(); }
  else if (cloud.cloudState().autoSyncOnOpen && cloud.isConfigured() && cloud.isSignedIn() && navigator.onLine) cloudSync({ quiet: true });
  checkReminders();
  setInterval(checkReminders, 30000);
  // Tự cập nhật ngày khi qua nửa đêm
  let lastDay = todayKey();
  setInterval(() => { if (todayKey() !== lastDay) { lastDay = todayKey(); render(); } }, 60000);
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').then((reg) => {
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        nw?.addEventListener('statechange', () => {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) toast('Đã có phiên bản mới — đóng và mở lại ứng dụng để cập nhật.', 6000);
        });
      });
    }).catch(() => { /* */ });
  }
}

init();
