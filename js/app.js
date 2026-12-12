import { solarToLunar, lunarToSolar, lunarInfo, canChiYear, canChiMonth, lunarMonthLength } from './lunar.js';
import { SOLAR_HOLIDAYS, LUNAR_HOLIDAYS } from './holidays.js';
import * as cloud from './cloud.js';
import * as sec from './security.js';
import {
  loadData, loadDataAsync, saveData, loadSettings, saveSettings, buildExport, parseImport, mergeData, dedupeData, newestStamp,
  uid, idbGet, idbSet, ensureCategories, SCHEMA_VERSION, imgPut, imgGet, imgDel, imgKeys,
} from './store.js';
import { compressImage, fmtSize } from './media.js';
import { STATUS, occStatus, findConflicts, summarize, doneRate, toCsv } from './report.js';
import { genPlan, phaseRanges, autoEndDate, validatePlan, slotText, slotKey, PLAN_SHIFTS, PLAN_UNITS, MAX_PLAN_EVENTS } from './autoplan.js';
import {
  pad, keyOf, parseKey, dayNum, fromDayNum, weekday, occursOn, occurrencesBetween, nextOccurrence, timeOrder,
} from './recurrence.js';

// ---------- Trạng thái ----------
let data = loadData();
data.courses = data.courses || [];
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
  editImages: null, searchRows: [],
  stats: { mode: 'month', y: now.getFullYear(), m: now.getMonth() + 1, q: Math.floor(now.getMonth() / 3) + 1 },
};

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const todayKey = () => { const t = new Date(); return keyOf(t.getFullYear(), t.getMonth() + 1, t.getDate()); };
const WD = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const WD_FULL = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
const catById = (id) => (data.categories || []).find((c) => c.id === id) || (data.categories || []).find((c) => c.id === 'other') || { id: 'other', name: 'Việc khác', color: '#78909c' };
const fmtVN = (k) => { const [y, m, d] = parseKey(k); return `${pad(d)}/${pad(m)}/${y}`; };

/** Hộp thông báo nằm trong hộp thoại đang mở (nếu có) để bấm được nút Hoàn tác */
function toastHost() {
  const t = $('#toast'); const host = $$('dialog[open]').filter((d) => d.matches(':modal')).at(-1) || document.body;
  if (t.parentElement !== host) host.append(t);
  return t;
}
document.addEventListener('close', (e) => { if (e.target.matches?.('dialog') && $('#toast')?.parentElement === e.target) toastHost(); }, true);
function toast(msg, ms = 2800) {
  const t = toastHost();
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), ms);
}

function persist({ silent = false } = {}) {
  scheduleReminderCache();
  data.meta.lastLocalChange = Date.now();
  if (!saveData(data)) toast('Không lưu được vào bộ nhớ trình duyệt!');
  if (settings.autoSave && state.fileHandle && !silent) autoSaveDebounced();
  if (!silent && !settings.readonly) cloudAutoUpload();
  render();
}

// ---------- Ngày lễ ----------
function holidaysOn(y, m, d) {
  if (!settings.holidays || hiddenLayers.has('builtin')) return dayoffsOn(y, m, d);
  const out = SOLAR_HOLIDAYS.filter((h) => h.d === d && h.m === m);
  const l = solarToLunar(d, m, y);
  if (!l.leap) out.push(...LUNAR_HOLIDAYS.filter((h) => h.d === l.day && h.m === l.month).map((h) => ({ ...h, lunar: true })));
  // Giao thừa: ngày cuối tháng Chạp
  if (l.month === 12 && !l.leap) {
    const nx = fromDayNum(dayNum(y, m, d) + 1);
    const ln = solarToLunar(nx[2], nx[1], nx[0]);
    if (ln.month === 1 && ln.day === 1) out.push({ name: 'Giao thừa', lunar: true, off: true });
  }
  return [...dayoffsOn(y, m, d), ...out];
}

const eventsOnAll = (y, m, d) => data.events.filter((ev) => occursOn(ev, y, m, d));
/** Sự kiện hiển thị trên lịch: bỏ các nhóm đang ẩn, việc của tôi/giảng dạy lên trước */
const eventsOn = (y, m, d) =>
  eventsOnAll(y, m, d).filter(layerVisible)
    .sort((a, b) => (LAYER_ORDER[layerOf(a)] ?? 1) - (LAYER_ORDER[layerOf(b)] ?? 1) || timeOrder(a).localeCompare(timeOrder(b)));

// ---------- Render chung ----------
function render() {
  const LABEL = { agenda: 'Công việc', notes: 'Ghi chú', convert: 'Đổi ngày', sync: 'Đồng bộ', stats: 'Thống kê', teach: 'Giảng dạy', about: 'Lịch sử nâng cấp' };
  $('#btnTitle').innerHTML = state.view === 'year' ? `Năm ${state.y}` : state.view === 'month' ? `<span class="hide-sm">Tháng </span>${state.m}/${state.y}` : (calTitle() ?? LABEL[state.view]);
  const nav = ['month', 'year', 'bloc', 'day', 'days3', 'week', 'mlist'].includes(state.view);
  $('#btnPrev').style.visibility = $('#btnNext').style.visibility = nav ? 'visible' : 'hidden';
  $('#btnTitle').disabled = !nav;
  document.body.classList.toggle('readonly', settings.readonly);
  if (state.view === 'month') renderMonth();
  if (state.view === 'agenda') renderAgenda();
  if (state.view === 'year') renderYear();
  if (state.view === 'notes') renderNotes();
  if (state.view === 'sync') renderSync();
  if (state.view === 'stats') renderStats();
  if (state.view === 'teach') renderTeach();
  if (state.view === 'bloc') renderBloc();
  if (['day', 'days3', 'week'].includes(state.view)) renderGrid();
  if (state.view === 'mlist') renderMlist();
  if (state.view === 'list') renderList();
  if (state.view === 'about') renderAbout();
  if (CAL_VIEWS.includes(state.view)) renderLayerBar();
}

function setView(v) {
  state.view = v;
  const isCal = CAL_VIEWS.includes(v);
  $$('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.view === v || (isCal && b.dataset.view === 'month')));
  $('#calModes').hidden = !isCal;
  $('#layerBar').hidden = !isCal;
  if (typeof renderHiddenCatsNote === 'function') renderHiddenCatsNote();
  $$('#calModes [data-mode]').forEach((b) => b.classList.toggle('active', b.dataset.mode === v));
  if (v === 'mlist') state.mlistScroll = true;
  const sec = ['days3', 'week'].includes(v) ? 'day' : v;
  $$('#drawer [data-go]').forEach((b) => b.classList.toggle('active', b.dataset.go === v));
  $$('.view').forEach((s) => s.classList.toggle('active', s.id === 'view-' + sec));
  $('#fab').hidden = !['month', 'agenda', 'notes', 'bloc', 'day', 'days3', 'week', 'mlist', 'list'].includes(v) || settings.readonly;
  try { sessionStorage.setItem('cdc.view', v); } catch { /* */ }
  render();
}

// ---------- Tháng ----------
/** Sắc màu & chủ đề riêng từng tháng: dễ nhớ "tháng này màu gì" */
const MONTH_THEME = [null,
  { c: '#d7262f', c2: '#f0703c', ico: '🧧', t: 'Đón Tết, khởi đầu mới' },
  { c: '#d63d78', c2: '#f28aa6', ico: '🌸', t: 'Mùa hoa đào, hoa mai' },
  { c: '#24945a', c2: '#62c46b', ico: '🌱', t: 'Xuân sang, cây đâm chồi' },
  { c: '#0e8f8c', c2: '#3fbfa6', ico: '🕊️', t: 'Tháng Tư thống nhất' },
  { c: '#d4652a', c2: '#f2a541', ico: '🪷', t: 'Hè về, sen nở' },
  { c: '#c9531a', c2: '#f29d38', ico: '☀️', t: 'Nắng hạ rực rỡ' },
  { c: '#1f74c9', c2: '#4fb0e8', ico: '🌧️', t: 'Mùa mưa Cao nguyên' },
  { c: '#4b5cc4', c2: '#8a7be0', ico: '🌾', t: 'Mùa Vu Lan báo hiếu' },
  { c: '#d9730d', c2: '#f5b335', ico: '🏮', t: 'Khai giảng, Trung thu' },
  { c: '#7a3fc8', c2: '#b07cf0', ico: '🍂', t: 'Thu vàng, gió heo may' },
  { c: '#b8235a', c2: '#e8638a', ico: '💐', t: 'Tri ân thầy cô 20/11' },
  { c: '#16774b', c2: '#3fae6e', ico: '☕', t: 'Cà phê chín đỏ, đón Giáng sinh' },
];
const STRONG = new Set(['teach', 'mine']);
/** 07:00 → 7h, 13:30 → 13h30 (gọn cho ô lịch) */
const shortT = (t) => { const [h, mi] = String(t || '').split(':'); return h ? `${+h}h${mi && mi !== '00' ? mi : ''}` : ''; };
/** Nhãn âm lịch: mùng 1 = trăng non, rằm = trăng tròn */
const lunarLbl = (l) => l.day === 1 ? `<i class="mo">🌑</i>${l.day}/${l.month}${l.leap ? 'N' : ''}` : l.day === 15 ? `<i class="mo">🌕</i>15` : `${l.day}`;
/** Độ bận trong ngày (0–1): tổng thời lượng việc của tôi/giảng dạy so với 8 giờ */
function dayLoad(evs) {
  let min = 0;
  for (const ev of evs) {
    if (!STRONG.has(layerOf(ev))) continue;
    if (ev.allDay || !ev.start) { min += 60; continue; }
    const s = toMin(ev.start), e = ev.end && toMin(ev.end) > s ? toMin(ev.end) : s + 60; min += e - s;
  }
  return Math.min(1, min / 480);
}
function renderMonthHead(y, m) {
  const th = MONTH_THEME[m]; const len = new Date(y, m, 0).getDate();
  const l1 = solarToLunar(1, m, y), l2 = solarToLunar(len, m, y);
  let teach = 0, mine = 0, offs = 0, busy = null; const tk = todayKey(); let left = 0;
  for (let d = 1; d <= len; d++) {
    const evs = eventsOn(y, m, d); let n = 0;
    for (const ev of evs) { const L = layerOf(ev); if (L === 'teach') { teach++; n++; } else if (L === 'mine') { mine++; n++; } }
    if (holidaysOn(y, m, d).some((h) => h.off)) offs++;
    if (n && (!busy || n > busy.n)) busy = { d, n };
    if (keyOf(y, m, d) >= tk) left += evs.filter((ev) => STRONG.has(layerOf(ev)) && !ev.done?.[keyOf(y, m, d)]).length;
  }
  const nw = new Date(), isCur = y === nw.getFullYear() && m === nw.getMonth() + 1;
  $('#view-month').style.cssText = `--mc:${th.c};--mc2:${th.c2}`;
  $('#monthHead').innerHTML = `
    <div class="mh-num" aria-hidden="true">${m}</div>
    <div class="mh-main">
      <div class="mh-kick">${th.ico} ${esc(th.t)}</div>
      <h2 class="mh-title">Tháng ${m} <span>${y}</span></h2>
      <div class="mh-sub">Âm lịch ${l1.day}/${l1.month}${l1.leap ? 'N' : ''} – ${l2.day}/${l2.month}${l2.leap ? 'N' : ''} · năm ${esc(canChiYear(l2.year || y))}</div>
    </div>
    <div class="mh-stats">
      ${teach ? `<span><b>${teach}</b>buổi dạy</span>` : ''}
      ${mine ? `<span><b>${mine}</b>việc riêng</span>` : ''}
      ${offs ? `<span><b>${offs}</b>ngày nghỉ lễ</span>` : ''}
      ${busy ? `<span class="mh-busy" role="button" tabindex="0" data-k="${keyOf(y, m, busy.d)}" title="Ngày nhiều việc nhất"><b>${busy.d}/${m}</b>bận nhất · ${busy.n} việc</span>` : ''}
      ${isCur && left ? `<span><b>${left}</b>việc còn lại</span>` : ''}
    </div>`;
}
function renderMonth() {
  const first = settings.mondayFirst ? 1 : 0;
  $('#weekdays').innerHTML = Array.from({ length: 7 }, (_, i) => {
    const w = (i + first) % 7;
    return `<div class="${w === 0 ? 'sun' : w === 6 ? 'sat' : ''}"><span class="wd-s">${WD[w]}</span><span class="wd-l">${WD_FULL[w]}</span></div>`;
  }).join('');

  const { y, m } = state;
  renderMonthHead(y, m);
  const startW = (weekday(y, m, 1) - first + 7) % 7;
  const start = dayNum(y, m, 1) - startW;
  const tk = todayKey();
  // Ẩn hàng thứ 6 nếu toàn ngày tháng sau (giữ 42 ô cho tương thích, hàng cuối gắn lớp 'tail')
  let html = '';
  for (let i = 0; i < 42; i++) {
    const [yy, mm, dd] = fromDayNum(start + i);
    const k = keyOf(yy, mm, dd);
    const l = solarToLunar(dd, mm, yy);
    const hol = holidaysOn(yy, mm, dd);
    const evs = eventsOn(yy, mm, dd);
    const w = weekday(yy, mm, dd);
    const off = hol.some((h) => h.off);
    const cls = ['cell',
      mm !== m ? 'other' : '', k === tk ? 'today' : '', k === state.selected ? 'sel' : '', k < tk ? 'past' : '',
      w === 0 ? 'sun' : '', w === 6 ? 'sat' : '', off ? 'off' : '',
      l.day === 1 || l.day === 15 ? 'moon' : ''].filter(Boolean).join(' ');
    const MAX = 3;
    const dots = evs.slice(0, MAX).map((ev) => {
      const done = ev.done?.[k];
      const strong = STRONG.has(layerOf(ev));
      const ico = ev.teach ? '' : catById(ev.category).icon;
      const cc = ev.teach ? courseOf(ev)?.className : '';
      const t = ev.allDay || !ev.start ? '' : shortT(ev.start);
      const tip = `${ev.allDay || !ev.start ? '' : ev.start + (ev.end ? '–' + ev.end : '') + ' · '}${cc ? cc + ' · ' : ''}${ev.title}`;
      return `<span class="chip ${strong ? 'strong' : 'soft'}${done ? ' done' : ''}${ev.skip?.[k] ? ' skipped' : ''}${ev.calType === 'lunar' ? ' lunar' : ''}${ico ? ' has-ico' : ''}" style="--c:${esc(ev.color)}" title="${esc(tip)}">${t ? `<s class="ct">${t}</s>` : ''}${ico && !strong ? `<i class="ci">${esc(ico)}</i>` : ''}${cc ? `<b>${esc(cc)}</b> ` : ''}<span class="cx">${ico && strong ? esc(ico) + ' ' : ''}${esc(ev.title)}</span></span>`;
    }).join('') + (evs.length > MAX ? `<span class="more">+${evs.length - MAX} nữa</span>` : '');
    const load = dayLoad(evs);
    html += `<button class="${cls}" data-k="${k}" title="${esc(hol.map((h) => h.name).join(', '))}" aria-label="${WD_FULL[w]} ${dd}/${mm}/${yy}, âm lịch ${l.day}/${l.month}${evs.length ? ', ' + evs.length + ' sự kiện' : ''}${hol.length ? ', ' + esc(hol.map((h) => h.name).join(', ')) : ''}">
      <span class="c-top"><span class="sd">${dd}</span><span class="ld">${lunarLbl(l)}</span></span>${evs.length > 1 && hasOpenConflict(k, evs) ? '<span class="clash-dot" title="Có việc trùng giờ">⚠</span>' : ''}
      ${hol.length ? `<span class="hol${off ? ' is-off' : ''}">${esc(hol[0].name)}</span>` : ''}
      <span class="chips">${dots}</span>
      ${load ? `<i class="load" style="--l:${load.toFixed(2)}" aria-hidden="true"></i>` : ''}
    </button>`;
  }
  $('#monthGrid').innerHTML = html;
  // Bỏ hàng cuối nếu cả 7 ô đều thuộc tháng sau (lưới gọn, dễ nhìn hơn)
  const cells = $$('#monthGrid .cell');
  $('#monthGrid').classList.toggle('five', cells.slice(35).every((c) => c.classList.contains('other')) && cells[35].dataset.k > keyOf(y, m, 1));
  renderDayPanel();
  renderCountdowns();
}

function renderDayPanel() {
  queueMicrotask(() => hydrateThumbs($('#dayPanel')));
  const [y, m, d] = parseKey(state.selected);
  const li = lunarInfo(d, m, y);
  const hol = holidaysOn(y, m, d);
  const evs = eventsOn(y, m, d);
  const nHidden = eventsOnAll(y, m, d).length - evs.length;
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
    ${(() => { const cf = dayConflicts(state.selected); state.dayCf = cf; return hasOpenConflict(state.selected) ? '<p class="warn small clash-note">⚠ Có việc trùng giờ trong ngày. Bấm <b>✔ Chọn việc này</b> ở việc thầy thực hiện, các việc trùng còn lại được ghi là <b>bị đụng lịch</b> (chỉ cảnh báo, không chặn).</p>' : ''; })()}
    <div class="ev-list">${evs.length ? evs.map((ev) => evItem(ev, state.selected, false, state.dayCf)).join('') : '<p class="muted">Không có sự kiện.</p>'}</div>
    ${nHidden ? `<p class="lb-hidden">+${nHidden} sự kiện thuộc nhóm đang ẩn · <button type="button" class="link-btn" data-layers-all>Hiện tất cả</button></p>` : ''}`;
}

function calBadge(ev) {
  if (ev.calType === 'lunar') return `<span class="cal-badge lunar" title="Sự kiện theo Âm lịch">ÂM ${ev.lunar?.d ?? ''}/${ev.lunar?.m ?? ''}</span>`;
  return '<span class="cal-badge solar" title="Sự kiện theo Dương lịch">DƯƠNG</span>';
}

function evItem(ev, k, showDate = false, cf = null) {
  const done = !!ev.done?.[k];
  const cat = catById(ev.category);
  const time = ev.allDay || !ev.start ? 'Cả ngày' : `${ev.start}${ev.end ? '–' + ev.end : ''}`;
  const rep = ev.repeat?.freq && ev.repeat.freq !== 'none'
    ? ({ daily: 'Hằng ngày', weekly: 'Hằng tuần', monthly: 'Hằng tháng', yearly: 'Hằng năm' }[ev.repeat.freq] + (ev.calType === 'lunar' ? ' (âm)' : ''))
    : '';
  const stc = ev.skip?.[k] ? ' skipped' : '';
  return `<div class="ev ${done ? 'done' : ''}${stc}" style="--c:${esc(ev.color)}">
    <label class="ev-check" title="Đánh dấu đã xong"><input type="checkbox" data-done="${esc(ev.id)}" data-k="${k}" ${done ? 'checked' : ''}></label>
    <div class="ev-body" data-edit="${esc(ev.id)}" data-occ="${k}" role="button" tabindex="0">
      <div class="ev-title">${cat.icon ? `<span class="ev-ico" title="${esc(cat.name)}">${esc(cat.icon)}</span>` : ''}${calBadge(ev)}${esc(ev.title)}</div>
      <div class="ev-meta"><i class="dot" style="background:${esc(cat.color)}"></i>${showDate ? `<b>${WD[weekday(...parseKey(k))]} ${fmtVN(k)}</b> · ` : ''}${time} · ${esc(catLabel(cat))}${rep ? ' · ↻ ' + rep : ''}${ev.location ? ' · 📍 ' + esc(ev.location) : ''}${ev.images?.length ? ' · 📎 ' + ev.images.length + ' ảnh' : ''}</div>
      ${ev.note ? `<div class="ev-note">${esc(ev.note)}</div>` : ''}
      ${thumbsHtml(ev)}
    </div>
    ${occBadges(ev, k, cf)}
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
  queueMicrotask(() => hydrateThumbs($('#agendaList')));
  const sel = $('#agendaCat');
  { const v = sel.value; sel.innerHTML = catOptions(v, 'Tất cả nhóm'); }
  renderAgendaChips();
  const cat = sel.value, hideDone = $('#agendaHideDone').checked;
  const tk = todayKey(), t = dayNum(...parseKey(tk));
  let from = tk, to = tk;
  if (state.agendaRange === 'week') to = keyOf(...fromDayNum(t + 6));
  if (state.agendaRange === 'month') to = keyOf(...fromDayNum(t + 29));
  if (state.agendaRange === 'overdue') { from = keyOf(...fromDayNum(t - 60)); to = keyOf(...fromDayNum(t - 1)); }
  const ct = $('#agendaCal').value;
  const evs = data.events.filter((e) => (!cat || e.category === cat) && (!ct || e.calType === ct));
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
function openEvent(id, dateKey, preset = null) {
  if (settings.readonly && !id) return;
  const f = $('#evForm');
  const ev = id ? data.events.find((e) => e.id === id) : null;
  state.editingId = ev ? ev.id : null;
  $('#evTitleH').textContent = ev ? (settings.readonly ? 'Chi tiết sự kiện' : 'Sửa sự kiện') : 'Thêm sự kiện';
  f.category.innerHTML = catOptions();
  const e = ev || {
    title: '', date: dateKey || state.selected, endDate: '', calType: 'solar', allDay: false, start: '08:00', end: '09:00',
    repeat: { freq: 'none', interval: 1, weekdays: [], until: '' }, category: 'work', color: catById('work').color,
    remind: null, location: '', note: '', countdown: false, ...(preset || {}),
  };
  f.title.value = e.title; f.date.value = e.date; f.endDate.value = e.endDate || ''; f.calType.value = e.calType;
  f.allDay.checked = e.allDay; f.start.value = e.start || '08:00'; f.end.value = e.end || '';
  f.freq.value = e.repeat.freq; f.interval.value = e.repeat.interval || 1; f.until.value = e.repeat.until || '';
  f.category.value = e.category; f.color.value = e.color; f.remind.value = e.remind ?? '';
  f.location.value = e.location || ''; f.note.value = e.note || ''; f.countdown.checked = !!e.countdown;
  f.extra.checked = !!e.extra;
  f.planRef.innerHTML = '<option value="">(không thuộc lịch nào)</option>' + (data.plans || []).map((p) => `<option value="${esc(p.id)}">🪄 ${esc(p.title)}</option>`).join('');
  f.planRef.value = e.planRef || '';
  $('#evExtraRow').hidden = !!ev?.plan || !!ev?.teach;
  const [sy, sm, sd] = parseKey(e.date);
  const wds = e.repeat.weekdays?.length ? e.repeat.weekdays : [weekday(sy, sm, sd)];
  $('#evWeekdays').innerHTML = [1, 2, 3, 4, 5, 6, 0].map((w) => `<label><input type="checkbox" value="${w}" ${wds.includes(w) ? 'checked' : ''}><span>${WD[w]}</span></label>`).join('');
  $('#evDelete').hidden = !ev || settings.readonly;
  state.editImages = (ev?.images || []).map((im) => ({ ...im }));
  $('#evImgDate').value = dateKey || e.date;
  renderEvImages();
  $$('.img-actions', f).forEach((el) => { el.hidden = settings.readonly; });
  $$('input,select,textarea', f).forEach((el) => { el.disabled = settings.readonly; });
  $('button[type=submit]', f).hidden = settings.readonly;
  state.evAltSolar = null;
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
  $('#evLunarInputs').hidden = !lunar;
  // Âm lịch: nhập ở ô Ngày/Tháng/Năm âm; ô ngày dương chỉ hiển thị kết quả quy đổi
  f.date.readOnly = lunar; f.date.classList.toggle('derived', lunar);
  $('#evDateLbl').textContent = lunar ? 'Ngày dương (tự tính)' : 'Ngày';
  if (!lunar) state.evAltSolar = null;
  if (f.date.value && document.activeElement?.closest?.('#evLunarInputs') == null) {
    const [yy, mm2, dd2] = parseKey(f.date.value); const ll = solarToLunar(dd2, mm2, yy);
    $('#evLD').value = ll.day; $('#evLM').value = ll.month; $('#evLY').value = ll.year; $('#evLLeap').checked = !!ll.leap;
  }
  const hint = $('#evLunarHint');
  if (f.date.value) {
    const [y, m, d] = parseKey(f.date.value);
    const l = solarToLunar(d, m, y);
    hint.innerHTML = `Ngày âm: <b>${l.day}/${l.month}${l.leap ? ' (nhuận)' : ''} năm ${canChiYear(l.year)}</b>` +
      (lunar ? ` (dương lịch ${d}/${m}/${y}) — sự kiện sẽ lặp theo ngày âm này.` : '') +
      (lunar && state.evAltSolar ? (() => { const [ay, am, ad] = parseKey(state.evAltSolar); const al = solarToLunar(ad, am, ay);
        return `<br><button type="button" class="link-btn" data-lunar-alt>↺ Không phải? Dùng ngày dương ${ad}/${am}/${ay} (= ${al.day}/${al.month} âm)</button>`; })() : '');
  } else hint.textContent = '';
}

function lunarInputToSolar() {
  const r = lunarToSolar(+$('#evLD').value, +$('#evLM').value, +$('#evLY').value, $('#evLLeap').checked ? 1 : 0);
  if (!r) { $('#evLunarHint').innerHTML = '<span class="warn">Năm này không có tháng nhuận đó.</span>'; return; }
  $('#evForm').date.value = keyOf(r[2], r[1], r[0]);
  syncEvForm();
}

// Nạp sự kiện chuyển từ CalendarDC cũ (nhúng sẵn trong bản 1 file, hoặc file lich-dc-tu-CalendarDC.json cạnh app)
async function importLegacy() {
  try {
    let text;
    if (window.__CDC_LEGACY__) text = JSON.stringify(window.__CDC_LEGACY__);
    else { const r = await fetch('lich-dc-tu-CalendarDC.json', { cache: 'no-cache' }); if (!r.ok) throw new Error('Không tìm thấy file lich-dc-tu-CalendarDC.json cạnh app.'); text = await r.text(); }
    const inc = await parseIn(text);
    await snapshot('Trước khi nạp CalendarDC');
    const { data: merged, stats } = mergeData(data, inc);
    data = merged; data.meta.lastImport = Date.now(); data.meta.lastImportFrom = 'CalendarDC';
    persist();
    const nl = inc.events.filter((e) => e.calType === 'lunar').length;
    toast(`✅ Đã nạp từ CalendarDC: +${stats.added} sự kiện (${nl} âm lịch, ${inc.events.length - nl} dương lịch).`, 5000);
  } catch (e) { toast('❌ ' + e.message, 5000); }
}

function saveEventFromForm() {
  const f = $('#evForm');
  const [y, m, d] = parseKey(f.date.value);
  const l = solarToLunar(d, m, y);
  const old = state.editingId ? data.events.find((e) => e.id === state.editingId) : null;
  const ev = {
    id: old?.id || uid(),
    title: f.title.value.normalize('NFC').trim() || '(Không tiêu đề)',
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
      ...(old?.repeat?.nth && f.freq.value === 'yearly' && f.date.value === old.date ? { nth: old.repeat.nth } : {}),
    },
    remind: f.remind.value === '' ? null : +f.remind.value,
    countdown: f.countdown.checked,
    extra: f.extra.checked && !old?.plan && !old?.teach ? true : undefined,
    planRef: f.planRef.value && !old?.plan ? f.planRef.value : undefined,
    ...(old?.source ? { source: old.source } : {}),
    images: (state.editImages || []).map(({ id, date, w, h, size }) => ({ id, date, w, h, size })),
    done: old?.done || {},
    createdAt: old?.createdAt || Date.now(),
    updatedAt: clk(),
  };
  if (old) for (const im of old.images || []) if (!ev.images.some((x) => x.id === im.id)) imgDel(im.id);
  if (old) Object.assign(old, ev); else data.events.push(ev);
  if (old?.plan) old.plan = { ...old.plan, keep: { title: ev.title, note: ev.note, location: ev.location, start: ev.start, end: ev.end, allDay: ev.allDay } };
  if (old?.teach) old.teach = { ...old.teach, keep: { note: ev.note, location: ev.location, start: ev.start, end: ev.end, allDay: ev.allDay } };
  // Nhảy tới lần diễn ra sắp tới (giỗ âm lịch nhập năm cũ vẫn hiện đúng năm nay/năm sau)
  const show = ev.repeat.freq !== 'none' ? nextOccurrence(ev, todayKey()) || ev.date : ev.date;
  state.selected = show;
  [state.y, state.m] = parseKey(show);
  persist();
  const [sy2, sm2, sd2] = parseKey(show); const when = `${sd2}/${sm2}/${sy2}`;
  warnConflicts(old || ev, show);
  if (hiddenCats.has(ev.category)) { setHiddenCats([...hiddenCats].filter((c) => c !== ev.category)); toast(`${old ? 'Đã cập nhật' : 'Đã thêm'} sự kiện, ngày ${when}. Nhóm "${catById(ev.category).name}" đang bị ẩn nên đã bật lại.`, 7000); }
  if (!layerVisible(ev)) {
    const L = LAYERS.find((x) => x.id === layerOf(ev));
    hiddenLayers.delete(layerOf(ev)); setHiddenLayers([...hiddenLayers]);
    toast(`${old ? 'Đã cập nhật' : 'Đã thêm'} sự kiện, ngày ${when}. Nhóm "${L?.name || ''}" đang bị ẩn nên đã bật lại để thầy thấy.`, 7000);
  } else toast(`${old ? 'Đã cập nhật' : 'Đã thêm'} sự kiện · ${ev.calType === 'lunar' && ev.repeat.freq !== 'none' ? `lần tới: ${when}` : when}`, 5000);
}

function deleteEvent(id) {
  for (const im of data.events.find((e) => e.id === id)?.images || []) imgDel(im.id);
  data.events = data.events.filter((e) => e.id !== id);
  data.deleted[id] = clk();
  persist();
  toast('Đã xoá sự kiện');
}

function toggleDone(id, k, checked) {
  const ev = data.events.find((e) => e.id === id);
  if (!ev) return;
  ev.done = ev.done || {};
  if (checked) { ev.done[k] = true; if (ev.skip?.[k]) setSkip(ev, k, null); } else delete ev.done[k];
  ev.updatedAt = clk();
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
    pinned: f.pinned.checked, createdAt: old?.createdAt || Date.now(), updatedAt: clk(),
  };
  if (old) Object.assign(old, n); else data.notes.push(n);
  persist();
}

// ---------- Đồng bộ ----------
const hasFSA = 'showSaveFilePicker' in window;
const FILE_NAME = 'lich-dc.json';

async function exportText() {
  const out = buildExport(data);
  out.events = await Promise.all(out.events.map(async (e) => (e.images?.length
    ? { ...e, images: await Promise.all(e.images.map(async (im) => { const d = await imgGet(im.id); return d ? { ...im, data: d } : im; })) }
    : e)));
  out.appVersion = APP_VERSION;
  const sum = await sha256(JSON.stringify(out));
  if (sum) out.checksum = sum;
  return JSON.stringify(out, null, 1);
}

/** Đọc file JSON, cất ảnh vào kho ảnh riêng, bỏ dữ liệu ảnh khỏi sự kiện */
async function parseIn(text) {
  const inc = parseImport(await openText(text));
  for (const e of inc.events) for (const im of e.images || []) {
    if (im.data) { try { await imgPut(im.id, im.data); } catch { /* */ } delete im.data; }
  }
  return inc;
}
function replaceWith(inc) {
  data = ensureCategories({ ...data, events: inc.events, notes: inc.notes, deleted: inc.deleted, courses: inc.courses || [], plans: inc.plans || [], dayoffs: inc.dayoffs || data.dayoffs, teachInfo: inc.teachInfo || data.teachInfo || null, categories: inc.categories?.length ? inc.categories : data.categories });
}

function markExported(how) {
  data.meta.lastExport = Date.now(); data.meta.lastExportHow = how;
  saveData(data); renderSync();
}

async function downloadJson() {
  let txt; try { txt = await backupText(); } catch (e) { toast(e.message); return; }
  const blob = new Blob([txt], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  const t = new Date();
  a.download = `lich-dc-${t.getFullYear()}${pad(t.getMonth() + 1)}${pad(t.getDate())}-${pad(t.getHours())}${pad(t.getMinutes())}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  markExported('tải xuống');
  toast(settings.encryptBackup ? '🔐 Đã tải file sao lưu ĐÃ MÃ HOÁ. Mở lại cần đúng mật khẩu.' : 'Đã tải file JSON. Hãy chuyển/lưu file vào thư mục OneDrive.');
}

async function shareJson() {
  let txt; try { txt = await backupText(); } catch (e) { toast(e.message); return; }
  const file = new File([txt], FILE_NAME, { type: 'application/json' });
  try {
    await navigator.share({ files: [file], title: 'Calendar_TVT' });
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
  await w.write(await exportText());
  await w.close();
}

async function saveAs() {
  try {
    const h = await window.showSaveFilePicker({
      suggestedName: FILE_NAME,
      types: [{ description: 'Calendar_TVT JSON', accept: { 'application/json': ['.json'] } }],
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

async function applyImport(text, source) {
  return previewRestore({ label: 'file ' + source, text, defaultMode: state.importMode });
}
async function applyImportDirect(text, source) {
  let inc;
  try { inc = await parseIn(text); } catch (e) { toast('❌ ' + e.message, 5000); return; }
  if (state.importMode === 'replace') {
    if (!confirm(`Thay thế toàn bộ dữ liệu trên máy này bằng ${inc.events.length} sự kiện và ${inc.notes.length} ghi chú từ file?`)) return;
    replaceWith(inc);
    data.meta.lastImport = Date.now(); data.meta.lastImportFrom = source; data.meta.lastImportFileDate = inc.exportedAt;
    saveData(data); render();
    toast(`✅ Đã nạp ${inc.events.length} sự kiện, ${inc.notes.length} ghi chú.`, 4000);
  } else {
    const { data: merged, stats } = mergeData(data, inc);
    data = merged;
    data.meta.lastImport = Date.now(); data.meta.lastImportFrom = source; data.meta.lastImportFileDate = inc.exportedAt;
    saveData(data); render();
    toast(`✅ Đồng bộ xong: +${stats.added} mới, ${stats.updated} cập nhật, ${stats.removed} xoá${stats.dupes?.total ? `, ${stats.dupes.total} mục trùng đã thay thế` : ''}.`, 4500);
  }
}

async function importFile(file) {
  if (!file) return;
  if (file.size > 20 * 1024 * 1024) { toast('File quá lớn (>20MB).'); return; }
  await applyImport(await file.text(), file.name);
}

async function pickImport() {
  // PC Chrome/Edge: dùng showOpenFilePicker để có thể liên kết file
  if ('showOpenFilePicker' in window) {
    try {
      const [h] = await window.showOpenFilePicker({ types: [{ description: 'Calendar_TVT JSON', accept: { 'application/json': ['.json'] } }] });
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
const PROVIDER_NAME = { google: 'Google Drive', onedrive: 'OneDrive', github: 'GitHub' };
let syncing = false;
function setSyncBusy(b) {
  syncing = b;
  $$('.js-sync').forEach((el) => { el.classList.toggle('spin', b); el.disabled = b; });
}

/** Một chạm: tải file mới nhất → gộp → đẩy lên nếu đám mây thiếu thay đổi của máy này */
async function cloudSync({ quiet = false, attempt = 0 } = {}) {
  const cs = cloud.cloudState();
  if (!cloud.isConfigured(cs)) {
    if (!quiet) { closeDrawer(); setView('sync'); toast(cs.provider === 'github' ? 'Hãy nhập tên repo GitHub và token trước.' : 'Hãy chọn Google Drive, OneDrive hoặc GitHub và cấu hình trước.', 4000); }
    return;
  }
  if (syncing) return;
  setSyncBusy(true);
  try {
    const remote = await cloud.download();
    let pushed = false, msg;
    if (remote) {
      const inc = await parseIn(remote.text);
      await snapshot('Trước khi đồng bộ đám mây');
      if (settings.readonly) {
        replaceWith(inc);
        msg = `Đã nạp ${inc.events.length} sự kiện từ ${PROVIDER_NAME[cs.provider]}.`;
      } else {
        // Đám mây có thiếu gì so với máy này không? (tính trước khi gộp)
        const back = mergeData(await parseIn(remote.text), JSON.parse(JSON.stringify(data))).stats;
        const { data: merged, stats } = mergeData(data, inc, data.meta.lastCloudSync || 0);
        data = merged;
        if (stats.conflicts?.length) setTimeout(() => toast(`⚠ ${stats.conflicts.length} việc bị sửa trên cả hai máy (${stats.conflicts.slice(0, 3).map((c) => c.title).join('; ')}). Đã giữ bản sửa sau; bản còn lại nằm trong Sao lưu → "Trước khi đồng bộ đám mây".`, 9000), 3500);
        if (back.added + back.updated + back.removed + (back.catChanged || 0) > 0) { await cloud.upload(await exportText()); pushed = true; }
        msg = `Đồng bộ xong: +${stats.added} mới, ${stats.updated} cập nhật, ${stats.removed} xoá${stats.dupes?.total ? `, ${stats.dupes.total} mục trùng đã thay thế` : ''}${pushed ? ', đã đẩy thay đổi lên' : ''}.`;
      }
      data.meta.lastImportFileDate = remote.modified;
      data.meta.lastImport = Date.now(); data.meta.lastImportFrom = PROVIDER_NAME[cs.provider];
    } else if (!settings.readonly) {
      await cloud.upload(await exportText()); pushed = true;
      msg = `Chưa có file trên ${PROVIDER_NAME[cs.provider]}, đã tạo mới từ dữ liệu máy này.`;
    } else msg = `Chưa có file dữ liệu trên ${PROVIDER_NAME[cs.provider]}.`;
    data.meta.lastCloudSync = Date.now();
    if (pushed) { data.meta.lastExport = Date.now(); data.meta.lastExportHow = PROVIDER_NAME[cs.provider]; }
    saveData(data); render();
    toast('✅ ' + msg, 4000);
  } catch (e) {
    if (e.conflict && attempt < 3) { syncing = false; await cloudSync({ quiet, attempt: attempt + 1 }); return; }
    if (e.needLogin && cs.provider === 'github') {
      if (!quiet) { closeDrawer(); setView('sync'); toast('🔑 ' + (e.message || 'Hãy nhập token GitHub.'), 6000); }
    } else if (e.needLogin) {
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
      // Gộp với bản trên mây trước để không ghi đè thay đổi từ máy khác.
      // GitHub: nếu máy khác ghi xen vào giữa lúc tải và lúc ghi thì tải lại, gộp lại (tối đa 3 lần).
      for (let i = 0; ; i++) {
        const remote = await cloud.download();
        if (remote) data = mergeData(data, await parseIn(remote.text)).data;
        try { await cloud.upload(await exportText()); break; } catch (e) { if (!e.conflict || i >= 2) throw e; }
      }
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
    : 'Chưa kết nối Google Drive / OneDrive / GitHub';
  $$('.js-sync-time').forEach((el) => (el.textContent = txt));
}

function renderCloud() {
  const cs = cloud.cloudState();
  $('#cloudProvider').value = cs.provider;
  $('#cloudGoogleId').value = cs.googleClientId;
  $('#cloudMsId').value = cs.microsoftClientId;
  $('#cloudGoogleWrap').hidden = cs.provider !== 'google';
  $('#cloudMsWrap').hidden = cs.provider !== 'onedrive';
  $('#cloudGhWrap').hidden = cs.provider !== 'github';
  if (document.activeElement !== $('#cloudGhRepo')) $('#cloudGhRepo').value = cs.githubRepo;
  $('#cloudGhPinNote').innerHTML = cloud.ghCanRemember()
    ? '🔒 Token được mã hoá bằng mã PIN của app và lưu trên máy này; mỗi lần mở app nhập PIN là dùng lại được.'
    : '⚠ Chưa đặt mã PIN nên token chỉ giữ tới khi đóng app. Đặt mã PIN (mục Bảo mật bên dưới) để app nhớ token an toàn.';
  $('#cloudActions').hidden = !cs.provider;
  $$('.cloud-redirect').forEach((el) => (el.textContent = cloud.redirectUri()));
  $('#cloudAutoOpen').checked = cs.autoSyncOnOpen;
  $('#cloudAutoUp').checked = cs.autoUpload;
  const signed = cloud.isSignedIn(cs);
  $('#cloudStatus').innerHTML = !cs.provider ? 'Chưa chọn dịch vụ đám mây.'
    : !cloud.isConfigured(cs) ? (cs.provider === 'github' ? '⚠ Nhập tên repo riêng tư (dạng chủ-sở-hữu/tên-repo) và token. Xem HUONG-DAN.md, mục "Đồng bộ nhiều thiết bị qua GitHub".' : '⚠ Chưa có Client ID. Xem HUONG-DAN.md, mục "Đồng bộ đám mây".')
    : cs.provider === 'github' && !signed ? `🔑 Chưa có token cho repo <b>${esc(cs.githubRepo)}</b> trong phiên này. Dán token rồi bấm "Lưu token".`
    : signed ? `✅ Đã đăng nhập ${esc(PROVIDER_NAME[cs.provider])}${cs.account ? ' · <b>' + esc(cs.account) + '</b>' : ''}. File: <b>${esc(cs.fileName)}</b>${cs.provider === 'onedrive' ? ' (OneDrive › Ứng dụng)' : ''}`
    : `Chưa đăng nhập ${esc(PROVIDER_NAME[cs.provider])}${cs.account ? ' (lần trước: ' + esc(cs.account) + ')' : ''}. Bấm "Đồng bộ ngay" để đăng nhập.`;
  $('#cloudSignOut').hidden = !signed && !cs.account;
}

function renderSync() {
  renderSecurity();
  renderCloud();
  renderSnaps();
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
function buildIcs(opts = {}) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Calendar_TVT//VI', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Calendar_TVT',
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
    const rm = ev.remind ?? opts.defRemind ?? null;
    if (rm !== null && rm !== undefined) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEsc(ev.title)}`, `TRIGGER:-PT${rm}M`, 'END:VALARM');
    lines.push('END:VEVENT');
  };
  const tk = todayKey();
  const filt = (e) => !(opts.skipHist && ['holiday', 'history'].includes(e.category)) && !(opts.onlyRemind && (e.remind ?? opts.defRemind ?? null) === null);
  for (const ev of data.events.filter(filt)) {
    const r = ev.repeat || { freq: 'none' };
    if (opts.scope === 'upcoming') { occurrencesBetween([ev], tk, keyOf(...fromDayNum(dayNum(...parseKey(tk)) + 90))).forEach((o) => push(ev, o.key, '-' + o.key)); continue; }
    if (ev.calType === 'lunar' && r.freq !== 'none') {
      // Lịch điện thoại không hiểu âm lịch → trải ra từng lần trong 5 năm tới
      const to = keyOf(...fromDayNum(dayNum(...parseKey(tk)) + 365 * 5));
      const from = ev.date > tk ? ev.date : keyOf(...fromDayNum(dayNum(...parseKey(tk)) - 31));
      occurrencesBetween([ev], from, to).forEach((o) => push(ev, o.key, '-' + o.key));
    } else if (r.freq !== 'none') {
      const map = { daily: 'DAILY', weekly: 'WEEKLY', monthly: 'MONTHLY', yearly: 'YEARLY' };
      let rule = `RRULE:FREQ=${map[r.freq]};INTERVAL=${r.interval || 1}`;
      if (r.nth) rule += `;BYMONTH=${r.nth.month};BYDAY=${r.nth.week}${['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'][r.nth.weekday]}`;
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

// ---------- Nhóm sự kiện (người dùng quản trị) ----------
function getCats() {
  return [...(data.categories || [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}
function catOptions(selected, withAll) {
  return (withAll ? `<option value="">${withAll}</option>` : '') +
    getCats().map((c) => `<option value="${esc(c.id)}"${c.id === selected ? ' selected' : ''}>${esc(catLabel(c))}</option>`).join('');
}
function openCats() {
  $('#catNewIcon').innerHTML = iconOptions('📌');
  renderCats();
  $('#catDialog').showModal();
}
function renderCats() {
  const counts = {};
  for (const e of data.events) counts[e.category] = (counts[e.category] || 0) + 1;
  const cats = getCats();
  $('#catList').innerHTML = cats.map((c, i) => `
    <div class="cat-row" data-cat="${esc(c.id)}">
      <select data-cat-icon class="ico-sel" aria-label="Biểu tượng nhóm" ${settings.readonly ? 'disabled' : ''}>${iconOptions(c.icon || '')}</select>
      <input type="color" value="${esc(c.color)}" data-cat-color aria-label="Màu nhóm" ${settings.readonly ? 'disabled' : ''}>
      <input type="text" value="${esc(c.name)}" maxlength="60" data-cat-name aria-label="Tên nhóm" ${settings.readonly ? 'disabled' : ''}>
      <span class="cat-count" title="Số sự kiện">${counts[c.id] || 0}</span>
      <button type="button" class="icon-btn small${hiddenCats.has(c.id) ? ' off' : ''}" data-cat-eye aria-pressed="${!hiddenCats.has(c.id)}" title="${hiddenCats.has(c.id) ? 'Đang ẩn trên lịch — bấm để hiện' : 'Đang hiện trên lịch — bấm để ẩn'}">${hiddenCats.has(c.id) ? '🙈' : '👁'}</button>
      <button type="button" class="icon-btn small" data-cat-move ${!counts[c.id] || settings.readonly ? 'disabled' : ''} title="Chuyển / gộp sự kiện sang nhóm khác" aria-label="Chuyển sự kiện sang nhóm khác">⇄</button>
      <button type="button" class="icon-btn small" data-cat-up ${i === 0 || settings.readonly ? 'disabled' : ''} aria-label="Lên">↑</button>
      <button type="button" class="icon-btn small danger" data-cat-del ${c.id === 'other' || settings.readonly ? 'disabled' : ''} aria-label="Xoá nhóm">✕</button>
    </div>${state.catMove === c.id ? `
    <div class="cat-move" data-move-from="${esc(c.id)}">Chuyển ${counts[c.id] || 0} sự kiện của <b>${esc(c.name)}</b> sang
      <select data-move-to>${getCats().filter((x) => x.id !== c.id).map((x) => `<option value="${esc(x.id)}">${esc(catLabel(x))}</option>`).join('')}</select>
      <label class="chk"><input type="checkbox" data-move-del> rồi xoá nhóm này (gộp nhóm)</label>
      <button type="button" class="btn small primary" data-move-go>Chuyển</button><button type="button" class="btn small" data-move-cancel>Huỷ</button>
      ${data.events.some((e) => e.category === c.id && (e.plan || e.teach)) ? '<small class="muted">Buổi thuộc lịch tự sinh sẽ được đổi nhóm luôn trong ràng buộc của lịch đó.</small>' : ''}
    </div>` : ''}`).join('');
  $('#catAddRow').hidden = settings.readonly;
}
function catChanged() {
  persist({ silent: false });
  if ($('#catDialog').open) renderCats();
  // làm mới các ô chọn nhóm đang mở
  const f = $('#evForm'); if ($('#evDialog').open) { const v = f.category.value; f.category.innerHTML = catOptions(v); }
}
function bindCats() {
  $('#catList').addEventListener('change', (e) => {
    const row = e.target.closest('[data-cat]'); if (!row) return;
    const c = data.categories.find((x) => x.id === row.dataset.cat); if (!c) return;
    if (e.target.matches('[data-cat-name]')) { const n = e.target.value.trim(); if (!n) { e.target.value = c.name; return; } c.name = n; }
    if (e.target.matches('[data-cat-color]')) c.color = e.target.value;
    if (e.target.matches('[data-cat-icon]')) c.icon = e.target.value;
    c.updatedAt = clk(); catChanged();
  });
  $('#catList').addEventListener('click', (e) => {
    const row = e.target.closest('[data-cat]'); if (!row) return;
    const id = row.dataset.cat;
    if (e.target.closest('[data-cat-eye]')) {
      const s = new Set(hiddenCats); s.has(id) ? s.delete(id) : s.add(id); setHiddenCats([...s]); renderCats(); return;
    }
    if (e.target.closest('[data-cat-move]')) { state.catMove = state.catMove === id ? null : id; renderCats(); return; }
    if (e.target.closest('[data-cat-up]')) {
      const cats = getCats(); const i = cats.findIndex((c) => c.id === id); if (i < 1) return;
      cats.forEach((c, j) => { c.order = j; });
      [cats[i - 1].order, cats[i].order] = [cats[i].order, cats[i - 1].order];
      cats[i - 1].updatedAt = cats[i].updatedAt = clk(); catChanged();
    }
    if (e.target.closest('[data-cat-del]')) {
      const c = data.categories.find((x) => x.id === id); if (!c || id === 'other') return;
      const n = data.events.filter((ev) => ev.category === id).length;
      if (!confirm(`Xoá nhóm "${c.name}"?${n ? ` ${n} sự kiện trong nhóm sẽ chuyển sang "Việc khác".` : ''}`)) return;
      moveCategory(id, 'other', { del: true });
      if (data.categories.some((x) => x.id === id)) { data.categories = data.categories.filter((x) => x.id !== id); data.deleted[id] = clk(); }
      catChanged();
    }
  });
  $('#catList').addEventListener('click', (e) => {
    const box = e.target.closest('[data-move-from]'); if (!box) return;
    if (e.target.closest('[data-move-cancel]')) { state.catMove = null; renderCats(); return; }
    if (!e.target.closest('[data-move-go]')) return;
    const from = box.dataset.moveFrom, to = $('[data-move-to]', box).value, del = $('[data-move-del]', box).checked;
    const n = moveCategory(from, to, { del });
    state.catMove = null; catChanged(); toast(`Đã chuyển ${n} sự kiện sang "${catById(to).name}"${del ? ' và xoá nhóm cũ' : ''}.`);
  });
  $('#catAddForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#catNewName').value.trim(); if (!name) return;
    if (data.categories.some((c) => c.name.toLowerCase() === name.toLowerCase())) { toast('Nhóm này đã có.'); return; }
    const order = Math.max(0, ...data.categories.map((c) => c.order ?? 0)) + 1;
    data.categories.push({ id: 'cat-' + uid().slice(0, 8), name, icon: $('#catNewIcon').value, color: $('#catNewColor').value, order, updatedAt: clk() });
    $('#catNewName').value = ''; catChanged(); toast('Đã thêm nhóm ' + name);
  });
}

/** Chuyển mọi sự kiện (và ràng buộc của lịch tự sinh) từ nhóm `from` sang `to`; del = xoá luôn nhóm cũ */
function moveCategory(from, to, { del = false, ids = null } = {}) {
  if (!to || from === to) return 0;
  const t = clk(); const color = catById(to).color; let n = 0;
  for (const ev of data.events) {
    if (ids ? !ids.has(ev.id) : ev.category !== from) continue;
    if (ev.category === to) continue;
    const sameColor = ev.color === catById(ev.category).color || !!ev.plan;
    ev.category = to; if (sameColor) ev.color = color; ev.updatedAt = t; n++;
  }
  if (!ids) for (const p of data.plans || []) {
    let ch = false;
    for (const ph of p.phases || []) if (ph.category === from) { ph.category = to; ph.color = ''; ch = true; }
    if (p.category === from) { p.category = to; ch = true; }
    if (ch) p.updatedAt = t;
  }
  if (del && from !== 'other') {
    data.categories = data.categories.filter((x) => x.id !== from); data.deleted[from] = t;
    if (hiddenCats.has(from)) setHiddenCats([...hiddenCats].filter((c) => c !== from));
  }
  return n;
}

// ---------- Ảnh đính kèm ----------
async function hydrateThumbs(root = document) {
  for (const img of $$('img[data-img]:not([src])', root)) {
    const d = await imgGet(img.dataset.img);
    if (d) img.src = d; else img.replaceWith(Object.assign(document.createElement('span'), { className: 'img-missing', textContent: 'Ảnh chưa đồng bộ', title: 'Ảnh có trên máy khác, hãy bấm Đồng bộ' }));
  }
}
const thumbsHtml = (ev, max = 4) => (ev.images?.length
  ? `<div class="ev-thumbs">${ev.images.slice(0, max).map((im) => `<img data-img="${esc(im.id)}" data-view-img="${esc(im.id)}" data-ev="${esc(ev.id)}" alt="Ảnh ${esc(fmtVN(im.date || ev.date))}" loading="lazy">`).join('')}${ev.images.length > max ? `<span class="more">+${ev.images.length - max}</span>` : ''}</div>`
  : '');

function renderEvImages() {
  const list = state.editImages || [];
  const total = list.reduce((s, im) => s + (im.size || 0), 0);
  $('#evImages').innerHTML = list.map((im) => `
    <figure class="img-item">
      <img data-img="${esc(im.id)}" data-view-img="${esc(im.id)}" alt="">
      <figcaption>${im.date ? fmtVN(im.date) : ''} · ${fmtSize(im.size || 0)}</figcaption>
      ${settings.readonly ? '' : `<button type="button" class="img-del" data-img-del="${esc(im.id)}" aria-label="Xoá ảnh">✕</button>`}
    </figure>`).join('');
  $('#evImgInfo').textContent = list.length ? `${list.length} ảnh · tổng ${fmtSize(total)} (đã nén)` : 'Chưa có ảnh. Ảnh được tự thu nhỏ và nén (~50–120 KB/ảnh) và đóng nhãn ngày.';
  hydrateThumbs($('#evImages'));
}

async function addImages(files) {
  const f = $('#evForm');
  const date = $('#evImgDate').value || f.date.value || todayKey();
  const list = state.editImages || (state.editImages = []);
  const room = 12 - list.length;
  if (room <= 0) { toast('Tối đa 12 ảnh cho một sự kiện.'); return; }
  const arr = [...files].filter((x) => x.type.startsWith('image/')).slice(0, room);
  if (!arr.length) return;
  $('#evImgInfo').textContent = `Đang nén ${arr.length} ảnh…`;
  let saved = 0;
  for (const file of arr) {
    try {
      const r = await compressImage(file, fmtVN(date));
      const id = 'img-' + uid();
      await imgPut(id, r.data);
      list.push({ id, date, w: r.w, h: r.h, size: r.size });
      saved += Math.max(0, r.origSize - r.size);
    } catch (e) { toast('Không đọc được ảnh ' + file.name + ': ' + e.message, 4000); }
  }
  renderEvImages();
  if (saved > 0) toast(`Đã nén ảnh, tiết kiệm ${fmtSize(saved)}.`);
}

async function viewImage(id, evId) {
  const d = await imgGet(id); if (!d) return;
  const ev = data.events.find((e) => e.id === evId);
  const im = (ev?.images || state.editImages || []).find((x) => x.id === id);
  $('#imgFull').src = d;
  $('#imgCap').textContent = `${ev ? ev.title + ' · ' : ''}${im?.date ? fmtVN(im.date) : ''}${im?.size ? ' · ' + fmtSize(im.size) : ''}`;
  const a = $('#imgDownload'); a.href = d; a.download = `anh-${(im?.date || 'su-kien')}.${d.startsWith('data:image/webp') ? 'webp' : 'jpg'}`;
  $('#imgDialog').showModal();
}

async function gcImages() {
  const used = new Set(data.events.flatMap((e) => (e.images || []).map((im) => im.id)));
  for (const s of await snapList()) for (const id of s.imgIds || []) used.add(id);
  const keys = await imgKeys();
  for (const k of keys) if (!used.has(k)) await imgDel(k);
}

// ---------- Tìm kiếm: lọc, in, xuất PDF / ảnh ----------
/** So khớp tìm kiếm không phân biệt dấu, hoa thường và kiểu gõ Unicode (dựng sẵn / tổ hợp) */
const foldVN = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/\s+/g, ' ');
const textHas = (text, q) => !q || foldVN(text).includes(foldVN(q).trim());
function searchResults() {
  const q = $('#searchInput').value.trim().toLowerCase();
  const cat = $('#searchCat').value, ct = $('#searchCal').value, when = $('#searchWhen').value;
  if (!q && !cat && !ct && !when) return null;
  const tk = todayKey(), t = dayNum(...parseKey(tk));
  let list = data.events.filter((e) => textHas(`${e.title} ${e.note || ''} ${e.location || ''}`, q) &&
    (!cat || e.category === cat) && (!ct || e.calType === ct));
  let rows;
  if (when) {
    const span = { month: [0, 30], quarter: [0, 91], year: [0, 365], past: [-90, -1] }[when];
    const occ = occurrencesBetween(list, keyOf(...fromDayNum(t + span[0])), keyOf(...fromDayNum(t + span[1])));
    rows = occ.map((o) => ({ ev: o.ev, key: o.key }));
    if (when === 'past') rows.reverse();
  } else rows = list.map((ev) => ({ ev, key: nextOccurrence(ev, tk) || ev.date })).sort((a, b) => a.key.localeCompare(b.key));
  return rows.slice(0, 500);
}

function runSearch() {
  const out = $('#searchResults');
  const rows = searchResults();
  state.searchRows = rows || [];
  const q = $('#searchInput').value.trim().toLowerCase();
  const notes = q ? data.notes.filter((n) => textHas(`${n.title || ''} ${n.content || ''}`, q)).slice(0, 20) : [];
  $('#searchCount').textContent = rows ? `${rows.length} sự kiện${notes.length ? ', ' + notes.length + ' ghi chú' : ''}` : '';
  $('#searchExport').hidden = !rows?.length;
  $('#searchMove').hidden = !rows?.length || settings.readonly;
  if (rows?.length) { const v = $('#searchMoveCat').value; $('#searchMoveCat').innerHTML = catOptions(v); }
  if (!rows) { out.innerHTML = '<p class="muted">Gõ từ khoá hoặc chọn nhóm / loại lịch / khoảng thời gian.</p>'; return; }
  out.innerHTML = (rows.map((r) => evItem(r.ev, r.key, true)).join('') +
    notes.map((n) => `<div class="note ${esc(n.color)} small" data-note="${esc(n.id)}"><h4>📝 ${esc(n.title || 'Ghi chú')}</h4><p>${esc(n.content).slice(0, 160)}</p></div>`).join(''))
    || '<p class="muted">Không tìm thấy.</p>';
  hydrateThumbs(out);
}

function searchTitle() {
  const parts = [];
  const q = $('#searchInput').value.trim(); if (q) parts.push(`"${q}"`);
  if ($('#searchCat').value) parts.push('Nhóm: ' + catLabel(catById($('#searchCat').value)));
  if ($('#searchCal').value) parts.push($('#searchCal').value === 'lunar' ? 'Âm lịch' : 'Dương lịch');
  if ($('#searchWhen').value) parts.push($('#searchWhen').selectedOptions[0].textContent);
  return 'Danh sách sự kiện' + (parts.length ? ' · ' + parts.join(' · ') : '');
}

const repText = (ev) => (ev.repeat?.freq && ev.repeat.freq !== 'none'
  ? { daily: 'Hằng ngày', weekly: 'Hằng tuần', monthly: 'Hằng tháng', yearly: 'Hằng năm' }[ev.repeat.freq] : 'Một lần');

async function printSearch() {
  const rows = state.searchRows || []; if (!rows.length) return;
  const imgs = {};
  for (const r of rows) for (const im of (r.ev.images || []).slice(0, 4)) imgs[im.id] = await imgGet(im.id);
  $('#printArea').innerHTML = `
    <h1>${esc(searchTitle())}</h1>
    <p class="p-sub">Calendar_TVT · in lúc ${new Date().toLocaleString('vi-VN')} · ${rows.length} sự kiện</p>
    <table><thead><tr><th>Ngày</th><th>Âm/Dương</th><th>Sự kiện</th><th>Nhóm</th><th>Giờ</th></tr></thead><tbody>
    ${rows.map(({ ev, key }) => {
      const [y, m, d] = parseKey(key); const l = solarToLunar(d, m, y);
      return `<tr><td><b>${WD[weekday(y, m, d)]} ${fmtVN(key)}</b><br><small>Âm ${l.day}/${l.month}${l.leap ? 'N' : ''}</small></td>
      <td>${ev.calType === 'lunar' ? `ÂM ${ev.lunar?.d}/${ev.lunar?.m}` : 'DƯƠNG'}<br><small>${repText(ev)}</small></td>
      <td><b>${esc(ev.title)}</b>${ev.done?.[key] ? ' ✔' : ''}${ev.location ? `<br><small>📍 ${esc(ev.location)}</small>` : ''}${ev.note ? `<div class="p-note">${esc(ev.note)}</div>` : ''}
      ${(ev.images || []).slice(0, 4).map((im) => imgs[im.id] ? `<img src="${imgs[im.id]}" alt="">` : '').join('')}</td>
      <td><span class="p-dot" style="background:${esc(catById(ev.category).color)}"></span>${esc(catLabel(catById(ev.category)))}</td>
      <td>${ev.allDay || !ev.start ? 'Cả ngày' : esc(ev.start + (ev.end ? '–' + ev.end : ''))}</td></tr>`;
    }).join('')}</tbody></table>`;
  document.body.classList.add('printing');
  const done = () => { document.body.classList.remove('printing'); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  await new Promise((r) => setTimeout(r, 150));
  window.print();
  setTimeout(done, 1500);
}

function wrapText(ctx, text, maxW) {
  const out = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const word of para.split(' ')) {
      const test = line ? line + ' ' + word : word;
      if (ctx.measureText(test).width > maxW && line) { out.push(line); line = word; } else line = test;
    }
    out.push(line);
  }
  return out;
}
const loadImg = (src) => new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });

async function exportSearchImage() {
  const rows = state.searchRows || []; if (!rows.length) return;
  const W = 1080, P = 40, scale = 2;
  const font = (w, s) => `${w} ${s}px system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif`;
  const meas = document.createElement('canvas').getContext('2d');
  // Đo trước để biết chiều cao
  const blocks = [];
  for (const { ev, key } of rows) {
    meas.font = font(700, 26); const tl = wrapText(meas, ev.title, W - P * 2 - 150);
    meas.font = font(400, 21); const nl = ev.note ? wrapText(meas, ev.note, W - P * 2 - 150).slice(0, 6) : [];
    const thumbs = [];
    for (const im of (ev.images || []).slice(0, 4)) { const d = await imgGet(im.id); if (d) { const i = await loadImg(d); if (i) thumbs.push(i); } }
    const h = 24 + tl.length * 34 + 30 + nl.length * 28 + (thumbs.length ? 150 : 0) + 24;
    blocks.push({ ev, key, tl, nl, thumbs, h });
  }
  const H = 150 + blocks.reduce((s, b) => s + b.h + 12, 0) + 40;
  if (H > 30000) { toast('Danh sách quá dài để xuất ảnh, hãy lọc bớt hoặc dùng In / PDF.', 5000); return; }
  const c = document.createElement('canvas'); c.width = W * scale; c.height = H * scale;
  const ctx = c.getContext('2d'); ctx.scale(scale, scale);
  ctx.fillStyle = '#f6f4f1'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#c62828'; ctx.fillRect(0, 0, W, 110);
  ctx.fillStyle = '#fff'; ctx.font = font(800, 32); ctx.textBaseline = 'top';
  ctx.fillText(wrapText(ctx, searchTitle(), W - P * 2)[0], P, 26);
  ctx.font = font(400, 20); ctx.fillText(`Calendar_TVT · ${rows.length} sự kiện · xuất lúc ${new Date().toLocaleString('vi-VN')}`, P, 72);
  let y = 140;
  for (const b of blocks) {
    const cat = catById(b.ev.category);
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.roundRect ? ctx.roundRect(P, y, W - P * 2, b.h, 14) : ctx.rect(P, y, W - P * 2, b.h); ctx.fill();
    ctx.fillStyle = cat.color; ctx.fillRect(P, y, 6, b.h);
    const [yy, mm, dd] = parseKey(b.key); const l = solarToLunar(dd, mm, yy);
    ctx.fillStyle = '#1d1b19'; ctx.font = font(800, 24); ctx.fillText(`${WD[weekday(yy, mm, dd)]} ${pad(dd)}/${pad(mm)}`, P + 22, y + 24);
    ctx.fillStyle = '#6d6862'; ctx.font = font(400, 18); ctx.fillText(`${yy} · Âm ${l.day}/${l.month}`, P + 22, y + 56);
    const lunar = b.ev.calType === 'lunar';
    ctx.font = font(800, 15); const badge = lunar ? `ÂM ${b.ev.lunar?.d}/${b.ev.lunar?.m}` : 'DƯƠNG';
    const bw = ctx.measureText(badge).width + 16;
    ctx.fillStyle = lunar ? '#ede7f6' : '#fff3e0'; ctx.fillRect(P + 22, y + 86, bw, 24);
    ctx.fillStyle = lunar ? '#5e35b1' : '#e65100'; ctx.fillText(badge, P + 30, y + 90);
    let ty = y + 24; const tx = P + 170;
    ctx.fillStyle = '#1d1b19'; ctx.font = font(700, 26);
    for (const line of b.tl) { ctx.fillText(line, tx, ty); ty += 34; }
    ctx.fillStyle = '#6d6862'; ctx.font = font(400, 19);
    const time = b.ev.allDay || !b.ev.start ? 'Cả ngày' : b.ev.start + (b.ev.end ? '–' + b.ev.end : '');
    ctx.fillText(`${time} · ${catLabel(cat)} · ${repText(b.ev)}${b.ev.location ? ' · ' + b.ev.location : ''}${b.ev.done?.[b.key] ? ' · ✔ Đã xong' : ''}`, tx, ty + 2); ty += 30;
    ctx.fillStyle = '#3d3a36'; ctx.font = font(400, 21);
    for (const line of b.nl) { ctx.fillText(line, tx, ty); ty += 28; }
    let ix = tx;
    for (const im of b.thumbs) {
      const s = 140 / im.height; const w = Math.min(220, im.width * s);
      ctx.drawImage(im, ix, ty + 6, w, 140); ix += w + 10;
    }
    y += b.h + 12;
  }
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  const name = `lich-dc-danh-sach-${todayKey()}.png`;
  const file = new File([blob], name, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] }) && matchMedia('(max-width: 767px)').matches) {
    try { await navigator.share({ files: [file], title: searchTitle() }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('Đã xuất ảnh ' + name);
}

// ---------- Thống kê ----------
function statsRange() {
  const s = state.stats;
  if (s.mode === 'month') {
    const days = new Date(s.y, s.m, 0).getDate();
    return { from: keyOf(s.y, s.m, 1), to: keyOf(s.y, s.m, days), label: `Tháng ${s.m}/${s.y}`,
      buckets: Array.from({ length: days }, (_, i) => ({ label: 'Ngày ' + (i + 1), short: i === 0 || (i + 1) % 5 === 0 ? String(i + 1) : '', test: (y, m, d) => d === i + 1 })), unit: 'ngày' };
  }
  if (s.mode === 'quarter') {
    const m0 = (s.q - 1) * 3 + 1;
    return { from: keyOf(s.y, m0, 1), to: keyOf(s.y, m0 + 2, new Date(s.y, m0 + 2, 0).getDate()), label: `Quý ${s.q}/${s.y}`,
      buckets: [0, 1, 2].map((i) => ({ label: 'Tháng ' + (m0 + i), test: (y, m) => m === m0 + i })), unit: 'tháng' };
  }
  return { from: keyOf(s.y, 1, 1), to: keyOf(s.y, 12, 31), label: `Năm ${s.y}`,
    buckets: Array.from({ length: 12 }, (_, i) => ({ label: 'T' + (i + 1), test: (y, m) => m === i + 1 })), unit: 'tháng' };
}
function shiftStats(delta) {
  const s = state.stats;
  if (s.mode === 'month') { s.m += delta; if (s.m < 1) { s.m = 12; s.y--; } if (s.m > 12) { s.m = 1; s.y++; } }
  else if (s.mode === 'quarter') { s.q += delta; if (s.q < 1) { s.q = 4; s.y--; } if (s.q > 4) { s.q = 1; s.y++; } }
  else s.y += delta;
  renderStats();
}
function statsCount(range) {
  const incl = $('#statsInclAll').checked, onlyDone = $('#statsDone').checked;
  const evs = data.events.filter((e) => incl || !['holiday', 'history'].includes(e.category));
  const occ = occurrencesBetween(evs, range.from, range.to).filter((o) => !onlyDone || o.ev.done?.[o.key]);
  return occ;
}
function renderStats() {
  const s = state.stats;
  $$('#statsMode button').forEach((b) => b.classList.toggle('active', b.dataset.m === s.mode));
  const range = statsRange();
  $('#statsLabel').textContent = range.label;
  const occ = statsCount(range);
  // kỳ trước để so sánh
  const saved = { ...s }; shiftStatsSilently(-1); const prevOcc = statsCount(statsRange()); Object.assign(s, saved);
  const cats = getCats();
  const by = new Map(cats.map((c) => [c.id, { cat: c, n: 0, done: 0 }]));
  for (const o of occ) {
    const g = by.get(o.ev.category) || by.get('other');
    g.n++; if (o.ev.done?.[o.key]) g.done++;
  }
  const groups = [...by.values()].filter((g) => g.n > 0).sort((a, b) => b.n - a.n);
  const total = occ.length, doneN = occ.filter((o) => o.ev.done?.[o.key]).length;
  const diff = total - prevOcc.length;
  const top = groups[0];
  $('#statsKpi').innerHTML = `
    <div class="kpi"><span>Tổng số việc</span><b>${total}</b><small>${prevOcc.length ? (diff >= 0 ? '▲ ' : '▼ ') + Math.abs(diff) + ' so với kỳ trước' : 'kỳ trước: 0'}</small></div>
    <div class="kpi"><span>Đã hoàn thành</span><b>${total ? Math.round(doneN / total * 100) : 0}%</b><small>${doneN}/${total} việc</small></div>
    <div class="kpi wide"><span>Làm nhiều nhất</span><b>${top ? `<i class="dot" style="background:${esc(top.cat.color)}"></i>${esc(catLabel(top.cat))}` : '—'}</b><small>${top ? `${top.n} lần · ${Math.round(top.n / total * 100)}% tổng số` : 'Chưa có dữ liệu'}</small></div>`;
  const max = Math.max(1, ...groups.map((g) => g.n));
  $('#statsBars').innerHTML = groups.length ? groups.map((g) => `
    <div class="sbar" title="${esc(g.cat.name)}: ${g.n} lần, ${g.done} đã xong">
      <span class="sbar-name"><i class="dot" style="background:${esc(g.cat.color)}"></i>${esc(catLabel(g.cat))}</span>
      <span class="sbar-track"><span class="sbar-fill" style="width:${(g.n / max * 100).toFixed(1)}%;background:${esc(g.cat.color)}"><span class="sbar-done" style="width:${g.n ? (g.done / g.n * 100).toFixed(1) : 0}%"></span></span></span>
      <span class="sbar-val">${g.n}</span>
    </div>`).join('') : '<p class="muted">Không có việc nào trong kỳ này.</p>';
  // Biểu đồ cột chồng theo thời gian
  const buckets = range.buckets.map((b) => ({ ...b, by: {}, total: 0 }));
  for (const o of occ) {
    const [y, m, d] = parseKey(o.key);
    const b = buckets.find((x) => x.test(y, m, d)); if (!b) continue;
    const id = by.has(o.ev.category) ? o.ev.category : 'other';
    b.by[id] = (b.by[id] || 0) + 1; b.total++;
  }
  const bmax = Math.max(1, ...buckets.map((b) => b.total));
  const order = groups.map((g) => g.cat);
  $('#statsLegend').innerHTML = order.map((c) => `<span><i class="dot" style="background:${esc(c.color)}"></i>${esc(catLabel(c))}</span>`).join('');
  $('#statsCols').style.setProperty('--n', buckets.length);
  $('#statsCols').innerHTML = buckets.map((b) => `
    <div class="scol" tabindex="0" data-tip="${esc(b.label)}: ${b.total} việc${order.filter((c) => b.by[c.id]).map((c) => `\n• ${catLabel(c)}: ${b.by[c.id]}`).join('')}">
      <div class="scol-stack" style="height:${(b.total / bmax * 100).toFixed(1)}%">${order.filter((c) => b.by[c.id]).map((c) => `<span style="flex:${b.by[c.id]};background:${esc(c.color)}"></span>`).join('')}</div>
      <span class="scol-lbl">${esc(b.short ?? b.label)}</span>
    </div>`).join('');
  $('#statsAxis').textContent = `Cao nhất: ${bmax} việc / ${range.unit}`;
  $('#statsTable').innerHTML = groups.length ? `<thead><tr><th>Nhóm</th><th>Số lần</th><th>Đã xong</th><th>Tỉ lệ</th></tr></thead><tbody>${groups.map((g) =>
    `<tr><td><i class="dot" style="background:${esc(g.cat.color)}"></i>${esc(catLabel(g.cat))}</td><td>${g.n}</td><td>${g.done}</td><td>${Math.round(g.n / total * 100)}%</td></tr>`).join('')}</tbody>` : '';
}
function shiftStatsSilently(delta) {
  const s = state.stats;
  if (s.mode === 'month') { s.m += delta; if (s.m < 1) { s.m = 12; s.y--; } if (s.m > 12) { s.m = 1; s.y++; } }
  else if (s.mode === 'quarter') { s.q += delta; if (s.q < 1) { s.q = 4; s.y--; } if (s.q > 4) { s.q = 1; s.y++; } }
  else s.y += delta;
}
function bindStats() {
  $('#statsMode').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; state.stats.mode = b.dataset.m; renderStats(); };
  $('#statsPrev').onclick = () => shiftStats(-1);
  $('#statsNext').onclick = () => shiftStats(1);
  $('#statsInclAll').onchange = renderStats;
  $('#statsDone').onchange = renderStats;
  $('#btnStatsCats').onclick = openCats;
  const tip = $('#statsTip');
  const show = (el) => { const r = el.getBoundingClientRect(); tip.textContent = el.dataset.tip; tip.hidden = false;
    const w = tip.offsetWidth; tip.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px'; tip.style.top = (r.top + scrollY - tip.offsetHeight - 6) + 'px'; };
  $('#statsCols').addEventListener('pointerover', (e) => { const c = e.target.closest('.scol'); if (c) show(c); });
  $('#statsCols').addEventListener('pointerleave', () => { tip.hidden = true; });
  $('#statsCols').addEventListener('focusin', (e) => { const c = e.target.closest('.scol'); if (c) show(c); });
  $('#statsCols').addEventListener('focusout', () => { tip.hidden = true; });
}

// ---------- Công việc giảng dạy (thời khóa biểu) ----------
const SHIFTS = { 'Sáng': ['07:00', '11:00'], 'Chiều': ['13:00', '17:00'], 'Tối': ['18:00', '21:00'] };
const THU = (w) => (w === 0 ? 'CN' : String(w + 1)); // Thứ 2..7, CN

function isOffDay(y, m, d) {
  if (SOLAR_HOLIDAYS.some((h) => h.off && h.d === d && h.m === m)) return true;
  const l = solarToLunar(d, m, y);
  if (!l.leap && LUNAR_HOLIDAYS.some((h) => h.off && h.d === l.day && h.m === l.month)) return true;
  if (l.month === 12 && !l.leap) { const nx = fromDayNum(dayNum(y, m, d) + 1); const ln = solarToLunar(nx[2], nx[1], nx[0]); if (ln.month === 1 && ln.day === 1) return true; }
  return dayoffsOn(y, m, d).some((h) => h.off);
}

/** Sinh các buổi học: tiết tự tịnh tiến cho đến khi đủ tổng số tiết */
function genSessions(c) {
  const out = [];
  const days = c.weekdays?.length ? c.weekdays : [weekday(...parseKey(c.startDate))];
  const skip = new Set(c.skipDates || []);
  let cur = c.startPeriod || 1, n = dayNum(...parseKey(c.startDate)), guard = 0;
  while (cur <= c.total && guard++ < 3000 && out.length < 400) {
    const [y, m, d] = fromDayNum(n);
    const k = keyOf(y, m, d);
    if (days.includes(weekday(y, m, d)) && !skip.has(k) && !(c.skipHolidays && isOffDay(y, m, d))) {
      const size = out.length === 0 && c.firstPps ? c.firstPps : c.pps;
      const to = Math.min(c.total, cur + size - 1);
      out.push({ date: k, from: cur, to, n: out.length + 1, last: to >= c.total });
      cur = to + 1;
    }
    n++;
  }
  return out;
}

const overlap = (a1, a2, b1, b2) => a1 < b2 && b1 < a2;
/** Tìm đụng lịch cho các buổi (so với sự kiện có giờ và buổi dạy của học phần khác) */
function findClashes(c, sessions) {
  const others = data.events.filter((e) => e.teach?.courseId !== c.id && !e.allDay && e.start);
  const res = new Map();
  for (const s of sessions) {
    const [y, m, d] = parseKey(s.date);
    const hits = [];
    for (const e of others) {
      if (!occursOn(e, y, m, d)) continue;
      const eEnd = e.end && e.end > e.start ? e.end : e.start.replace(/^(\d\d)/, (h) => pad(Math.min(23, +h + 1)));
      if (overlap(c.start, c.end, e.start, eEnd)) hits.push(e.teach ? `${e.title} – lớp ${courseOf(e)?.className || '?'}` : `${e.title} (${e.start}${e.end ? '–' + e.end : ''})`);
    }
    if (hits.length) res.set(s.date, hits);
  }
  return res;
}
const courseOf = (ev) => (data.courses || []).find((c) => c.id === ev.teach?.courseId);
const sessionTitle = (c, s) => `${c.subject}(${s.from}-${s.to})`;

function applyCourse(c, { keepPast = true } = {}) {
  const sessions = planSessions(c, keepPast);
  c.removedSessions = [];
  const t = clk();
  const old = data.events.filter((e) => e.teach?.courseId === c.id);
  const keep = new Set();
  for (const s of sessions) {
    if (s.past) { keep.add(s.id); continue; }
    const id = `${c.id}-s${s.n}`; keep.add(id);
    const prev = old.find((e) => e.id === id);
    const [y, m, d] = parseKey(s.date); const l = solarToLunar(d, m, y);
    const ev = {
      id, title: sessionTitle(c, s), date: s.date, endDate: '', calType: 'solar', lunar: { d: l.day, m: l.month, y: l.year, leap: l.leap },
      allDay: false, start: c.start, end: c.end, location: [c.room, c.place].filter(Boolean).join(' · '),
      note: [`Lớp ${c.className}${c.place ? ' tại ' + c.place : ''}`, c.teacher ? 'GV: ' + c.teacher : '', s.last ? 'Kết thúc học phần' : ''].filter(Boolean).join('\n'),
      color: c.color, category: 'teach', repeat: { freq: 'none', interval: 1, weekdays: [], until: '' }, remind: prev?.remind ?? null,
      countdown: false, done: prev?.date === s.date ? (prev.done || {}) : {}, images: prev?.images || [],
      teach: { courseId: c.id, from: s.from, to: s.to, n: s.n, last: s.last }, createdAt: prev?.createdAt || t, updatedAt: t,
    };
    const keepEd = prev?.teach?.keep && prev.date === s.date ? prev.teach.keep : null;
    if (keepEd) { Object.assign(ev, { note: keepEd.note, location: keepEd.location, start: keepEd.start, end: keepEd.end, allDay: !!keepEd.allDay }); ev.teach.keep = keepEd; }
    else if (prev?.teach) delete prev.teach.keep;
    delete data.deleted[id];
    if (prev) Object.assign(prev, ev); else data.events.push(ev);
  }
  for (const e of old) if (!keep.has(e.id)) { for (const im of e.images || []) imgDel(im.id); data.deleted[e.id] = t; }
  data.events = data.events.filter((e) => e.teach?.courseId !== c.id || keep.has(e.id));
  return sessions;
}

// ----- Hộp thoại học phần -----
function openCourse(id) {
  const f = $('#courseForm');
  const c = (data.courses || []).find((x) => x.id === id) || {
    id: '', subject: '', creditsLabel: '', total: 45, startPeriod: 1, pps: 4, firstPps: 0, className: '', place: '', homeroom: '', size: 0,
    teacher: data.courses?.at(-1)?.teacher || '', room: '', semester: '', schoolYear: '', startDate: state.selected, weekdays: [weekday(...parseKey(state.selected))],
    shift: 'Sáng', start: '07:00', end: '11:00', skipDates: [], skipHolidays: true, color: '#3949ab', note: '',
  };
  state.editingCourse = c.id || null;
  for (const k of ['subject', 'creditsLabel', 'total', 'startPeriod', 'pps', 'firstPps', 'className', 'place', 'homeroom', 'size', 'teacher', 'room', 'semester', 'schoolYear', 'startDate', 'shift', 'start', 'end', 'color', 'note']) f[k].value = c[k] ?? '';
  f.firstPps.value = c.firstPps || '';
  f.skipHolidays.checked = c.skipHolidays !== false;
  f.keepPast.checked = true;
  f.skipDates.value = (c.skipDates || []).map(fmtVN).join(', ');
  $('#courseWd').innerHTML = [1, 2, 3, 4, 5, 6, 0].map((w) => `<label><input type="checkbox" value="${w}" ${c.weekdays.includes(w) ? 'checked' : ''}><span>${w === 0 ? 'CN' : 'Thứ ' + (w + 1)}</span></label>`).join('');
  $('#courseTitleH').textContent = c.id ? 'Sửa học phần' : 'Thêm học phần giảng dạy';
  $('#courseDelete').hidden = !c.id;
  $('#coursePreview').innerHTML = '';
  $('#courseDialog').showModal();
  previewCourse();
}
function parseVNDates(txt) {
  return String(txt || '').split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean).map((x) => {
    const m = x.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/); if (!m) return null;
    const y = +(m[3] || new Date().getFullYear()); return keyOf(y, +m[2], +m[1]);
  }).filter(Boolean);
}
function courseFromForm() {
  const f = $('#courseForm');
  const old = (data.courses || []).find((x) => x.id === state.editingCourse);
  return {
    id: old?.id || 'course-' + uid().slice(0, 8),
    subject: f.subject.value.trim() || '(Môn học)', creditsLabel: f.creditsLabel.value.trim(),
    total: Math.max(1, +f.total.value || 1), startPeriod: Math.max(1, +f.startPeriod.value || 1),
    pps: Math.max(1, +f.pps.value || 4), firstPps: Math.max(0, +f.firstPps.value || 0),
    className: f.className.value.trim(), place: f.place.value.trim(), homeroom: f.homeroom.value.trim(), size: Math.max(0, +f.size.value || 0),
    teacher: f.teacher.value.trim(), room: f.room.value.trim(), semester: f.semester.value.trim(), schoolYear: f.schoolYear.value.trim(),
    startDate: f.startDate.value || todayKey(), weekdays: $$('#courseWd input:checked').map((i) => +i.value),
    shift: f.shift.value, start: f.start.value || SHIFTS[f.shift.value][0], end: f.end.value || SHIFTS[f.shift.value][1],
    skipDates: parseVNDates(f.skipDates.value), skipHolidays: f.skipHolidays.checked, color: f.color.value, note: f.note.value.trim(),
    ...(old?.fixed ? { fixed: true } : {}), removedSessions: old?.removedSessions || [],
    updatedAt: clk(),
  };
}
function previewCourse() {
  const c = courseFromForm();
  if (!c.weekdays.length) { $('#coursePreview').innerHTML = '<p class="warn">Chọn ít nhất một thứ trong tuần.</p>'; return; }
  const ss = planSessions(c, $('#courseForm').keepPast.checked);
  const clash = findClashes(c, ss);
  const last = ss.at(-1);
  const periods = c.total - c.startPeriod + 1;
  $('#coursePreview').innerHTML = `
    <p class="cp-sum"><b>${ss.length} buổi</b> · tiết ${c.startPeriod}→${c.total} (${periods} tiết) · ${last ? 'kết thúc ' + WD_FULL[weekday(...parseKey(last.date))] + ' ' + fmtVN(last.date) : ''}
    ${clash.size ? `<br><span class="warn">⚠ ${clash.size} buổi bị đụng lịch (tô đỏ bên dưới).</span>` : '<br><span class="ok">✔ Không đụng lịch.</span>'}</p>
    <div class="scroll cp-list"><table class="lm-table"><thead><tr><th>#</th><th>Ngày</th><th>Thứ</th><th>Tiết</th><th></th></tr></thead><tbody>
    ${ss.map((s) => `<tr class="${clash.has(s.date) ? 'clash' : ''}"><td>${s.n}</td><td>${fmtVN(s.date)}</td><td>${THU(weekday(...parseKey(s.date)))}</td><td>${s.from}-${s.to}</td>
      <td>${s.last ? '<b>Kết thúc</b>' : ''}${clash.has(s.date) ? `<small class="warn">⚠ ${esc(clash.get(s.date).join('; '))}</small>` : ''}</td></tr>`).join('')}
    </tbody></table></div>`;
}
function saveCourse() {
  const c = courseFromForm();
  if (!c.weekdays.length) { toast('Chọn ít nhất một thứ trong tuần.'); return false; }
  data.courses = data.courses || [];
  const i = data.courses.findIndex((x) => x.id === c.id);
  if (i >= 0) data.courses[i] = c; else data.courses.push(c);
  const ss = applyCourse(c, { keepPast: $('#courseForm').keepPast.checked });
  const clash = findClashes(c, ss);
  persist();
  toast(`✅ Đã sinh ${ss.length} buổi cho ${c.subject}${clash.size ? ` · ⚠ ${clash.size} buổi đụng lịch` : ''}.`, 5000);
  return true;
}
function deleteCourse(id) {
  const c = data.courses.find((x) => x.id === id); if (!c) return;
  if (!confirm(`Xoá học phần "${c.subject}" lớp ${c.className} và toàn bộ buổi học đã sinh?`)) return false;
  snapshot('Trước khi xoá học phần');
  const t = clk();
  for (const e of data.events) if (e.teach?.courseId === id) { data.deleted[e.id] = t; for (const im of e.images || []) imgDel(im.id); }
  data.events = data.events.filter((e) => e.teach?.courseId !== id);
  data.courses = data.courses.filter((x) => x.id !== id); data.deleted[id] = t;
  persist(); toast('Đã xoá học phần.');
  return true;
}
/** Nghỉ / dời một buổi: thêm vào danh sách nghỉ rồi sinh lại, các tiết sau tự tịnh tiến */
function skipSession(evId) {
  const ev = data.events.find((e) => e.id === evId); const c = ev && courseOf(ev); if (!c) return;
  deleteTeachSession(ev);
}

// ----- Màn hình Giảng dạy -----
function teachRows() {
  const fc = $('#tClass').value, fs = $('#tSubject').value, fr = $('#tRoom').value, fm = $('#tMonth').value, fsem = $('#tSem').value;
  const rows = data.events.filter((e) => e.teach).map((e) => ({ ev: e, c: courseOf(e) })).filter(({ ev, c }) => c &&
    (!fc || c.className === fc) && (!fs || c.subject === fs) && (!fr || c.room === fr) && (!fsem || `${c.semester} · ${c.schoolYear}` === fsem) && (!fm || ev.date.startsWith(fm)));
  rows.sort((a, b) => (a.ev.date + a.ev.start).localeCompare(b.ev.date + b.ev.start));
  return rows;
}
function fillSelect(sel, values, all) {
  const v = sel.value;
  sel.innerHTML = `<option value="">${all}</option>` + [...new Set(values.filter(Boolean))].sort().map((x) => `<option${x === v ? ' selected' : ''}>${esc(x)}</option>`).join('');
}
function teachHeader(rows) {
  const courses = [...new Map(rows.map((r) => [r.c.id, r.c])).values()];
  const classes = [...new Set(courses.map((c) => c.className))];
  const info = data.teachInfo || {};
  const fm = $('#tMonth').value;
  const sem = [...new Set(courses.map((c) => [c.semester && 'Học kỳ ' + c.semester, c.schoolYear && 'Năm học: ' + c.schoolYear].filter(Boolean).join(' - ')))].filter(Boolean);
  const c0 = courses[0];
  return {
    org: [info.org1, info.org2, info.org3].filter(Boolean),
    title: 'THỜI KHÓA BIỂU' + (fm ? ` THÁNG ${+fm.slice(5)}/${fm.slice(0, 4)}` : ''),
    sem: sem.join(' · '),
    cls: classes.length === 1 && c0 ? `LỚP ${c0.className.toUpperCase()}${c0.place ? ' TẠI ' + c0.place.toUpperCase() : ''}` : (classes.length ? 'CÁC LỚP: ' + classes.join(', ') : ''),
    gv: classes.length === 1 && c0 && (c0.homeroom || c0.size) ? `GIÁO VIÊN CHỦ NHIỆM: ${c0.homeroom.toUpperCase()}${c0.size ? ' - SĨ SỐ: ' + c0.size : ''}` : '',
    courses: courses.map((c, i) => ({ i: i + 1, subject: c.subject, credits: c.creditsLabel || (c.total + ' tiết'), teacher: c.teacher, room: c.room })),
  };
}
function teachTableRows(rows) {
  // Tuần: đánh số liên tiếp theo tuần (Thứ 2 → CN) có lịch
  let wk = 0, lastW = null;
  return rows.map(({ ev, c }) => {
    const [y, m, d] = parseKey(ev.date); const w = weekday(y, m, d);
    const wkKey = dayNum(y, m, d) - ((w + 6) % 7);
    if (wkKey !== lastW) { wk++; lastW = wkKey; }
    return { wk, ev, c, date: fmtVN(ev.date), thu: THU(w), shift: c.shift, subject: `${c.subject}(${ev.teach.from}-${ev.teach.to})`, teacher: c.teacher, room: c.room, last: ev.teach.last, cls: c.className };
  });
}
function renderTeach() {
  const courses = data.courses || [];
  fillSelect($('#tClass'), courses.map((c) => c.className), 'Mọi lớp');
  fillSelect($('#tSubject'), courses.map((c) => c.subject), 'Mọi môn');
  fillSelect($('#tRoom'), courses.map((c) => c.room), 'Mọi phòng');
  fillSelect($('#tSem'), courses.map((c) => (c.semester || c.schoolYear ? `${c.semester} · ${c.schoolYear}` : '')), 'Mọi học kỳ');
  const info = data.teachInfo || {};
  $('#tOrg1').value = info.org1 || ''; $('#tOrg2').value = info.org2 || ''; $('#tOrg3').value = info.org3 || '';
  $('#teachEmpty').hidden = courses.length > 0;
  const tk = todayKey();
  // Thẻ học phần
  $('#courseCards').innerHTML = courses.map((c) => {
    const evs = data.events.filter((e) => e.teach?.courseId === c.id).sort((a, b) => a.date.localeCompare(b.date));
    const taught = evs.filter((e) => e.date < tk || e.done?.[e.date]).reduce((s, e) => s + e.teach.to - e.teach.from + 1, 0);
    const totalP = c.total - c.startPeriod + 1;
    const next = evs.find((e) => e.date >= tk && !e.done?.[e.date]);
    const clash = findClashes(c, evs.map((e) => ({ date: e.date })));
    const end = evs.at(-1);
    const miss = missingSessions(c);
    return `<div class="course" style="--c:${esc(c.color)}">
      <div class="course-top"><b>${esc(c.subject)}</b><span class="muted small">${esc(c.creditsLabel || c.total + ' tiết')}</span></div>
      <div class="muted small">Lớp <b>${esc(c.className || '?')}</b>${c.place ? ' · ' + esc(c.place) : ''} · ${esc(c.shift)} ${c.weekdays.map((w) => (w === 0 ? 'CN' : 'T' + (w + 1))).join(', ')} · Phòng ${esc(c.room || '?')}</div>
      <div class="progress"><div style="width:${Math.min(100, Math.round(((c.startPeriod - 1 + taught) / c.total) * 100))}%;background:var(--c)"></div></div>
      <div class="small">Đã dạy <b>${c.startPeriod - 1 + taught}/${c.total}</b> tiết${c.startPeriod > 1 ? ` (bắt đầu từ tiết ${c.startPeriod})` : ''} · còn ${Math.max(0, totalP - taught)} tiết</div>
      <div class="small">${next ? `Buổi tới: <b>${WD[weekday(...parseKey(next.date))]} ${fmtVN(next.date)}</b> tiết ${next.teach.from}-${next.teach.to}` : '<b>Đã hoàn thành</b>'}${end ? ` · Kết thúc ${fmtVN(end.date)}` : ''}</div>
      ${c.fixed ? '<div class="muted small">📥 Lịch nhập từ file .ics: giữ đúng ngày, giờ từng buổi (không tự sinh lại).</div>' : ''}
      ${clash.size ? `<div class="warn small">⚠ ${clash.size} buổi đụng lịch</div>` : ''}
      ${miss.length ? `<div class="warn small">⚠ Đã xoá ${miss.length} buổi (tiết ${miss.map((s) => s.from + '-' + s.to).join(', ')}) nên thiếu tiết.</div>` : ''}
      <div class="btn-row no-ro">${miss.length ? `<button class="btn small primary" data-course-reflow="${esc(c.id)}">↻ Cập nhật số tiết</button>` : ''}<button class="btn small" data-course-edit="${esc(c.id)}">Sửa / sinh lại</button><button class="btn small danger" data-course-del="${esc(c.id)}">Xoá</button></div>
    </div>`;
  }).join('');
  // Bảng TKB
  const rows = teachRows();
  state.teachRows = rows;
  const h = teachHeader(rows);
  const trs = teachTableRows(rows);
  const clashMap = new Map();
  for (const c of courses) for (const [d, hits] of findClashes(c, rows.filter((r) => r.c.id === c.id).map((r) => ({ date: r.ev.date })))) clashMap.set(c.id + d, hits);
  const span = {}; trs.forEach((r) => { span[r.wk] = (span[r.wk] || 0) + 1; });
  const seen = new Set();
  $('#teachSheet').innerHTML = rows.length ? `
    <div class="tkb-head">
      ${h.org.map((o, i) => `<div class="${i === h.org.length - 1 ? 'org-main' : 'org'}">${esc(o)}</div>`).join('')}
      <div class="tkb-title">${esc(h.title)}</div>
      ${h.sem ? `<div class="tkb-sub">${esc(h.sem)}</div>` : ''}
      ${h.cls ? `<div class="tkb-sub b">${esc(h.cls)}</div>` : ''}
      ${h.gv ? `<div class="tkb-sub b">${esc(h.gv)}</div>` : ''}
    </div>
    <table class="tkb-courses"><thead><tr><th>Học phần</th><th>Số tiết (Tín chỉ)</th><th>Giáo viên</th><th>Phòng</th></tr></thead><tbody>
      ${h.courses.map((c) => `<tr><td>${c.i}. ${esc(c.subject)}</td><td>${esc(c.credits)}</td><td>${esc(c.teacher)}</td><td>${esc(c.room)}</td></tr>`).join('')}
    </tbody></table>
    <div class="scroll"><table class="tkb">
      <thead><tr><th>Tuần</th><th>Ngày</th><th>Thứ</th><th>Buổi</th><th>Môn học</th>${h.cls.startsWith('CÁC') ? '<th>Lớp</th>' : ''}<th>Giáo viên</th><th>Phòng</th><th class="no-print"></th></tr></thead>
      <tbody>${trs.map((r) => {
        const first = !seen.has(r.wk); seen.add(r.wk);
        const cl = clashMap.get(r.c.id + r.ev.date);
        const done = r.ev.done?.[r.ev.date];
        return `<tr class="${cl ? 'clash' : ''} ${done ? 'done' : ''}">
          ${first ? `<td rowspan="${span[r.wk]}" class="wk">${r.wk}</td>` : ''}
          <td>${r.date}</td><td>${r.thu}</td><td>${esc(r.shift)}</td>
          <td class="subj">${esc(r.subject)}${cl ? `<small class="warn">⚠ Đụng: ${esc(cl.join('; '))}</small>` : ''}</td>
          ${h.cls.startsWith('CÁC') ? `<td>${esc(r.cls)}</td>` : ''}
          <td>${esc(r.teacher)}</td><td>${esc(r.room)}${r.last ? '<b class="end">Kết thúc</b>' : ''}</td>
          <td class="no-print row-act"><label title="Đã dạy"><input type="checkbox" data-done="${esc(r.ev.id)}" data-k="${r.ev.date}" ${done ? 'checked' : ''}></label>
            <button class="icon-btn small no-ro" data-skip="${esc(r.ev.id)}" title="Xoá / nghỉ buổi này (tịnh tiến số tiết)">🗑</button></td>
        </tr>`;
      }).join('')}</tbody></table></div>
    <p class="muted small no-print">${rows.length} buổi · ${rows.reduce((s, r) => s + r.ev.teach.to - r.ev.teach.from + 1, 0)} tiết. Tick ô ✓ khi đã dạy; nút 🗑 để xoá/nghỉ một buổi (các tiết sau tự tịnh tiến).</p>`
    : (courses.length ? '<p class="muted center">Không có buổi nào khớp bộ lọc.</p>' : '');
  $('#teachExport').hidden = !rows.length;
}

async function printTeach() {
  const sheet = $('#teachSheet').cloneNode(true);
  sheet.querySelectorAll('.no-print').forEach((el) => el.remove());
  sheet.removeAttribute('id');
  $('#printArea').innerHTML = '';
  $('#printArea').appendChild(sheet);
  document.body.classList.add('printing');
  const done = () => { document.body.classList.remove('printing'); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  await new Promise((r) => setTimeout(r, 150));
  window.print();
  setTimeout(done, 1500);
}

async function exportTeachImage() {
  const rows = state.teachRows || []; if (!rows.length) return;
  const h = teachHeader(rows), trs = teachTableRows(rows);
  const multi = h.cls.startsWith('CÁC');
  const cols = [['Tuần', 60], ['Ngày', 130], ['Thứ', 60], ['Buổi', 80], ['Môn học', multi ? 330 : 420], ...(multi ? [['Lớp', 90]] : []), ['Giáo viên', 200], ['Phòng', 110]];
  const W = cols.reduce((s, c) => s + c[1], 0) + 80, scale = 2, RH = 40;
  const font = (w, s) => `${w} ${s}px "Times New Roman", Times, serif`;
  const headLines = [...h.org.map((t, i) => [t, i === h.org.length - 1 ? font(700, 22) : font(400, 20)]), [h.title, font(700, 28)], ...(h.sem ? [[h.sem, font(700, 20)]] : []), ...(h.cls ? [[h.cls, font(700, 20)]] : []), ...(h.gv ? [[h.gv, font(700, 20)]] : [])];
  const H = 40 + headLines.length * 34 + 20 + (h.courses.length + 1) * 30 + 20 + (trs.length + 1) * RH + 60;
  const cv = document.createElement('canvas'); cv.width = W * scale; cv.height = H * scale;
  const ctx = cv.getContext('2d'); ctx.scale(scale, scale);
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H); ctx.fillStyle = '#000'; ctx.textBaseline = 'middle';
  let y = 40;
  for (const [t, f] of headLines) { ctx.font = f; ctx.textAlign = 'center'; ctx.fillText(t, W / 2, y); y += 34; }
  y += 10; ctx.textAlign = 'left';
  const cx = [40, 40 + (W - 80) * 0.48, 40 + (W - 80) * 0.7, 40 + (W - 80) * 0.88];
  ctx.font = font(700, 19); ['Học phần', 'Số tiết (Tín chỉ)', 'Giáo viên', 'Phòng'].forEach((t, i) => ctx.fillText(t, cx[i], y)); y += 30;
  ctx.font = font(400, 19);
  for (const c of h.courses) { [`${c.i}. ${c.subject}`, c.credits, c.teacher, c.room].forEach((t, i) => ctx.fillText(String(t || ''), cx[i], y)); y += 30; }
  y += 10;
  const top = y; ctx.lineWidth = 1; ctx.strokeStyle = '#000';
  const xs = [40]; for (const c of cols) xs.push(xs.at(-1) + c[1]);
  ctx.font = font(700, 19); ctx.textAlign = 'center';
  cols.forEach((c, i) => ctx.fillText(c[0], (xs[i] + xs[i + 1]) / 2, y + RH / 2));
  ctx.strokeRect(40, y, xs.at(-1) - 40, RH); y += RH;
  const span = {}; trs.forEach((r) => { span[r.wk] = (span[r.wk] || 0) + 1; }); const seen = new Set();
  for (const r of trs) {
    const vals = [null, r.date, r.thu, r.shift, r.subject, ...(multi ? [r.cls] : []), r.teacher, r.room];
    ctx.font = font(400, 19);
    vals.forEach((v, i) => {
      if (i === 0) return;
      ctx.textAlign = i === 4 ? 'left' : 'center';
      const x = i === 4 ? xs[i] + 8 : (xs[i] + xs[i + 1]) / 2;
      let t = String(v); while (ctx.measureText(t).width > cols[i][1] - 12 && t.length > 3) t = t.slice(0, -2) + '…';
      if (i === vals.length - 1 && r.last) {
        ctx.fillText(t, x, y + RH / 2 - 8);
        ctx.font = font(700, 14); ctx.fillStyle = '#c62828'; ctx.fillText('Kết thúc', x, y + RH / 2 + 11); ctx.fillStyle = '#000'; ctx.font = font(400, 19);
      } else ctx.fillText(t, x, y + RH / 2);
    });
    if (!seen.has(r.wk)) { seen.add(r.wk); ctx.textAlign = 'center'; ctx.font = font(700, 20); ctx.fillText(String(r.wk), (xs[0] + xs[1]) / 2, y + (span[r.wk] * RH) / 2); ctx.beginPath(); ctx.moveTo(40, y); ctx.lineTo(xs.at(-1), y); ctx.stroke(); }
    else { ctx.beginPath(); ctx.moveTo(xs[1], y); ctx.lineTo(xs.at(-1), y); ctx.stroke(); }
    y += RH;
  }
  ctx.beginPath(); ctx.moveTo(40, y); ctx.lineTo(xs.at(-1), y); ctx.stroke();
  for (const x of xs) { ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, y); ctx.stroke(); }
  ctx.textAlign = 'right'; ctx.font = font(400, 16); ctx.fillStyle = '#555';
  ctx.fillText(`Xuất từ Calendar_TVT · ${new Date().toLocaleString('vi-VN')}`, W - 40, y + 30);
  const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
  const name = `thoi-khoa-bieu-${($('#tMonth').value || 'tat-ca')}.png`;
  const file = new File([blob], name, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] }) && matchMedia('(max-width: 767px)').matches) {
    try { await navigator.share({ files: [file], title: h.title }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('Đã xuất ảnh ' + name);
}

// TKB mẫu lớp 04THA4 (theo ảnh thời khóa biểu tháng 11/2026)
function loadSampleTeach() {
  snapshot('Trước khi nạp TKB mẫu');
  const base = { className: '04THA4', place: 'Cư Kuin', homeroom: 'Nguyễn Thị Thanh Loan', size: 33, teacher: 'Ks. Tô Văn Tuấn', room: 'TH01',
    semester: 'III', schoolYear: '2026 - 2027', shift: 'Chiều', start: '13:00', end: '17:00', skipHolidays: true, note: '', updatedAt: clk() };
  const list = [
    { ...base, id: 'course-04tha4-lan', subject: 'Thiết kế và xây dựng mạng LAN', creditsLabel: '90 tiết (4TC)', total: 45, startPeriod: 38, pps: 4, firstPps: 0,
      startDate: '2026-11-02', weekdays: [1, 2], skipDates: [], color: '#1f6fd1', note: 'Trong tháng 11 dạy tiết 38-45, kết thúc học phần ngày 03/11/2026.' },
    { ...base, id: 'course-04tha4-atbm', subject: 'An toàn và bảo mật mạng', creditsLabel: '45 tiết (2TC)', total: 45, startPeriod: 1, pps: 4, firstPps: 5,
      startDate: '2026-11-09', weekdays: [1, 2], skipDates: [], color: '#3949ab' },
  ];
  data.courses = data.courses || [];
  for (const c of list) { const i = data.courses.findIndex((x) => x.id === c.id); if (i >= 0) data.courses[i] = c; else data.courses.push(c); applyCourse(c, { keepPast: false }); }
  if (!data.teachInfo?.org1) data.teachInfo = { org1: 'SỞ GIÁO DỤC VÀ ĐÀO TẠO TỈNH ĐẮK LẮK', org2: 'TRƯỜNG TRUNG CẤP BUÔN MA THUỘT', org3: '', updatedAt: clk() };
  $('#tMonth').value = '2026-11';
  persist();
  toast('✅ Đã nạp TKB lớp 04THA4: 2 học phần, lịch tự sinh đến khi đủ 45 tiết.', 5000);
}

function bindTeach() {
  $('#btnAddCourse').onclick = () => openCourse();
  $('#btnSampleTeach').onclick = loadSampleTeach;
  $('#btnTeachOffs').onclick = openDayoffs;
  $('#courseOffLink').onclick = (e) => { e.preventDefault(); openDayoffs(); };
  ['tClass', 'tSubject', 'tRoom', 'tMonth', 'tSem'].forEach((id) => ($('#' + id).onchange = renderTeach));
  $('#tMonthClear').onclick = () => { $('#tMonth').value = ''; renderTeach(); };
  $('#btnTeachPrint').onclick = printTeach;
  $('#btnTeachImg').onclick = exportTeachImage;
  ['tOrg1', 'tOrg2', 'tOrg3'].forEach((id) => ($('#' + id).onchange = () => {
    data.teachInfo = { org1: $('#tOrg1').value.trim(), org2: $('#tOrg2').value.trim(), org3: $('#tOrg3').value.trim(), updatedAt: clk() };
    persist();
  }));
  $('#courseCards').addEventListener('click', (e) => {
    const ed = e.target.closest('[data-course-edit]'); if (ed) openCourse(ed.dataset.courseEdit);
    const del = e.target.closest('[data-course-del]'); if (del) deleteCourse(del.dataset.courseDel);
    const rf = e.target.closest('[data-course-reflow]'); if (rf) reflowCourse(rf.dataset.courseReflow);
  });
  $('#teachSheet').addEventListener('click', (e) => { const b = e.target.closest('[data-skip]'); if (b) skipSession(b.dataset.skip); });
  const f = $('#courseForm');
  f.addEventListener('input', () => previewCourse());
  f.shift.addEventListener('change', () => { [f.start.value, f.end.value] = SHIFTS[f.shift.value]; previewCourse(); });
  f.addEventListener('submit', (e) => { e.preventDefault(); if (saveCourse()) $('#courseDialog').close(); });
  $('#courseDelete').onclick = () => { if (state.editingCourse && deleteCourse(state.editingCourse)) $('#courseDialog').close(); };
  $('#tMonth').value = todayKey().slice(0, 7);
}

// ---------- Ngày nghỉ (người dùng quản lý) ----------
/** Danh sách ngày nghỉ tự quản lý trùng ngày dương y-m-d */
function dayoffsOn(y, m, d) {
  const list = data.dayoffs || [];
  if (!list.length) return [];
  const n = dayNum(y, m, d);
  let l = null;
  const out = [];
  for (const o of list) {
    const days = o.days || 1;
    const starts = [];
    if (o.calType === 'lunar') {
      l = l || solarToLunar(d, m, y);
      for (const ly of o.yearly ? [l.year, l.year - 1] : [o.y]) {
        if (!ly) continue;
        const s = lunarToSolar(o.d, o.m, ly, 0);
        if (s) starts.push(dayNum(s[2], s[1], s[0]));
      }
    } else {
      for (const yy of o.yearly ? [y, y - 1] : [o.y]) if (yy) starts.push(dayNum(yy, o.m, o.d));
    }
    if (starts.some((s) => n >= s && n < s + days)) out.push({ name: o.name, off: o.off !== false, lunar: o.calType === 'lunar', custom: true });
  }
  return out;
}
function dayoffText(o) {
  const dm = `${pad(o.d)}/${pad(o.m)}${o.yearly ? '' : '/' + o.y}`;
  return `${o.calType === 'lunar' ? '🌙 ' + dm + ' âm lịch' : '☀ ' + dm}${o.days > 1 ? ` · ${o.days} ngày` : ''} · ${o.yearly ? 'hằng năm' : 'một lần'}`;
}
function openDayoffs() {
  resetDayoffForm();
  renderDayoffs();
  $('#offDialog').showModal();
}
function renderDayoffs() {
  const list = [...(data.dayoffs || [])].sort((a, b) => (a.calType + pad(a.m) + pad(a.d)).localeCompare(b.calType + pad(b.m) + pad(b.d)));
  $('#offList').innerHTML = list.length ? list.map((o) => `
    <div class="off-row">
      <div><b>${esc(o.name)}</b> ${o.off ? '<span class="tag off">Nghỉ</span>' : '<span class="tag">Kỷ niệm</span>'}<div class="muted small">${dayoffText(o)}</div></div>
      <span class="spacer"></span>
      <button type="button" class="btn small no-ro" data-off-edit="${esc(o.id)}">Sửa</button>
      <button type="button" class="icon-btn small danger no-ro" data-off-del="${esc(o.id)}" aria-label="Xoá">✕</button>
    </div>`).join('') : '<p class="muted">Chưa có ngày nghỉ nào.</p>';
  $('#offBuiltin').innerHTML = [...SOLAR_HOLIDAYS.filter((h) => h.off).map((h) => `☀ ${pad(h.d)}/${pad(h.m)} ${h.name}`),
    ...LUNAR_HOLIDAYS.filter((h) => h.off).map((h) => `🌙 ${pad(h.d)}/${pad(h.m)} âm ${h.name}`), '🌙 Giao thừa (30 hoặc 29 tháng Chạp)']
    .map((t) => `<span>${esc(t)}</span>`).join('');
}
function resetDayoffForm(o) {
  const f = $('#offForm');
  state.editingOff = o?.id || null;
  f.name.value = o?.name || ''; f.calType.value = o?.calType || 'solar';
  f.d.value = o?.d || ''; f.m.value = o?.m || ''; f.y.value = o?.y || new Date().getFullYear();
  f.days.value = o?.days || 1; f.yearly.checked = o ? o.yearly : true; f.off.checked = o ? o.off : true;
  f.querySelector('[type=submit]').textContent = o ? 'Lưu thay đổi' : '＋ Thêm ngày nghỉ';
  $('#offCancelEdit').hidden = !o;
  syncOffForm();
}
function syncOffForm() { const f = $('#offForm'); f.y.closest('label').hidden = f.yearly.checked; }
function dayoffsChanged(msg) {
  persist(); renderDayoffs(); toast(msg);
  if ((data.courses || []).some((c) => c.skipHolidays) && confirm('Sinh lại lịch giảng dạy theo danh sách ngày nghỉ mới?\nCác buổi trùng ngày nghỉ sẽ được bỏ và số tiết tự tịnh tiến sang buổi sau.')) {
    snapshot('Trước khi sinh lại lịch dạy');
    let n = 0;
    for (const c of data.courses) if (c.skipHolidays) { applyCourse(c); n++; }
    persist(); toast(`Đã sinh lại ${n} học phần theo ngày nghỉ mới.`);
  }
}
function bindDayoffs() {
  const f = $('#offForm');
  f.yearly.addEventListener('change', syncOffForm);
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = f.name.value.trim(); const d = +f.d.value, m = +f.m.value;
    if (!name || !(d >= 1 && d <= 31) || !(m >= 1 && m <= 12)) { toast('Nhập tên, ngày (1-31) và tháng (1-12).'); return; }
    const o = { id: state.editingOff || 'off-' + uid().slice(0, 8), name, calType: f.calType.value, d, m,
      y: f.yearly.checked ? 0 : (+f.y.value || new Date().getFullYear()), days: Math.max(1, Math.min(60, +f.days.value || 1)),
      yearly: f.yearly.checked, off: f.off.checked, updatedAt: clk() };
    data.dayoffs = data.dayoffs || [];
    const i = data.dayoffs.findIndex((x) => x.id === o.id);
    if (i >= 0) data.dayoffs[i] = o; else data.dayoffs.push(o);
    delete data.deleted[o.id];
    resetDayoffForm();
    dayoffsChanged(i >= 0 ? 'Đã sửa ngày nghỉ.' : 'Đã thêm ngày nghỉ ' + name);
  });
  $('#offCancelEdit').onclick = () => resetDayoffForm();
  $('#offList').addEventListener('click', (e) => {
    const ed = e.target.closest('[data-off-edit]');
    if (ed) { resetDayoffForm(data.dayoffs.find((x) => x.id === ed.dataset.offEdit)); f.name.focus(); return; }
    const del = e.target.closest('[data-off-del]');
    if (del) {
      const o = data.dayoffs.find((x) => x.id === del.dataset.offDel); if (!o || !confirm(`Xoá ngày nghỉ "${o.name}"?`)) return;
      data.dayoffs = data.dayoffs.filter((x) => x.id !== o.id); data.deleted[o.id] = clk();
      dayoffsChanged('Đã xoá ngày nghỉ.');
    }
  });
}

// ---------- Tịnh tiến lại số tiết ----------
/** Các buổi đã sinh nhưng bị xoá khỏi lịch */
function missingSessions(c) {
  const have = new Set(data.events.filter((e) => e.teach?.courseId === c.id).map((e) => e.date));
  return (c.removedSessions || []).filter((s) => !have.has(s.date));
}
/** Coi các buổi bị xoá là buổi nghỉ rồi sinh lại: tiết tự tịnh tiến */
function reflowCourse(id) {
  const c = (data.courses || []).find((x) => x.id === id); if (!c) return;
  const miss = missingSessions(c);
  c.skipDates = [...new Set([...(c.skipDates || []), ...miss.map((s) => s.date)])].sort(); c.updatedAt = clk();
  const ss = applyCourse(c, { keepPast: false }); persist();
  toast(`Đã cập nhật số tiết: ${ss.length} buổi, kết thúc ${ss.length ? fmtVN(ss.at(-1).date) : ''}.`, 4500);
}
/** Xoá một buổi dạy: hỏi có tịnh tiến số tiết các buổi sau không */
function deleteTeachSession(ev) {
  const c = courseOf(ev);
  if (!c) { deleteEvent(ev.id); return true; }
  if (confirm(`Xoá buổi ${fmtVN(ev.date)}: ${ev.title}\n\nBấm OK để xoá và TỊNH TIẾN lại số tiết (tiết ${ev.teach.from}-${ev.teach.to} chuyển sang buổi kế tiếp, lịch kéo dài thêm).\nBấm Huỷ để chọn cách khác.`)) {
    c.skipDates = [...new Set([...(c.skipDates || []), ev.date])].sort(); c.updatedAt = clk();
    data.events = data.events.filter((x) => x.id !== ev.id);
    applyCourse(c, { keepPast: false }); persist(); toast('Đã xoá buổi và tịnh tiến lại số tiết.');
    return true;
  }
  if (confirm('Chỉ xoá buổi này, giữ nguyên số tiết các buổi khác?\n(Sau này có thể bấm "Cập nhật số tiết" ở thẻ học phần để tịnh tiến lại.)')) {
    c.removedSessions = [...(c.removedSessions || []), { date: ev.date, from: ev.teach.from, to: ev.teach.to }]; c.updatedAt = clk();
    deleteEvent(ev.id); return true;
  }
  return false;
}

// ---------- Lịch tự sinh theo ràng buộc ----------
const PLAN_COLORS = ['#00897b', '#c62828', '#3949ab', '#ef6c00', '#8e24aa', '#2e7d32', '#1e88e5', '#6d4c41'];
const planById = (id) => (data.plans || []).find((p) => p.id === id);
const planOf = (ev) => (ev?.plan ? planById(ev.plan.id) : null);
const planEvents = (id) => data.events.filter((e) => e.plan?.id === id);
const newSlotId = () => 's' + uid().replace(/-/g, '').slice(0, 6);
const WD_PICK = [1, 2, 3, 4, 5, 6, 0];
const thuLabel = (w) => (w === 0 ? 'CN' : 'Thứ ' + (w + 1));
/** Nhóm của giai đoạn (nếu nhóm đã bị xoá → nhóm mặc định của lịch → Việc khác) */
function phaseCat(plan, i) {
  const ph = plan.phases?.[i] || {};
  const id = [ph.category, plan.category].find((x) => x && x !== '__new' && (data.categories || []).some((c) => c.id === x)) || 'other';
  return catById(id);
}
function phaseColor(plan, i) {
  const ph = plan.phases?.[i] || {};
  if (ph.color) return ph.color;
  if (ph.category === '__new') return PLAN_COLORS[i % PLAN_COLORS.length];
  return phaseCat(plan, i).color;
}
const planEvTitle = (plan, i) => { const n = plan.phases?.[i]?.name?.trim(); return n ? `${plan.title}: ${n}` : plan.title; };

/** Mẫu theo ví dụ: học việc 6 tháng YHCT + 3 tháng Cấp cứu, sáng T3–T6, chiều T4–T5 */
function samplePlan() {
  return {
    id: '', title: 'Học việc BV ĐH Tây Nguyên', location: 'Bệnh viện Đại học Tây Nguyên', note: '',
    startDate: '2026-12-01', endDate: '2027-08-31', autoEnd: true, extendLast: false,
    phases: [
      { name: 'Khoa Y học cổ truyền', amount: 6, unit: 'month', category: '__new', location: '', color: '' },
      { name: 'Khoa Cấp cứu', amount: 3, unit: 'month', category: '__new', location: '', color: '' },
    ],
    slots: [
      { id: newSlotId(), label: 'Sáng', start: '07:00', end: '11:00', weekdays: [2, 3, 4, 5], phase: -1 },
      { id: newSlotId(), label: 'Chiều', start: '13:30', end: '17:00', weekdays: [3, 4], phase: -1 },
    ],
    skipHolidays: true, skipDates: [], removed: [], remind: null, category: '', updatedAt: 0,
  };
}
function blankPlan() {
  const p = samplePlan();
  return { ...p, title: '', location: '', startDate: state.selected || todayKey(), endDate: '',
    phases: [{ name: '', amount: 3, unit: 'month', category: 'work', location: '', color: '' }],
    slots: [{ id: newSlotId(), label: 'Sáng', start: '07:00', end: '11:00', weekdays: [1, 2, 3, 4, 5], phase: -1 }] };
}

// ----- Danh sách lịch tự sinh -----
function openPlans() { renderPlans(); $('#planDialog').showModal(); }
function renderPlans() {
  const list = [...(data.plans || [])].sort((a, b) => a.startDate.localeCompare(b.startDate));
  const tk = todayKey();
  $('#planList').innerHTML = list.length ? list.map((p) => {
    const evs = planEvents(p.id); const up = evs.filter((e) => e.date >= tk).length;
    const ranges = phaseRanges(p).filter((r) => !r.empty);
    return `<div class="plan-card" data-plan="${esc(p.id)}">
      <div class="plan-head"><b>${esc(p.title)}</b><span class="muted small">${fmtVN(p.startDate)} → ${fmtVN(p.endDate || autoEndDate(p))}</span></div>
      ${p.location ? `<div class="small">📍 ${esc(p.location)}</div>` : ''}
      <div class="plan-phases">${ranges.map((r) => { const c = phaseCat(p, r.idx); const n = evs.filter((e) => e.plan.phase === r.idx).length;
        return `<span class="plan-ph" style="--c:${esc(phaseColor(p, r.idx))}">${esc(c.icon || '')} ${esc(p.phases[r.idx]?.name || c.name)} · ${fmtVN(r.from)}–${fmtVN(r.to)} · <b>${n}</b> buổi</span>`; }).join('')}</div>
      <div class="small muted">${(p.slots || []).map((s) => esc(slotText(s))).join(' · ')}</div>
      <div class="small">Tổng <b>${evs.length}</b> buổi, còn <b>${up}</b> buổi từ hôm nay${p.removed?.length ? ` · ${p.removed.length} buổi đã xoá tay` : ''}</div>
      <div class="btn-row no-ro">
        <button type="button" class="btn small" data-plan-edit="${esc(p.id)}">✎ Sửa ràng buộc</button>
        <button type="button" class="btn small" data-plan-regen="${esc(p.id)}">↻ Sinh lại</button>
        <button type="button" class="btn small" data-plan-goto="${esc(p.id)}">📅 Xem trên lịch</button>
        <button type="button" class="btn small" data-plan-extra="${esc(p.id)}">➕ Buổi tăng cường</button>
        <button type="button" class="btn small" data-plan-report="${esc(p.id)}">📈 Báo cáo</button>
        <button type="button" class="btn small danger" data-plan-del="${esc(p.id)}">🗑 Xoá chuỗi</button>
      </div></div>`;
  }).join('') : '<p class="muted">Chưa có lịch tự sinh nào. Bấm <b>＋ Tạo lịch tự sinh</b>, hoặc <b>📋 Tạo từ ví dụ học việc</b> để xem mẫu 6 tháng khoa YHCT + 3 tháng khoa Cấp cứu.</p>';
}

// ----- Hộp thoại sửa ràng buộc -----
function openPlanEdit(id, preset) {
  if (settings.readonly) return;
  const src = id ? planById(id) : preset || blankPlan();
  if (!src) return;
  const p = JSON.parse(JSON.stringify(src));
  state.editingPlan = id || null;
  const f = $('#planForm');
  f.remind.innerHTML = $('#evForm').remind.innerHTML;
  for (const k of ['title', 'location', 'startDate', 'note']) f[k].value = p[k] || '';
  f.endDate.value = p.endDate || autoEndDate(p);
  f.autoEnd.checked = p.autoEnd !== false;
  f.skipHolidays.checked = p.skipHolidays !== false;
  f.keepPast.checked = true;
  f.remind.value = p.remind ?? '';
  f.skipDates.value = (p.skipDates || []).map(fmtVN).join(', ');
  state.planRemoved = p.removed || [];
  renderPlanPhases(p.phases || []); renderPlanSlots(p.slots || []);
  $('#planTitleH').textContent = id ? 'Sửa lịch tự sinh' : 'Tạo lịch tự sinh';
  $('#planDelete').hidden = !id;
  $('#planEditDialog').showModal();
  syncPlanEnd(); previewPlan();
  if (!id && !p.title) f.title.focus();
}
function phaseCatOptions(sel) {
  return `<option value="__new"${sel === '__new' ? ' selected' : ''}>➕ Nhóm mới theo tên giai đoạn</option>` + catOptions(sel);
}
function renderPlanPhases(phases) {
  $('#planPhases').innerHTML = phases.map((ph, i) => `
    <div class="plan-row ph" data-ph="${i}">
      <span class="plan-n">${i + 1}</span>
      <input type="text" data-k="name" value="${esc(ph.name)}" maxlength="100" placeholder="Tên giai đoạn, VD: Khoa YHCT" aria-label="Tên giai đoạn ${i + 1}">
      <span class="plan-dur"><input type="number" data-k="amount" min="1" max="600" value="${esc(ph.amount || '')}" aria-label="Thời lượng">
        <select data-k="unit" aria-label="Đơn vị">${Object.entries(PLAN_UNITS).map(([u, n]) => `<option value="${u}"${ph.unit === u ? ' selected' : ''}>${n}</option>`).join('')}</select></span>
      <select data-k="category" aria-label="Nhóm của giai đoạn">${phaseCatOptions(ph.category || 'work')}</select>
      <input type="text" data-k="location" value="${esc(ph.location || '')}" maxlength="200" placeholder="Địa điểm riêng (nếu khác)" aria-label="Địa điểm riêng">
      <button type="button" class="icon-btn small danger" data-ph-del aria-label="Xoá giai đoạn" ${phases.length < 2 ? 'disabled' : ''}>✕</button>
    </div>`).join('');
}
function renderPlanSlots(slots) {
  const phases = readPlanPhases();
  $('#planSlots').innerHTML = slots.map((s, i) => `
    <div class="plan-row slot" data-slot="${esc(s.id || newSlotId())}">
      <select data-k="label" aria-label="Buổi">${[...Object.keys(PLAN_SHIFTS), ...(PLAN_SHIFTS[s.label] || !s.label ? [] : [s.label])].map((n) => `<option${s.label === n ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>
      <span class="plan-time"><input type="time" data-k="start" value="${esc(s.start)}" aria-label="Từ giờ"> – <input type="time" data-k="end" value="${esc(s.end)}" aria-label="Đến giờ"></span>
      <div class="weekdays-pick">${WD_PICK.map((w) => `<label><input type="checkbox" value="${w}" ${s.weekdays?.includes(w) ? 'checked' : ''}><span>${w === 0 ? 'CN' : 'T' + (w + 1)}</span></label>`).join('')}</div>
      <select data-k="phase" aria-label="Áp dụng cho giai đoạn"><option value="-1">Mọi giai đoạn</option>${phases.map((ph, j) => `<option value="${j}"${s.phase === j ? ' selected' : ''}>Chỉ GĐ ${j + 1}${ph.name ? ': ' + esc(ph.name) : ''}</option>`).join('')}</select>
      <button type="button" class="icon-btn small danger" data-slot-del aria-label="Xoá buổi ${i + 1}" ${slots.length < 2 ? 'disabled' : ''}>✕</button>
    </div>`).join('');
}
function readPlanPhases() {
  return $$('#planPhases [data-ph]').map((r) => ({
    name: $('[data-k=name]', r).value.trim(), amount: Math.max(1, +$('[data-k=amount]', r).value || 1), unit: $('[data-k=unit]', r).value,
    category: $('[data-k=category]', r).value, location: $('[data-k=location]', r).value.trim(), color: '',
  }));
}
function readPlanSlots() {
  return $$('#planSlots [data-slot]').map((r) => ({
    id: r.dataset.slot, label: $('[data-k=label]', r).value, start: $('[data-k=start]', r).value, end: $('[data-k=end]', r).value,
    weekdays: $$('.weekdays-pick input:checked', r).map((i) => +i.value), phase: +$('[data-k=phase]', r).value,
  }));
}
function planFromForm() {
  const f = $('#planForm');
  const old = planById(state.editingPlan);
  const p = {
    id: old?.id || 'plan-' + uid().replace(/-/g, '').slice(0, 8),
    title: f.title.value.normalize('NFC').trim(), location: f.location.value.trim(), note: f.note.value.trim(),
    startDate: f.startDate.value, endDate: f.endDate.value, autoEnd: f.autoEnd.checked, extendLast: false,
    phases: readPlanPhases(), slots: readPlanSlots(), skipHolidays: f.skipHolidays.checked,
    skipDates: parseVNDates(f.skipDates.value), removed: state.planRemoved || [], remind: f.remind.value === '' ? null : +f.remind.value,
    category: old?.category || '', updatedAt: clk(),
  };
  if (p.autoEnd && p.startDate) p.endDate = autoEndDate(p);
  return p;
}
function syncPlanEnd() {
  const f = $('#planForm');
  f.endDate.readOnly = f.autoEnd.checked;
  if (f.autoEnd.checked && f.startDate.value) f.endDate.value = autoEndDate({ startDate: f.startDate.value, phases: readPlanPhases() });
}
const planGenOpts = { isOff: (y, m, d) => isOffDay(y, m, d) };
/** Đụng lịch với sự kiện có giờ khác (buổi dạy, họp…) */
function planClashes(p, items) {
  const others = data.events.filter((e) => e.plan?.id !== p.id && !e.allDay && e.start);
  const res = new Map();
  for (const it of items) {
    const [y, m, d] = parseKey(it.date); const hits = [];
    for (const e of others) {
      if (!occursOn(e, y, m, d)) continue;
      const eEnd = e.end && e.end > e.start ? e.end : e.start.replace(/^(\d\d)/, (h) => pad(Math.min(23, +h + 1)));
      if (overlap(it.start, it.end, e.start, eEnd)) hits.push(`${e.title} (${e.start}${e.end ? '–' + e.end : ''})`);
    }
    if (hits.length) res.set(it.id, hits);
  }
  return res;
}
let planPrevT;
function previewPlanSoon() { clearTimeout(planPrevT); planPrevT = setTimeout(previewPlan, 150); }
function previewPlan() {
  const p = planFromForm();
  const err = validatePlan(p);
  if (err.length) { $('#planPreview').innerHTML = `<p class="warn">⚠ ${err.map(esc).join('<br>⚠ ')}</p>`; return; }
  const g = genPlan(p, planGenOpts);
  const clash = planClashes(p, g.items);
  const slotById = Object.fromEntries(p.slots.map((s) => [s.id, s]));
  const per = g.ranges.filter((r) => !r.empty).map((r) => {
    const n = g.items.filter((it) => it.phase === r.idx).length; const c = phaseCat(p, r.idx);
    return `<li><span class="p-dot" style="background:${esc(phaseColor(p, r.idx))}"></span><b>GĐ ${r.idx + 1}${p.phases[r.idx]?.name ? ': ' + esc(p.phases[r.idx].name) : ''}</b> · ${fmtVN(r.from)} → ${fmtVN(r.to)} · <b>${n}</b> buổi · nhóm ${esc(p.phases[r.idx]?.category === '__new' ? '(mới) ' + (p.phases[r.idx].name || p.title) : catLabel(c))}</li>`;
  }).join('');
  const cut = g.ranges.filter((r) => r.empty).length;
  const holi = g.skipped.filter((s) => s.why === 'Nghỉ lễ');
  const tk = todayKey(); const past = state.editingPlan && $('#planForm').keepPast.checked ? g.items.filter((it) => it.date < tk).length : 0;
  const byMonth = new Map();
  for (const it of g.items) { const mk = it.date.slice(0, 7); byMonth.set(mk, (byMonth.get(mk) || 0) + 1); }
  $('#planPreview').innerHTML = `
    <p class="cp-sum"><b>${g.items.length} buổi</b> từ ${fmtVN(p.startDate)} đến ${fmtVN(p.endDate)}${g.capped ? ` <span class="warn">(đã giới hạn ${MAX_PLAN_EVENTS} buổi)</span>` : ''}
    ${holi.length ? `<br><span class="muted">Bỏ qua ${holi.length} buổi rơi vào ngày nghỉ lễ: ${[...new Set(holi.map((s) => fmtVN(s.date)))].slice(0, 8).join(', ')}${new Set(holi.map((s) => s.date)).size > 8 ? '…' : ''}</span>` : ''}
    ${g.skipped.some((s) => s.why === 'Đã xoá tay') ? `<br><span class="muted">${g.skipped.filter((s) => s.why === 'Đã xoá tay').length} buổi đã xoá tay sẽ không sinh lại. <a href="#" data-plan-restore>Khôi phục</a></span>` : ''}
    ${cut ? `<br><span class="warn">⚠ ${cut} giai đoạn nằm ngoài ngày kết thúc nên không có buổi nào.</span>` : ''}
    ${past ? `<br><span class="muted">${past} buổi đã qua được giữ nguyên.</span>` : ''}
    ${clash.size ? `<br><span class="warn">⚠ ${clash.size} buổi trùng giờ với sự kiện khác (tô đỏ bên dưới).</span>` : '<br><span class="ok">✔ Không trùng giờ với sự kiện khác.</span>'}</p>
    <ul class="plan-sum">${per}</ul>
    <div class="plan-months">${[...byMonth].map(([mk, n]) => `<span>T${+mk.slice(5)}/${mk.slice(0, 4)}: <b>${n}</b></span>`).join('')}</div>
    <div class="scroll cp-list"><table class="lm-table"><thead><tr><th>#</th><th>Ngày</th><th>Thứ</th><th>Buổi</th><th>Giai đoạn</th><th></th></tr></thead><tbody>
    ${g.items.map((it, i) => `<tr class="${clash.has(it.id) ? 'clash' : ''}"><td>${i + 1}</td><td>${fmtVN(it.date)}</td><td>${THU(weekday(...parseKey(it.date)))}</td>
      <td>${esc(slotById[it.slot]?.label || '')} ${it.start}–${it.end}</td><td><span class="p-dot" style="background:${esc(phaseColor(p, it.phase))}"></span>${esc(p.phases[it.phase]?.name || 'GĐ ' + (it.phase + 1))}</td>
      <td>${clash.has(it.id) ? `<small class="warn">⚠ ${esc(clash.get(it.id).join('; '))}</small>` : ''}</td></tr>`).join('')}
    </tbody></table></div>`;
}
/** Tạo các nhóm "➕ mới" theo tên giai đoạn (dùng lại nhóm cùng tên nếu đã có) */
function materializePhaseCats(p) {
  for (const [i, ph] of p.phases.entries()) {
    if (ph.category !== '__new') continue;
    const name = (ph.name || p.title || 'Lịch tự sinh').slice(0, 60);
    let c = data.categories.find((x) => foldVN(x.name) === foldVN(name));
    if (!c) {
      c = { id: 'cat-' + uid().slice(0, 8), name, icon: /cấp cứu/i.test(name) ? '🚑' : /bệnh viện|khoa|y học|yhct/i.test(name) ? '🏥' : '📌',
        color: PLAN_COLORS[i % PLAN_COLORS.length], order: Math.max(0, ...data.categories.map((x) => x.order ?? 0)) + 1, updatedAt: clk() };
      data.categories.push(c);
    }
    ph.category = c.id;
  }
}
/** Ghi các buổi của kế hoạch vào lịch: thêm mới, cập nhật, xoá buổi thừa; giữ ghi chú/ảnh/đã xong và sửa tay */
function applyPlan(p, { keepPast = true } = {}) {
  const g = genPlan(p, planGenOpts);
  const tk = todayKey(); const t = clk();
  const old = planEvents(p.id); const byId = new Map(old.map((e) => [e.id, e]));
  const keep = new Set(); let added = 0, updated = 0;
  if (keepPast) for (const e of old) if (e.date < tk) keep.add(e.id);
  for (const it of g.items) {
    if (keepPast && old.length && it.date < tk && !byId.has(it.id)) continue; // sinh lại: không tự thêm buổi quá khứ
    if (keep.has(it.id)) continue;
    keep.add(it.id);
    const prev = byId.get(it.id);
    const [y, m, d] = parseKey(it.date); const l = solarToLunar(d, m, y);
    const c = phaseCat(p, it.phase); const ph = p.phases[it.phase] || {};
    const ev = {
      id: it.id, title: planEvTitle(p, it.phase), date: it.date, endDate: '', calType: 'solar', lunar: { d: l.day, m: l.month, y: l.year, leap: l.leap },
      allDay: false, start: it.start, end: it.end, location: ph.location || p.location || '', note: p.note || '',
      color: phaseColor(p, it.phase), category: c.id, repeat: { freq: 'none', interval: 1, weekdays: [], until: '' }, remind: p.remind,
      countdown: false, done: prev?.done || {}, images: prev?.images || [],
      plan: { id: p.id, phase: it.phase, slot: it.slot }, createdAt: prev?.createdAt || t, updatedAt: t,
    };
    const k = prev?.plan?.keep;
    if (k) { Object.assign(ev, { title: k.title || ev.title, note: k.note, location: k.location, start: k.start || ev.start, end: k.end || ev.end, allDay: !!k.allDay }); ev.plan.keep = k; }
    delete data.deleted[it.id];
    if (prev) { const same = JSON.stringify({ ...prev, updatedAt: 0 }) === JSON.stringify({ ...ev, updatedAt: 0 }); if (!same) { Object.assign(prev, ev); updated++; } }
    else { data.events.push(ev); added++; }
  }
  let removed = 0;
  for (const e of old) if (!keep.has(e.id)) { for (const im of e.images || []) imgDel(im.id); data.deleted[e.id] = t; removed++; }
  data.events = data.events.filter((e) => e.plan?.id !== p.id || keep.has(e.id));
  return { total: planEvents(p.id).length, added, updated, removed, g };
}
async function savePlan() {
  const p = planFromForm();
  const err = validatePlan(p);
  if (err.length) { toast(err[0]); return false; }
  const isNew = !planById(p.id);
  if (!isNew) await snapshot('Trước khi sinh lại lịch tự sinh');
  materializePhaseCats(p);
  data.plans = data.plans || [];
  const i = data.plans.findIndex((x) => x.id === p.id);
  if (i >= 0) data.plans[i] = p; else data.plans.push(p);
  const r = applyPlan(p, { keepPast: $('#planForm').keepPast.checked });
  // các nhóm của lịch đang bị ẩn → bật lại để thấy ngay
  const cats = new Set(planEvents(p.id).map((e) => e.category));
  if ([...cats].some((c) => hiddenCats.has(c))) setHiddenCats([...hiddenCats].filter((c) => !cats.has(c)));
  if (hiddenLayers.has('mine')) setHiddenLayers([...hiddenLayers].filter((x) => x !== 'mine'));
  persist();
  if ($('#planDialog').open) renderPlans();
  toast(`✅ ${isNew ? 'Đã sinh' : 'Đã cập nhật'} lịch "${p.title}": ${r.total} buổi${isNew ? '' : ` (+${r.added} mới, ${r.updated} đổi, −${r.removed})`}, ${fmtVN(p.startDate)} → ${fmtVN(p.endDate)}.`, 6000);
  return true;
}
async function regenPlan(id) {
  const p = planById(id); if (!p) return;
  const undoId = await snapshot('Trước khi sinh lại lịch tự sinh');
  if (p.autoEnd) p.endDate = autoEndDate(p);
  p.updatedAt = clk();
  const r = applyPlan(p, { keepPast: true }); persist(); renderPlans();
  toastUndo(`↻ Đã sinh lại "${p.title}": ${r.total} buổi (+${r.added}, ${r.updated} đổi, −${r.removed}).`, undoId);
}
async function deletePlan(id) {
  const p = planById(id); if (!p) return false;
  const evs = planEvents(id); const tk = todayKey(); const past = evs.filter((e) => e.date < tk).length;
  if (!confirm(`Xoá lịch tự sinh "${p.title}" cùng ${evs.length} buổi đã sinh?${past ? `\n(${past} buổi đã qua cũng bị xoá.)` : ''}\nCó bản sao lưu tự động để hoàn tác.`)) return false;
  const undoId = await snapshot('Trước khi xoá lịch tự sinh');
  const t = clk();
  for (const e of evs) { data.deleted[e.id] = t; for (const im of e.images || []) imgDel(im.id); }
  data.events = data.events.filter((e) => e.plan?.id !== id);
  data.plans = data.plans.filter((x) => x.id !== id); data.deleted[id] = t;
  persist(); if ($('#planDialog').open) renderPlans();
  toastUndo(`🗑 Đã xoá chuỗi "${p.title}" (${evs.length} buổi).`, undoId);
  return true;
}
/** Xoá một buổi của lịch tự sinh: ghi nhớ để lần sinh lại không tạo lại */
function deletePlanSession(ev) {
  const p = planOf(ev);
  if (!p) { if (confirm('Xoá sự kiện này?')) { deleteEvent(ev.id); return true; } return false; }
  if (!confirm(`Xoá buổi ${fmtVN(ev.date)} ${ev.start || ''} của lịch "${p.title}"?\n(Lần sinh lại sau sẽ không tạo lại buổi này. Muốn xoá cả chuỗi: menu → 🪄 Lịch tự sinh → Xoá chuỗi.)`)) return false;
  p.removed = [...new Set([...(p.removed || []), slotKey(ev.date, ev.plan.slot)])]; p.updatedAt = clk();
  deleteEvent(ev.id); return true;
}
/** Thêm buổi tăng cường ngoài lịch, gắn với lịch tự sinh để tính vào báo cáo */
function addPlanExtra(id) {
  const p = planById(id); if (!p) return;
  const k = state.selected || todayKey();
  const r = phaseRanges(p).find((x) => !x.empty && k >= x.from && k <= x.to) || phaseRanges(p).find((x) => !x.empty);
  const i = r?.idx ?? 0; const c = phaseCat(p, i); const s = p.slots?.[0];
  $('#planDialog').close();
  openEvent(null, k, { title: planEvTitle(p, i) + ' (tăng cường)', category: c.id, color: phaseColor(p, i), location: p.phases[i]?.location || p.location || '',
    start: s?.start || '07:00', end: s?.end || '11:00', extra: true, planRef: p.id });
}
function gotoPlan(id) {
  const p = planById(id); if (!p) return;
  const tk = todayKey(); const evs = planEvents(id).sort((a, b) => a.date.localeCompare(b.date));
  const k = (evs.find((e) => e.date >= tk) || evs[0])?.date || p.startDate;
  state.selected = k; [state.y, state.m] = parseKey(k);
  $('#planDialog').close(); setView('month'); render();
}
function bindPlans() {
  $('#planNew').onclick = () => openPlanEdit(null);
  $('#planSample').onclick = () => openPlanEdit(null, samplePlan());
  $('#planList').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.planEdit) openPlanEdit(b.dataset.planEdit);
    else if (b.dataset.planRegen) regenPlan(b.dataset.planRegen);
    else if (b.dataset.planDel) deletePlan(b.dataset.planDel);
    else if (b.dataset.planGoto) gotoPlan(b.dataset.planGoto);
    else if (b.dataset.planReport) { $('#planDialog').close(); openReport({ planId: b.dataset.planReport }); }
    else if (b.dataset.planExtra) addPlanExtra(b.dataset.planExtra);
  });
  const f = $('#planForm');
  f.addEventListener('input', (e) => { if (e.target.closest('#planPhases') || e.target.name === 'startDate') syncPlanEnd(); previewPlanSoon(); });
  f.addEventListener('change', (e) => {
    if (e.target.name === 'autoEnd') syncPlanEnd();
    if (e.target.closest('#planPhases') && e.target.dataset.k === 'name') renderPlanSlots(readPlanSlots()); // cập nhật tên GĐ trong ô "Áp dụng"
    if (e.target.dataset.k === 'label' && PLAN_SHIFTS[e.target.value]) {
      const r = e.target.closest('[data-slot]'); [$('[data-k=start]', r).value, $('[data-k=end]', r).value] = PLAN_SHIFTS[e.target.value];
    }
    previewPlanSoon();
  });
  $('#planAddPhase').onclick = () => {
    const ph = readPlanPhases(); ph.push({ name: '', amount: 3, unit: 'month', category: '__new', location: '', color: '' });
    const sl = readPlanSlots(); renderPlanPhases(ph); renderPlanSlots(sl); syncPlanEnd(); previewPlan();
    $('#planPhases [data-ph]:last-child [data-k=name]').focus();
  };
  $('#planPhases').addEventListener('click', (e) => {
    if (!e.target.closest('[data-ph-del]')) return;
    const i = +e.target.closest('[data-ph]').dataset.ph;
    const ph = readPlanPhases(); ph.splice(i, 1);
    const sl = readPlanSlots().map((s) => ({ ...s, phase: s.phase === i ? -1 : s.phase > i ? s.phase - 1 : s.phase }));
    renderPlanPhases(ph); renderPlanSlots(sl); syncPlanEnd(); previewPlan();
  });
  $('#planAddSlot').onclick = () => {
    const sl = readPlanSlots(); sl.push({ id: newSlotId(), label: 'Chiều', start: PLAN_SHIFTS['Chiều'][0], end: PLAN_SHIFTS['Chiều'][1], weekdays: [], phase: -1 });
    renderPlanSlots(sl); previewPlan();
  };
  $('#planSlots').addEventListener('click', (e) => {
    if (!e.target.closest('[data-slot-del]')) return;
    e.target.closest('[data-slot]').remove(); renderPlanSlots(readPlanSlots()); previewPlan();
  });
  $('#planPreview').addEventListener('click', (e) => {
    if (!e.target.closest('[data-plan-restore]')) return;
    e.preventDefault(); state.planRemoved = []; previewPlan();
  });
  $('#planOffLink').onclick = (e) => { e.preventDefault(); openDayoffs(); };
  $('#offDialog').addEventListener('close', () => { if ($('#planEditDialog').open) previewPlan(); });
  f.addEventListener('submit', async (e) => { e.preventDefault(); if (settings.readonly) return; if (await savePlan()) $('#planEditDialog').close(); });
  $('#planDelete').onclick = async () => { if (state.editingPlan && await deletePlan(state.editingPlan)) $('#planEditDialog').close(); };
}

// ---------- Đụng lịch & trạng thái từng buổi ----------
const NO_CLASH_CATS = ['holiday', 'history'];
/** Các việc trùng giờ trong ngày k (chỉ xét việc có giờ, bỏ ngày lễ/sự kiện lịch sử) */
function dayConflicts(k, evs) {
  const [y, m, d] = parseKey(k);
  const list = (evs || eventsOnAll(y, m, d)).filter((e) => !NO_CLASH_CATS.includes(e.category));
  return findConflicts(list);
}
/** Ngày k còn cặp đụng lịch chưa xử lý (cả hai bên chưa đánh dấu thực hiện/đụng/huỷ) */
function hasOpenConflict(k, evs) {
  const cf = dayConflicts(k, evs);
  for (const [id, others] of cf) {
    const ev = data.events.find((e) => e.id === id);
    if (!ev || ev.done?.[k] || ev.skip?.[k]) continue;
    if (others.some((o) => !o.done?.[k] && !o.skip?.[k])) return true;
  }
  return false;
}
function setSkip(ev, k, why, by) {
  ev.skip = { ...(ev.skip || {}) };
  if (why) ev.skip[k] = { why, ...(by ? { by } : {}) }; else delete ev.skip[k];
  if (why && ev.done?.[k]) { ev.done = { ...ev.done }; delete ev.done[k]; }
  if (!Object.keys(ev.skip).length) delete ev.skip;
}
/** Thao tác trạng thái trên một lần diễn ra: chọn việc thực hiện khi trùng giờ, huỷ, bỏ đánh dấu */
function occAction(act, id, k) {
  if (settings.readonly) { toast('Đang ở chế độ chỉ xem'); return; }
  const ev = data.events.find((e) => e.id === id); if (!ev) return;
  const t = clk();
  if (act === 'choose') {
    const others = dayConflicts(k).get(id) || [];
    ev.done = { ...(ev.done || {}), [k]: true }; setSkip(ev, k, null); ev.updatedAt = t;
    for (const o of others) { const oe = data.events.find((e) => e.id === o.id); if (!oe) continue; setSkip(oe, k, 'conflict', ev.title); oe.updatedAt = t; }
    persist(); toast(`✔ Đã chọn "${ev.title}". ${others.length} việc trùng giờ được ghi vào danh sách bị đụng lịch.`, 5000);
  } else if (act === 'cancel') {
    setSkip(ev, k, 'cancel'); ev.updatedAt = t; persist(); toast(`⛔ Đã huỷ buổi ${fmtVN(k)}: ${ev.title}`);
  } else if (act === 'clear') {
    setSkip(ev, k, null); ev.updatedAt = t; persist(); toast('Đã bỏ đánh dấu bị đụng / huỷ.');
  }
}
function occBadges(ev, k, cf) {
  const st = occStatus(ev, k, todayKey()); const s = ev.skip?.[k];
  let h = '';
  if (ev.extra) h += '<span class="st-badge extra">➕ Tăng cường</span>';
  if (st === 'conflict') h += `<span class="st-badge conflict">⚡ Bị đụng lịch${s?.by ? ` · đã làm: ${esc(s.by)}` : ''}</span>`;
  if (st === 'cancel') h += '<span class="st-badge cancel">⛔ Đã huỷ</span>';
  const others = cf?.get(ev.id);
  const clash = others && st !== 'conflict' && st !== 'cancel'
    ? `<div class="ev-clash">⚠ Trùng giờ với: ${others.map((o) => `<b>${esc(o.title)}</b> (${esc(o.start)}${o.end ? '–' + esc(o.end) : ''})`).join(', ')}
       ${st !== 'done' ? `<button type="button" class="btn small no-ro" data-occ-act="choose" data-occ-id="${esc(ev.id)}" data-occ-k="${k}">✔ Chọn việc này</button>` : '<small>· đã chọn việc này</small>'}</div>` : '';
  const acts = settings.readonly ? '' : st === 'conflict' || st === 'cancel'
    ? `<button type="button" class="link-btn small" data-occ-act="clear" data-occ-id="${esc(ev.id)}" data-occ-k="${k}">↺ Bỏ đánh dấu</button>`
    : st !== 'done' && !NO_CLASH_CATS.includes(ev.category) ? `<button type="button" class="link-btn small" data-occ-act="cancel" data-occ-id="${esc(ev.id)}" data-occ-k="${k}">⛔ Huỷ buổi này</button>` : '';
  return (h ? `<div class="st-row">${h}</div>` : '') + clash + (acts ? `<div class="occ-acts">${acts}</div>` : '');
}
/** Sau khi lưu: cảnh báo (không chặn) nếu việc vừa lưu trùng giờ với việc khác */
function warnConflicts(ev, k) {
  const others = dayConflicts(k).get(ev.id); if (!others?.length) return;
  setTimeout(() => toast(`⚠ Trùng giờ ngày ${fmtVN(k)} với: ${others.map((o) => `${o.title} (${o.start}${o.end ? '–' + o.end : ''})`).join('; ')}. Đến hôm đó bấm "Chọn việc này" ở việc thầy thực hiện.`, 8000), 1300);
}

// ---------- Báo cáo thống kê ----------
const RP_GROUPS = { cat: 'Nhóm việc', phase: 'Giai đoạn (lịch tự sinh)', month: 'Tháng', title: 'Tên công việc' };
function monthRange(off = 0) {
  const t = new Date(); const y = t.getFullYear(), m = t.getMonth() + 1 + off;
  const yy = y + Math.floor((m - 1) / 12), mm = ((m - 1) % 12 + 12) % 12 + 1;
  return [keyOf(yy, mm, 1), keyOf(yy, mm, new Date(Date.UTC(yy, mm, 0)).getUTCDate())];
}
function rpPresetRange(p) {
  const y = new Date().getFullYear();
  if (p === 'month') return monthRange(0);
  if (p === 'lastmonth') return monthRange(-1);
  if (p === 'year') return [keyOf(y, 1, 1), keyOf(y, 12, 31)];
  if (p === 'lastyear') return [keyOf(y - 1, 1, 1), keyOf(y - 1, 12, 31)];
  if (p === 'school') { const m = new Date().getMonth() + 1; const s = m >= 8 ? y : y - 1; return [keyOf(s, 8, 1), keyOf(s + 1, 7, 31)]; }
  const pl = planById($('#rpScope').value);
  if (p === 'plan' && pl) return [pl.startDate, pl.endDate || autoEndDate(pl)];
  return null;
}
function openReport({ planId = '', preset } = {}) {
  $('#rpScope').innerHTML = '<option value="">🏷 Theo nhóm việc (chọn bên dưới)</option>' +
    (data.plans || []).map((p) => `<option value="${esc(p.id)}">🪄 Lịch tự sinh: ${esc(p.title)}</option>`).join('');
  $('#rpScope').value = planId;
  const sel = new Set(state.rpCats || getCats().filter((c) => !NO_CLASH_CATS.includes(c.id)).map((c) => c.id));
  $('#rpCats').innerHTML = getCats().map((c) => `<label class="rp-cat" style="--c:${esc(c.color)}"><input type="checkbox" value="${esc(c.id)}" ${sel.has(c.id) ? 'checked' : ''}><span>${esc(catLabel(c))}</span></label>`).join('');
  $('#rpPreset').value = preset || (planId ? 'plan' : 'month');
  $('#rpGroup').value = planId ? 'phase' : 'cat';
  applyRpPreset();
  $('#reportDialog').showModal();
}
function applyRpPreset() {
  const r = rpPresetRange($('#rpPreset').value);
  if (r) { $('#rpFrom').value = r[0]; $('#rpTo').value = r[1]; }
  $('#rpCatsWrap').hidden = !!$('#rpScope').value;
  renderReport();
}
function reportRows() {
  const planId = $('#rpScope').value;
  let from = $('#rpFrom').value || todayKey(), to = $('#rpTo').value || from;
  if (to < from) [from, to] = [to, from];
  if (dayNum(...parseKey(to)) - dayNum(...parseKey(from)) > 366 * 5) to = keyOf(...fromDayNum(dayNum(...parseKey(from)) + 366 * 5));
  const cats = new Set($$('#rpCats input:checked').map((i) => i.value)); state.rpCats = [...cats];
  const evs = data.events.filter((e) => (planId ? e.plan?.id === planId || e.planRef === planId : cats.has(e.category)));
  const tk = todayKey();
  const rows = occurrencesBetween(evs, from, to).map(({ ev, key }) => ({ ev, key, status: occStatus(ev, key, tk), extra: !!ev.extra }));
  rows.sort((a, b) => (a.key + timeOrder(a.ev)).localeCompare(b.key + timeOrder(b.ev)));
  return { rows, from, to, plan: planById(planId) };
}
function rpGroupKey(by, plan) {
  return (r) => {
    if (by === 'month') { const [y, m] = parseKey(r.key); return { id: `${y}-${pad(m)}`, label: `Tháng ${m}/${y}` }; }
    if (by === 'title') { const t = (r.ev.title || '').trim(); return { id: foldVN(t), label: t || '(Không tên)', color: r.ev.color }; }
    if (by === 'phase') {
      const p = plan || planById(r.ev.plan?.id || r.ev.planRef);
      if (p) {
        const idx = r.ev.plan?.phase ?? phaseRanges(p).find((x) => !x.empty && r.key >= x.from && r.key <= x.to)?.idx;
        if (idx != null) return { id: `${p.id}#${idx}`, label: `GĐ ${idx + 1}: ${p.phases[idx]?.name || p.title}`, color: phaseColor(p, idx) };
      }
    }
    const c = catById(r.ev.category); return { id: c.id, label: catLabel(c), color: c.color };
  };
}
const rpWhy = (r) => { const s = r.ev.skip?.[r.key]; return s?.by ? `Đụng với: ${s.by}` : s?.note || ''; };
const rpTime = (ev) => (ev.allDay || !ev.start ? 'Cả ngày' : ev.start + (ev.end ? '–' + ev.end : ''));
function reportData() {
  const R = reportRows();
  const by = $('#rpGroup').value;
  const sum = summarize(R.rows, rpGroupKey(by, R.plan));
  if (by === 'month') sum.groups.sort((a, b) => a.id.localeCompare(b.id)); else sum.groups.sort((a, b) => b.total - a.total);
  const f = $('#rpStatus').value;
  const detail = R.rows.filter((r) => !f || (f === 'extra' ? r.extra : f === 'scheduled' ? !r.extra : r.status === f));
  const title = R.plan ? `Báo cáo: ${R.plan.title}` : 'Báo cáo thống kê công việc';
  return { ...R, by, sum, detail, title, sub: `Từ ${fmtVN(R.from)} đến ${fmtVN(R.to)}${R.plan?.location ? ' · ' + R.plan.location : ''}` };
}
function rpTable(D, forPrint = false) {
  const g = (a) => `<td>${a.scheduled}</td><td>${a.done}</td><td>${a.conflict}</td><td>${a.cancel}</td><td>${a.unconfirmed}</td><td>${a.upcoming}</td><td>${a.extra}${a.extra ? ` <small>(${a.extraDone} đã làm)</small>` : ''}</td><td>${doneRate(a) ?? '–'}${doneRate(a) != null ? '%' : ''}</td>`;
  return `<table class="lm-table rp-sum"><thead><tr><th>${esc(RP_GROUPS[D.by])}</th><th>Theo lịch</th><th>Đã thực hiện</th><th>Bị đụng</th><th>Đã huỷ</th><th>Chưa xác nhận</th><th>Sắp tới</th><th>Tăng cường</th><th>Tỉ lệ đi đúng lịch</th></tr></thead><tbody>
    ${D.sum.groups.map((a) => `<tr><td>${a.color ? `<span class="p-dot" style="background:${esc(a.color)}"></span>` : ''}${esc(a.label)}</td>${g(a)}</tr>`).join('')}
    <tr class="rp-total"><td><b>Tổng cộng</b></td>${g(D.sum.total)}</tr></tbody></table>`;
}
function rpDetail(D, limit) {
  const rows = limit ? D.detail.slice(0, limit) : D.detail;
  return `<table class="lm-table rp-detail"><thead><tr><th>#</th><th>Ngày</th><th>Giờ</th><th>Công việc</th><th>Nhóm</th><th>Trạng thái</th><th>Ghi chú</th></tr></thead><tbody>
    ${rows.map((r, i) => { const [y, m, d] = parseKey(r.key); const S = STATUS[r.status]; const c = catById(r.ev.category);
      return `<tr class="st-${r.status}"><td>${i + 1}</td><td>${WD[weekday(y, m, d)]} ${fmtVN(r.key)}</td><td>${esc(rpTime(r.ev))}</td>
      <td>${esc(r.ev.title)}${r.extra ? ' <span class="st-badge extra">➕ Tăng cường</span>' : ''}</td><td><span class="p-dot" style="background:${esc(c.color)}"></span>${esc(c.name)}</td>
      <td>${S.icon} ${esc(S.name)}</td><td>${esc(rpWhy(r))}</td></tr>`; }).join('')}
    </tbody></table>${limit && D.detail.length > limit ? `<p class="muted small">Hiện ${limit}/${D.detail.length} dòng. Bản in và file Excel có đủ.</p>` : ''}`;
}
let rpT;
function renderReport() { clearTimeout(rpT); rpT = setTimeout(renderReportNow, 60); }
function renderReportNow() {
  const D = reportData(); const a = D.sum.total;
  const k = (n, l, cls = '') => `<div class="rp-kpi ${cls}"><b>${n}</b><span>${l}</span></div>`;
  $('#rpOut').innerHTML = !D.rows.length ? '<p class="muted">Không có buổi / sự kiện nào trong phạm vi đã chọn.</p>' : `
    <div class="rp-kpis">${k(a.scheduled, 'Buổi theo lịch')}${k(a.done, 'Đã thực hiện', 'ok')}${k(a.conflict, 'Bị đụng, không đi', 'warn')}${k(a.cancel, 'Đã huỷ', 'bad')}${k(a.unconfirmed, 'Chưa xác nhận')}${k(a.upcoming, 'Sắp tới')}${k(a.extra, 'Tăng cường ngoài lịch', 'extra')}${k(doneRate(a) != null ? doneRate(a) + '%' : '–', 'Tỉ lệ đi đúng lịch')}</div>
    ${a.unconfirmed ? `<p class="muted small">❔ ${a.unconfirmed} buổi đã qua chưa đánh dấu: tick ô ✔ ở buổi đã đi, hoặc bấm "Huỷ buổi này" ở buổi không đi để báo cáo chính xác.</p>` : ''}
    <div class="scroll">${rpTable(D)}</div>
    <h3 class="cp-h">Chi tiết (${D.detail.length})</h3>
    <div class="scroll cp-list rp-list">${rpDetail(D, 600)}</div>`;
}
function exportReportCsv() {
  const D = reportData();
  const H = [RP_GROUPS[D.by], 'Theo lịch', 'Đã thực hiện', 'Bị đụng', 'Đã huỷ', 'Chưa xác nhận', 'Sắp tới', 'Tăng cường', 'Tăng cường đã làm', 'Tỉ lệ đi đúng lịch (%)'];
  const line = (l, a) => [l, a.scheduled, a.done, a.conflict, a.cancel, a.unconfirmed, a.upcoming, a.extra, a.extraDone, doneRate(a) ?? ''];
  const rows = [[D.title], [D.sub], [], H, ...D.sum.groups.map((a) => line(a.label, a)), line('Tổng cộng', D.sum.total), [],
    ['STT', 'Ngày', 'Thứ', 'Giờ', 'Công việc', 'Nhóm', 'Địa điểm', 'Loại', 'Trạng thái', 'Ghi chú'],
    ...D.detail.map((r, i) => [i + 1, fmtVN(r.key), WD_FULL[weekday(...parseKey(r.key))], rpTime(r.ev), r.ev.title, catById(r.ev.category).name, r.ev.location || '',
      r.extra ? 'Tăng cường' : 'Theo lịch', STATUS[r.status].name, rpWhy(r)])];
  const csv = toCsv(rows.shift(), rows);
  saveTextFile(`bao-cao-${slugId(D.plan?.title || 'thong-ke')}-${D.from}_${D.to}.csv`, csv, 'text/csv', '⬇ Đã xuất báo cáo Excel (.csv).');
}
async function printReport() {
  const D = reportData(); if (!D.rows.length) { toast('Không có dữ liệu để in.'); return; }
  const a = D.sum.total;
  $('#printArea').innerHTML = `<h1>${esc(D.title)}</h1>
    <p class="p-sub">${esc(D.sub)} · Calendar_TVT · in lúc ${new Date().toLocaleString('vi-VN')}</p>
    <p><b>Theo lịch:</b> ${a.scheduled} buổi · <b>Đã thực hiện:</b> ${a.done} · <b>Bị đụng lịch:</b> ${a.conflict} · <b>Đã huỷ:</b> ${a.cancel} · <b>Chưa xác nhận:</b> ${a.unconfirmed} · <b>Sắp tới:</b> ${a.upcoming} · <b>Tăng cường:</b> ${a.extra} · <b>Tỉ lệ đi đúng lịch:</b> ${doneRate(a) ?? '–'}${doneRate(a) != null ? '%' : ''}</p>
    ${rpTable(D, true)}<h2>Chi tiết</h2>${rpDetail(D)}
    <p class="p-sign">Người lập báo cáo<br><br><br>&nbsp;</p>`;
  $('#reportDialog').close();
  document.body.classList.add('printing');
  const done = () => { document.body.classList.remove('printing'); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  await new Promise((r) => setTimeout(r, 150));
  window.print();
  setTimeout(done, 1500);
}
function bindReport() {
  $('#rpScope').onchange = () => { if ($('#rpScope').value) { $('#rpPreset').value = 'plan'; $('#rpGroup').value = 'phase'; } else if ($('#rpPreset').value === 'plan') $('#rpPreset').value = 'month'; applyRpPreset(); };
  $('#rpPreset').onchange = applyRpPreset;
  ['rpFrom', 'rpTo'].forEach((id) => ($('#' + id).onchange = () => { $('#rpPreset').value = 'custom'; renderReport(); }));
  ['rpGroup', 'rpStatus'].forEach((id) => ($('#' + id).onchange = renderReport));
  $('#rpCats').addEventListener('change', renderReport);
  $('#rpCatsAll').onclick = () => { $$('#rpCats input').forEach((i) => { i.checked = true; }); renderReport(); };
  $('#rpCatsNone').onclick = () => { $$('#rpCats input').forEach((i) => { i.checked = false; }); renderReport(); };
  $('#rpCsv').onclick = exportReportCsv;
  $('#rpPrint').onclick = printReport;
  $('#btnStatsReport').onclick = () => openReport();
}

// ---------- Icon nhóm ----------
const CAT_ICONS = ['💼', '📋', '🎓', '📚', '👥', '🗓️', '🕯️', '🙏', '🎂', '🎁', '💍', '👶', '🏦', '💰', '💳', '🧾', '⚡', '💧', '🏥', '💊', '🩺', '🦷',
  '🚗', '✈️', '🏠', '🛒', '🍽️', '⚽', '🎵', '🎉', '🎌', '📜', '⭐', '❤️', '🔧', '💻', '📞', '📌', '✅', '⚠️'];
const catLabel = (c) => (c.icon ? c.icon + ' ' : '') + c.name;
function iconOptions(sel) {
  const list = sel && !CAT_ICONS.includes(sel) ? [sel, ...CAT_ICONS] : CAT_ICONS;
  return `<option value=""${sel ? '' : ' selected'}>—</option>` + list.map((i) => `<option${i === sel ? ' selected' : ''}>${i}</option>`).join('');
}
function renderAgendaChips() {
  const cur = $('#agendaCat').value;
  $('#agendaChips').innerHTML = `<button type="button" class="cat-chip${cur ? '' : ' on'}" data-chip="">Tất cả</button>` +
    getCats().map((c) => `<button type="button" class="cat-chip${cur === c.id ? ' on' : ''}" data-chip="${esc(c.id)}" style="--c:${esc(c.color)}">${esc(catLabel(c))}</button>`).join('');
}

// ---------- Các kiểu xem lịch ----------
const CAL_VIEWS = ['month', 'bloc', 'days3', 'day', 'mlist', 'week', 'list'];
const DAY_VIEWS = { bloc: 1, day: 1, days3: 3, week: 7 };
const MONTH_NAMES = ['', 'Giêng', 'Hai', 'Ba', 'Tư', 'Năm', 'Sáu', 'Bảy', 'Tám', 'Chín', 'Mười', 'Mười Một', 'Chạp'];
const QUOTES = [
  'Có công mài sắt, có ngày nên kim.', 'Uống nước nhớ nguồn.', 'Ăn quả nhớ kẻ trồng cây.', 'Học thầy không tày học bạn.',
  'Không thầy đố mày làm nên.', 'Một chữ cũng là thầy, nửa chữ cũng là thầy.', 'Đi một ngày đàng, học một sàng khôn.',
  'Tiên học lễ, hậu học văn.', 'Một cây làm chẳng nên non, ba cây chụm lại nên hòn núi cao.', 'Lá lành đùm lá rách.',
  'Bầu ơi thương lấy bí cùng, tuy rằng khác giống nhưng chung một giàn.', 'Nhiễu điều phủ lấy giá gương, người trong một nước phải thương nhau cùng.',
  'Công cha như núi Thái Sơn, nghĩa mẹ như nước trong nguồn chảy ra.', 'Thất bại là mẹ thành công.', 'Kiến tha lâu cũng đầy tổ.',
  'Muốn sang thì bắc cầu kiều, muốn con hay chữ thì yêu lấy thầy.', 'Ăn có nhai, nói có nghĩ.', 'Lời nói chẳng mất tiền mua, lựa lời mà nói cho vừa lòng nhau.',
  'Gần mực thì đen, gần đèn thì rạng.', 'Tốt gỗ hơn tốt nước sơn.', 'Người sống đống vàng.', 'Nước chảy đá mòn.',
  'Siêng làm thì có, siêng học thì hay.', 'Ai ơi chớ bỏ ruộng hoang, bao nhiêu tấc đất tấc vàng bấy nhiêu.',
  'Thương người như thể thương thân.', 'Có chí thì nên.', 'Đói cho sạch, rách cho thơm.', 'Một miếng khi đói bằng một gói khi no.',
  'Chớ thấy sóng cả mà ngã tay chèo.', 'Ăn vóc học hay.', 'Học ăn, học nói, học gói, học mở.', 'Cái nết đánh chết cái đẹp.',
  'Biết thì thưa thốt, không biết thì dựa cột mà nghe.', 'Muốn biết phải hỏi, muốn giỏi phải học.', 'Tấc đất tấc vàng.',
  'Ăn cây nào rào cây ấy.', 'Mưa dầm thấm lâu.', 'Chậm mà chắc.', 'Việc hôm nay chớ để ngày mai.', 'Một nghề cho chín còn hơn chín nghề.',
];
const ICO = {
  frame: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M8 3v4M16 3v4M3.5 9.5h17"/>',
};
function viewIcon(v) {
  const t = (s) => `${ICO.frame}<text x="12" y="18.2" text-anchor="middle" font-size="${s.length > 1 ? 6.5 : 8.5}" font-weight="700" fill="currentColor" stroke="none" font-family="Arial,sans-serif">${s}</text>`;
  const body = {
    month: `${ICO.frame}<path d="M7 13h2M11 13h2M15 13h2M7 16.5h2M11 16.5h2M15 16.5h2" stroke-width="1.6"/>`,
    bloc: '<path d="M4 7.5h16v11.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19z"/><path d="M5 7.5l1-3h12l1 3"/><text x="12" y="17.5" text-anchor="middle" font-size="7.5" font-weight="700" fill="currentColor" stroke="none" font-family="Arial,sans-serif">31</text>',
    days3: t('3'), mlist: t('+1m'), week: t('7'),
    day: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 8.5h16M4 12.5h16M4 16.5h16M8 4v16"/>',
    list: '<circle cx="5" cy="7" r="1" fill="currentColor"/><circle cx="5" cy="12" r="1" fill="currentColor"/><circle cx="5" cy="17" r="1" fill="currentColor"/><path d="M9 7h11M9 12h11M9 17h11"/>',
    goto: `${ICO.frame}<path d="M3.5 15h8m-2.5-2.5L11.5 15 9 17.5"/>`,
  }[v];
  return `<svg class="vico" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}
const VIEW_LABEL = { month: 'Lịch trang chủ', bloc: 'Lịch bloc', days3: 'Lịch cột 3 ngày', day: 'Lịch 1 ngày', mlist: 'Lịch trình tháng', week: 'Lịch theo tuần', list: 'Danh sách sự kiện', goto: 'Đến ngày' };
function modeButtons(attr) {
  return Object.keys(VIEW_LABEL).map((v) => `<button type="button" ${attr}="${v}">${viewIcon(v)}<span>${VIEW_LABEL[v]}</span></button>`).join('');
}

const addDays = (k, n) => keyOf(...fromDayNum(dayNum(...parseKey(k)) + n));
function rangeStart() {
  if (state.view === 'week') {
    const [y, m, d] = parseKey(state.selected); const w = weekday(y, m, d);
    const first = settings.mondayFirst ? 1 : 0;
    return addDays(state.selected, -((w - first + 7) % 7));
  }
  return state.selected;
}
function calTitle() {
  const v = state.view;
  if (v === 'bloc' || v === 'day') { const [y, m, d] = parseKey(state.selected); return `${WD[weekday(y, m, d)]}, ${pad(d)}/${pad(m)}/${y}`; }
  if (v === 'days3' || v === 'week') {
    const a = rangeStart(), b = addDays(a, DAY_VIEWS[v] - 1);
    const [ya, ma, da] = parseKey(a), [yb, mb, db] = parseKey(b);
    return `${v === 'week' ? '<span class="hide-sm">Tuần </span>' : ''}${pad(da)}/${pad(ma)} – ${pad(db)}/${pad(mb)}${ya === yb ? '' : '/' + yb}<span class="hide-sm">/${yb}</span>`;
  }
  if (v === 'mlist') return `<span class="hide-sm">Lịch trình </span>${state.m}/${state.y}`;
  if (v === 'list') return 'Danh sách sự kiện';
  return null;
}
function shiftDays(n) {
  state.selected = addDays(state.selected, n);
  const [y, m] = parseKey(state.selected); state.y = y; state.m = m;
  render();
}

// ----- Lịch bloc -----
function renderBloc() {
  queueMicrotask(() => hydrateThumbs($('#blocEvents')));
  const k = state.selected; const [y, m, d] = parseKey(k);
  const li = lunarInfo(d, m, y); const w = weekday(y, m, d);
  const hol = holidaysOn(y, m, d); const evs = eventsOn(y, m, d);
  const red = w === 0 || hol.some((h) => h.off);
  const q = QUOTES[dayNum(y, m, d) % QUOTES.length];
  const isToday = k === todayKey();
  $('#blocPage').className = 'bloc-page' + (red ? ' red' : '');
  $('#blocPage').innerHTML = `
    <div class="bloc-rings"><i></i><i></i><i></i><i></i></div>
    <div class="bloc-top"><span>Tháng ${m}</span><b>${y}</b></div>
    ${isToday ? '<div class="bloc-today">Hôm nay</div>' : ''}
    <div class="bloc-day">${d}</div>
    <div class="bloc-wd">${WD_FULL[w]}</div>
    ${hol.length ? `<div class="bloc-hol">${hol.map((h) => esc(h.name)).join(' · ')}</div>` : ''}
    <div class="bloc-quote">“${esc(q)}”</div>
    <div class="bloc-bottom">
      <div class="bloc-hd"><b>Giờ hoàng đạo</b>${li.hoangDao.map((h) => `<span>${esc(h)}</span>`).join('')}</div>
      <div class="bloc-lunar">
        <small>Tháng ${MONTH_NAMES[li.month]}${li.leap ? ' (nhuận)' : ''}</small>
        <b>${li.day}</b>
        <small>Năm ${esc(li.yearName)}</small>
      </div>
      <div class="bloc-cc">
        <div><small>Ngày</small><b>${esc(li.dayName)}</b></div>
        <div><small>Tháng</small><b>${esc(li.monthName)}</b></div>
        <div><small>Tiết</small><b>${esc(li.tietKhi)}</b></div>
      </div>
    </div>`;
  $('#blocEvents').innerHTML = `<div class="panel-head"><h3>Lịch trong ngày (${evs.length})</h3><button class="btn small primary no-ro" data-add="${k}">+ Thêm</button></div>
    <div class="ev-list">${evs.length ? evs.map((ev) => evItem(ev, k)).join('') : '<p class="muted">Không có sự kiện.</p>'}</div>`;
}

// ----- Lưới giờ (1 ngày / 3 ngày / tuần) -----
const toMin = (t) => { const [h, mi] = String(t || '0:0').split(':').map(Number); return h * 60 + (mi || 0); };
function layoutDay(evs) {
  const items = evs.map((ev) => {
    const s = toMin(ev.start); let e = ev.end && toMin(ev.end) > s ? toMin(ev.end) : s + 60;
    e = Math.min(e, 24 * 60); return { ev, s, e: Math.max(e, s + 30) };
  }).sort((a, b) => a.s - b.s || b.e - a.e);
  let cluster = [], end = -1;
  const flush = () => { const lanes = Math.max(...cluster.map((x) => x.lane)) + 1; cluster.forEach((x) => { x.lanes = lanes; }); cluster = []; };
  for (const it of items) {
    if (it.s >= end && cluster.length) flush();
    const used = new Set(cluster.filter((x) => x.e > it.s).map((x) => x.lane));
    let lane = 0; while (used.has(lane)) lane++;
    it.lane = lane; cluster.push(it); end = Math.max(end, it.e);
  }
  if (cluster.length) flush();
  return items;
}
function renderGrid() {
  const v = state.view, n = DAY_VIEWS[v], start = rangeStart(), tk = todayKey();
  const days = Array.from({ length: n }, (_, i) => addDays(start, i));
  const phone = window.matchMedia('(max-width: 599px)').matches;
  const H = state.gridH = phone && n > 1 ? 40 : 48;
  const nowD = new Date(), nowMin = nowD.getHours() * 60 + nowD.getMinutes();
  const dayEvs = days.map((k) => eventsOn(...parseKey(k)));
  const head = days.map((k, i) => {
    const [y, m, d] = parseKey(k); const w = weekday(y, m, d); const l = solarToLunar(d, m, y);
    const hol = holidaysOn(y, m, d); const off = w === 0 || hol.some((h) => h.off);
    const load = dayLoad(dayEvs[i]); const nMine = dayEvs[i].filter((ev) => STRONG.has(layerOf(ev))).length;
    return `<button type="button" class="tg-dh${k === tk ? ' today' : ''}${off ? ' red' : ''}${k < tk ? ' past' : ''}${w === 6 ? ' sat' : ''}${k === state.selected && n > 1 ? ' sel' : ''}" data-day="${k}" title="${esc(hol.map((h) => h.name).join(', '))}">
      <small class="wd">${WD[w]}</small><b>${d}</b><small class="lu">${lunarLbl(l)}</small>
      ${nMine ? `<i class="dh-load" style="--l:${load.toFixed(2)}" title="${nMine} việc"><em>${nMine}</em></i>` : '<i class="dh-load empty"></i>'}</button>`;
  }).join('');
  const allDay = days.map((k, i) => {
    const [y, m, d] = parseKey(k);
    const hol = holidaysOn(y, m, d).filter((h) => h.off || h.custom);
    const evs = dayEvs[i].filter((ev) => ev.allDay || !ev.start);
    return `<div class="tg-ad">${hol.map((h) => `<span class="tg-hol" title="${esc(h.name)}">🎌 ${esc(h.name)}</span>`).join('')}${evs.map((ev) => {
      const c = catById(ev.category);
      return `<span class="tg-chip${ev.done?.[k] ? ' done' : ''}${STRONG.has(layerOf(ev)) ? ' strong' : ''}" style="--c:${esc(ev.color)}" data-edit="${esc(ev.id)}" data-occ="${k}" role="button" tabindex="0" title="${esc(ev.title)}">${esc(c.icon || '')} ${esc(ev.title)}</span>`;
    }).join('')}</div>`;
  }).join('');
  let minStart = 24 * 60;
  const cols = days.map((k, i) => {
    const evs = layoutDay(dayEvs[i].filter((ev) => !ev.allDay && ev.start));
    const cf = evs.length > 1 ? dayConflicts(k) : null;
    const blocks = evs.map(({ ev, s, e, lane, lanes }) => {
      minStart = Math.min(minStart, s);
      const c = catById(ev.category); const cc = ev.teach ? courseOf(ev)?.className : '';
      const hpx = ((e - s) / 60) * H - 2;
      const clash = cf?.get(ev.id)?.some((o) => !o.skip?.[k]) && !ev.skip?.[k];
      const past = k < tk || (k === tk && e <= nowMin);
      const sz = hpx < 34 ? ' xs' : hpx < 60 ? ' sm' : '';
      const short = phone && n > 1 ? (cc || ev.title) : ev.title;
      return `<div class="tg-ev${ev.done?.[k] ? ' done' : ''}${ev.skip?.[k] ? ' skipped' : ''}${clash ? ' clash' : ''}${past ? ' past' : ''}${STRONG.has(layerOf(ev)) ? ' strong' : ''}${sz}" style="--c:${esc(ev.color)};top:${(s / 60) * H}px;height:${hpx}px;left:calc(${(lane / lanes) * 100}% + 2px);width:calc(${100 / lanes}% - 4px)"
        data-edit="${esc(ev.id)}" data-occ="${k}" title="${esc(`${ev.start}${ev.end ? '–' + ev.end : ''} · ${cc ? cc + ' · ' : ''}${ev.title}${ev.location ? ' · ' + ev.location : ''}`)}" role="button" tabindex="0" aria-label="${esc(ev.title)}, ${ev.start}${ev.end ? ' đến ' + ev.end : ''}${ev.done?.[k] ? ', đã xong' : ''}">
        <span class="te-t">${clash ? '⚠ ' : ''}${ev.start}${ev.end ? '–' + ev.end : ''}</span>
        <b>${cc && !(phone && n > 1) ? `<em class="te-cc">${esc(cc)}</em> ` : ''}${phone && n > 1 ? '' : esc(c.icon || '') + ' '}${cc && phone && n > 1 ? `<span class="nw">${esc(short)}</span>` : esc(short)}</b>
        ${ev.location ? `<small>📍 ${esc(ev.location)}</small>` : ''}</div>`;
    }).join('');
    let nowLine = '';
    if (k === tk) nowLine = `<div class="tg-now" style="top:${(nowMin / 60) * H}px"><span>${pad(nowD.getHours())}:${pad(nowD.getMinutes())}</span></div>`;
    return `<div class="tg-col${k === tk ? ' today' : ''}${k < tk ? ' past' : ''}" data-col="${k}">${blocks}${nowLine}</div>`;
  }).join('');
  const PART = { 0: 'Đêm', 6: 'Sáng', 12: 'Chiều', 18: 'Tối' };
  const hours = Array.from({ length: 24 }, (_, h) => `<div class="tg-h${PART[h] ? ' part' : ''}" style="top:${h * H}px">${PART[h] && h ? `<em>${PART[h]}</em>` : ''}${h ? pad(h) + ':00' : ''}</div>`).join('');
  const el = $('#gridWrap');
  const prevKey = el.dataset.range, prevScroll = el.querySelector('.tg-body')?.scrollTop;
  el.innerHTML = `<div class="tg${phone ? ' phone' : ''}" style="--n:${n};--h:${H}px">
    <div class="tg-row tg-head"><div class="tg-corner"><span>${phone ? '' : 'Âm lịch'}</span></div>${head}</div>
    <div class="tg-row tg-alld"><div class="tg-corner small">Cả ngày</div>${allDay}</div>
    <div class="tg-body"><div class="tg-row tg-grid" style="height:${24 * H}px"><div class="tg-hours">${hours}</div>${cols}</div></div>
  </div>
  ${n === 1 ? `<div id="gridDayList"></div>` : ''}`;
  const body = el.querySelector('.tg-body');
  const rk = v + start;
  // Cuộn thông minh: lần đầu mở tuần → tới việc sớm nhất (hoặc giờ hiện tại nếu tuần này), giữ vị trí khi vẽ lại
  if (prevKey === rk && prevScroll != null) body.scrollTop = prevScroll;
  else {
    const inRange = days.includes(tk);
    const target = minStart < 24 * 60 ? minStart : inRange ? Math.max(nowMin - 120, 6 * 60) : 7 * 60;
    body.scrollTop = Math.max(0, (target / 60) * H - 12);
  }
  el.dataset.range = rk;
  if (n === 1) {
    const [y, m, d] = parseKey(start); const evs = eventsOn(y, m, d);
    $('#gridDayList').innerHTML = `<div class="panel-head"><h3>${evs.length} sự kiện</h3><button class="btn small primary no-ro" data-add="${start}">+ Thêm</button></div>
      <div class="ev-list">${evs.map((ev) => evItem(ev, start)).join('') || '<p class="muted">Không có sự kiện.</p>'}</div>`;
    queueMicrotask(() => hydrateThumbs($('#gridDayList')));
  }
}

window.matchMedia('(max-width: 599px)').addEventListener?.('change', () => { if (['day', 'days3', 'week'].includes(state.view)) render(); });

// ----- Lịch trình tháng -----
function renderMlist() {
  const y = state.y, m = state.m, tk = todayKey();
  const len = new Date(y, m, 0).getDate();
  const showEmpty = $('#mlistEmpty').checked;
  let html = '', total = 0;
  for (let d = 1; d <= len; d++) {
    const k = keyOf(y, m, d); const w = weekday(y, m, d);
    const evs = eventsOn(y, m, d); const hol = holidaysOn(y, m, d);
    if (!evs.length && !hol.length && !showEmpty && k !== tk) continue;
    total += evs.length;
    const l = solarToLunar(d, m, y);
    const red = w === 0 || hol.some((h) => h.off);
    html += `<div class="ml-day${k === tk ? ' today' : ''}" id="ml-${k}">
      <button type="button" class="ml-date${red ? ' red' : ''}" data-day="${k}"><b>${d}</b><small>${WD[w]}</small><small class="lu">${l.day}/${l.month}${l.leap ? 'N' : ''}</small></button>
      <div class="ml-body">${hol.map((h) => `<div class="hol-item ${h.off ? 'off' : ''}">🎌 ${esc(h.name)}${h.off ? ' <small>· nghỉ</small>' : ''}</div>`).join('')}
        ${evs.map((ev) => evItem(ev, k)).join('') || '<p class="muted small">Không có sự kiện.</p>'}</div>
    </div>`;
  }
  $('#mlistBody').innerHTML = html || '<p class="muted center">Tháng này chưa có sự kiện.</p>';
  $('#mlistCount').textContent = `${total} lượt sự kiện trong tháng ${m}/${y}`;
  queueMicrotask(() => hydrateThumbs($('#mlistBody')));
  if (state.mlistScroll) { state.mlistScroll = false; $('#ml-' + tk)?.scrollIntoView({ block: 'start' }); }
}

// ----- Danh sách sự kiện -----
function renderList() {
  const cur = state.listCat || '';
  $('#listChips').innerHTML = `<button type="button" class="cat-chip${cur ? '' : ' on'}" data-lchip="">Tất cả</button>` +
    getCats().map((c) => `<button type="button" class="cat-chip${cur === c.id ? ' on' : ''}" data-lchip="${esc(c.id)}" style="--c:${esc(c.color)}">${esc(catLabel(c))}</button>`).join('');
  const q = $('#listQ').value.trim().toLowerCase(); const cal = $('#listCal').value;
  const tk = todayKey(); const lim = state.listLimit || 100;
  const match = (ev) => (!cur || ev.category === cur) && (!cal || ev.calType === cal) && textHas(`${ev.title} ${ev.note || ''} ${ev.location || ''}`, q);
  const rows = data.events.filter((ev) => layerVisible(ev) && match(ev)).map((ev) => ({ ev, next: nextOccurrence(ev, tk) }));
  const nHid = data.events.filter((ev) => !layerVisible(ev) && match(ev)).length;
  const up = rows.filter((r) => r.next).sort((a, b) => a.next.localeCompare(b.next) || timeOrder(a.ev).localeCompare(timeOrder(b.ev)));
  const past = rows.filter((r) => !r.next).sort((a, b) => b.ev.date.localeCompare(a.ev.date));
  const sec = (title, list, keyOf2) => list.length ? `<h3 class="list-h">${title} (${list.length})</h3>
    <div class="ev-list">${list.slice(0, lim).map((r) => evItem(r.ev, keyOf2(r), true)).join('')}</div>
    ${list.length > lim ? `<button class="btn small" data-more-list>Xem thêm ${Math.min(100, list.length - lim)} sự kiện…</button>` : ''}` : '';
  $('#listBody').innerHTML = (nHid ? `<p class="lb-hidden">+${nHid} sự kiện khớp nhưng thuộc nhóm đang ẩn (thanh Hiển thị) · <button type="button" class="link-btn" data-layers-all>Hiện tất cả</button></p>` : '') +
    ((sec('Sắp tới', up, (r) => r.next) + sec('Đã qua', past, (r) => (r.ev.endDate && r.ev.endDate > r.ev.date ? r.ev.endDate : r.ev.date))) ||
    '<p class="muted center">Không có sự kiện nào khớp.</p>');
  $('#listCount').textContent = `${rows.length} sự kiện`;
  queueMicrotask(() => hydrateThumbs($('#listBody')));
}

// ----- Đến ngày -----
function openGoto() {
  const f = $('#gotoForm');
  const [y, m, d] = parseKey(state.selected); const l = solarToLunar(d, m, y);
  f.date.value = state.selected; f.ld.value = l.day; f.lm.value = l.month; f.ly.value = l.year; f.leap.checked = !!l.leap;
  syncGoto();
  $('#gotoDialog').showModal();
}
function gotoTarget() {
  const f = $('#gotoForm');
  if (f.type.value === 'lunar') {
    const s = lunarToSolar(+f.ld.value, +f.lm.value, +f.ly.value, f.leap.checked ? 1 : 0);
    if (!s || !(+f.ld.value >= 1 && +f.ld.value <= 30)) return null;
    return keyOf(s[2], s[1], s[0]);
  }
  return /^\d{4}-\d{2}-\d{2}$/.test(f.date.value) ? f.date.value : null;
}
function syncGoto() {
  const f = $('#gotoForm');
  $('#gotoSolar').hidden = f.type.value !== 'solar'; $('#gotoLunar').hidden = f.type.value !== 'lunar';
  const k = gotoTarget();
  if (!k) { $('#gotoInfo').textContent = 'Ngày không hợp lệ.'; return; }
  const [y, m, d] = parseKey(k); const li = lunarInfo(d, m, y);
  const diff = dayNum(y, m, d) - dayNum(...parseKey(todayKey()));
  $('#gotoInfo').innerHTML = `<b>${WD_FULL[weekday(y, m, d)]}, ${fmtVN(k)}</b> · Âm lịch ${li.day}/${li.month}${li.leap ? ' nhuận' : ''} năm ${esc(li.yearName)}<br><span class="muted">${diff === 0 ? 'Hôm nay' : diff > 0 ? `Còn ${diff} ngày nữa` : `Đã qua ${-diff} ngày`} · Ngày ${esc(li.dayName)}</span>`;
}
function bindViews() {
  $('#calModes').innerHTML = modeButtons('data-mode');
  $('#drawerModes').innerHTML = modeButtons('data-go');
  $('#calModes').onclick = (e) => { const b = e.target.closest('[data-mode]'); if (!b) return; b.dataset.mode === 'goto' ? openGoto() : setView(b.dataset.mode); };
  const f = $('#gotoForm');
  f.addEventListener('input', syncGoto); f.addEventListener('change', syncGoto);
  $$('#gotoDialog [data-plus]').forEach((b) => (b.onclick = () => {
    f.type.value = 'solar'; const base = b.dataset.plus === '0' ? todayKey() : (gotoTarget() || todayKey());
    f.date.value = b.dataset.plus === '0' ? base : addDays(base, +b.dataset.plus); syncGoto();
  }));
  f.addEventListener('submit', (e) => {
    e.preventDefault(); const k = gotoTarget(); if (!k) return;
    $('#gotoDialog').close();
    state.selected = k; const [y, m] = parseKey(k); state.y = y; state.m = m;
    if (!CAL_VIEWS.includes(state.view) || state.view === 'list') setView('month'); else { state.mlistScroll = true; render(); }
    if (state.view === 'mlist') $('#ml-' + k)?.scrollIntoView({ block: 'start' });
  });
  $('#gridWrap').addEventListener('click', (e) => {
    const h = e.target.closest('[data-day]'); if (h) { state.selected = h.dataset.day; if (state.view !== 'day') setView('day'); return; }
    const col = e.target.closest('[data-col]');
    if (col && e.target === col && !settings.readonly) {
      const r = col.getBoundingClientRect(); const min = Math.floor(((e.clientY - r.top) / (state.gridH || 48)) * 2) * 30;
      openEvent(null, col.dataset.col);
      const fm = $('#evForm'); fm.allDay.checked = false; fm.start.value = `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
      fm.end.value = `${pad(Math.min(23, Math.floor(min / 60) + 1))}:${pad(min % 60)}`; fm.allDay.dispatchEvent(new Event('change'));
    }
  });
  $('#mlistBody').addEventListener('click', (e) => { const h = e.target.closest('[data-day]'); if (h) { state.selected = h.dataset.day; setView('bloc'); } });
  $('#mlistEmpty').onchange = renderMlist;
  $('#listChips').addEventListener('click', (e) => { const b = e.target.closest('[data-lchip]'); if (!b) return; state.listCat = b.dataset.lchip; state.listLimit = 100; renderList(); });
  $('#listQ').addEventListener('input', () => { state.listLimit = 100; renderList(); });
  $('#listCal').onchange = renderList;
  $('#listBody').addEventListener('click', (e) => { if (e.target.closest('[data-more-list]')) { state.listLimit = (state.listLimit || 100) + 100; renderList(); } });
  // Vuốt trái/phải ở các kiểu xem ngày/tuần/tháng
  let sx = null, sy = null;
  for (const id of ['#view-bloc', '#view-day', '#view-mlist']) {
    const el = $(id);
    el.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; if (sx > window.innerWidth - 22) sx = null; }, { passive: true });
    el.addEventListener('touchend', (e) => {
      if (sx === null) return;
      const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy; sx = null;
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        if (state.view === 'bloc') { $('#blocPage').classList.add(dx < 0 ? 'tear-l' : 'tear-r'); setTimeout(() => shiftMonth(dx < 0 ? 1 : -1), 160); }
        else shiftMonth(dx < 0 ? 1 : -1);
      }
    });
  }
}

// ---------- Phiên bản & lịch sử nâng cấp ----------
const APP_VERSION = '1.16.0';
const CHANGELOG = [
  { v: '1.16.0', d: '12/12/2026', title: 'Đồng bộ nhiều thiết bị qua GitHub', items: [
    'Đồng bộ › Đồng bộ đám mây có thêm lựa chọn GitHub (repo riêng tư): dữ liệu lưu thành file lich-dc.json trong repo của bạn, không cần đăng ký Client ID.',
    'Mỗi máy nhập một lần token GitHub (chỉ quyền đọc/ghi đúng repo đó). Có mã PIN thì token được mã hoá AES-256-GCM, mở app nhập PIN là tự dùng lại.',
    'Hai máy cùng sửa: app tự tải bản mới nhất, gộp theo bản sửa sau, rồi mới ghi. Nếu máy khác vừa ghi xen vào, app tự tải lại, gộp lại, không mất dữ liệu.',
    'Mỗi lần đồng bộ là một commit, xem lại hoặc khôi phục bản cũ ngay trong lịch sử repo trên GitHub.',
    'Cảnh báo nếu repo đang công khai hoặc token chỉ có quyền đọc.',
  ] },
  { v: '1.15.0', d: '05/12/2026', title: 'Giao diện mới cho lịch tháng và lịch tuần', items: [
    'Đầu mỗi tháng có dải màu riêng theo mùa (tháng 11 tri ân thầy cô, tháng 12 cà phê chín đỏ…), kèm số buổi dạy, ngày bận nhất (bấm để xem), số việc còn lại.',
    'Lưới tháng liền mạch, dễ nhìn: việc của tôi và giờ dạy nổi bật (giờ gọn 7h/13h30 + mã lớp, 2 dòng), ngày lễ và sự kiện tham khảo chỉ là chấm nhỏ chữ nhạt.',
    'Thanh độ bận dưới mỗi ngày (xanh → cam → đỏ), ngày đã qua mờ đi, mùng 1 🌑 và rằm 🌕 có biểu tượng, ngày nghỉ lễ có dải đỏ. Tháng chỉ cần 5 hàng thì ẩn hàng thừa.',
    'Điện thoại: mỗi buổi dạy là một thanh màu ghi mã lớp, sự kiện khác là chấm màu.',
    'Lịch tuần: chia buổi Sáng/Chiều/Tối, ban đêm tô xám, vạch nửa giờ, khối việc ghi rõ giờ, mã lớp, phòng; việc đụng giờ có sọc cam ⚠; tự cuộn tới việc sớm nhất trong tuần; đường "bây giờ" có hiện giờ.',
  ] },
  { v: '1.14.1', d: '05/12/2026', title: 'Hiện nút Lịch tự sinh, Báo cáo, Nhóm trên máy tính', items: [
    'Sửa lỗi: trên máy tính (màn hình rộng) không có menu ☰ nên không tìm thấy 🪄 Lịch tự sinh. Nay có 3 nút ở cuối thanh tab trên cùng: 🪄 Tự sinh lịch, 📈 Báo cáo, 🏷 Nhóm.',
    'Thêm nút 🪄 ở trang Giảng dạy và ở Đồng bộ › 4. Khác.',
  ] },
  { v: '1.14.0', d: '03/12/2026', title: 'Cảnh báo đụng lịch, trạng thái từng buổi, báo cáo thống kê', items: [
    'Phát hiện việc trùng giờ trong cùng ngày: chỉ cảnh báo (⚠ trên ô ngày, trong khung ngày và khi lưu), không chặn.',
    'Đến buổi đó bấm "✔ Chọn việc này" ở việc thầy thực hiện: việc đó được tính đã làm, các việc trùng giờ còn lại vào danh sách bị đụng lịch, không thực hiện.',
    'Mỗi buổi có trạng thái: đã thực hiện, bị đụng lịch, đã huỷ (nút "⛔ Huỷ buổi này"), đã qua chưa xác nhận, sắp tới. Đánh dấu "➕ Buổi tăng cường (ngoài lịch)" cho buổi đi thêm.',
    'Lịch tự sinh có nút "➕ Buổi tăng cường" và "📈 Báo cáo" riêng.',
    'Mới: 📈 Báo cáo thống kê (menu, hoặc tab Thống kê): chọn lịch tự sinh hoặc các nhóm việc (giảng dạy, giỗ, học việc…), khoảng thời gian; gom theo nhóm / giai đoạn / tháng / tên công việc; tỉ lệ đi đúng lịch; danh sách chi tiết.',
    'Xuất báo cáo ra Excel (.csv) và In / PDF.',
  ] },
  { v: '1.13.0', d: '03/12/2026', title: 'Tự sinh lịch theo ràng buộc, quản lý nhóm linh hoạt', items: [
    'Mới: 🪄 Lịch tự sinh (menu). Đặt ngày bắt đầu, các giai đoạn nối tiếp (VD: 6 tháng khoa YHCT rồi 3 tháng khoa Cấp cứu), các buổi theo thứ (VD: sáng T3–T6, chiều T4–T5); ứng dụng tự tạo mọi buổi cho tới ngày kết thúc.',
    'Xem trước trước khi lưu: số buổi từng giai đoạn, từng tháng, các ngày nghỉ lễ được bỏ qua và cảnh báo trùng giờ với lịch dạy/sự kiện khác.',
    'Sửa ràng buộc rồi Sinh lại cả chuỗi (giữ các buổi đã qua, ghi chú, ảnh, đánh dấu xong và các sửa tay); Xoá chuỗi một lần, có Hoàn tác. Xoá lẻ một buổi thì lần sinh lại không tạo lại buổi đó.',
    'Mỗi giai đoạn một nhóm/màu riêng; chọn "Nhóm mới theo tên giai đoạn" để tạo nhóm tự động.',
    'Quản lý nhóm: đổi tên, biểu tượng, màu như cũ, thêm 👁 ẩn/hiện từng nhóm trên lịch, ⇄ chuyển hoặc gộp toàn bộ sự kiện sang nhóm khác.',
    'Tìm kiếm: nút "Gán nhóm cho kết quả" để chuyển nhiều sự kiện vào một nhóm cùng lúc.',
    'Lịch tự sinh được sao lưu và đồng bộ cùng dữ liệu (máy cài bản cũ vẫn đọc được các buổi đã sinh).',
  ] },
  { v: '1.12.0', d: '02/12/2026', title: 'Calendar_TVT: đổi tên và tăng cường bảo mật', items: [
    'Đổi tên ứng dụng thành Calendar_TVT (biểu tượng mới). Dữ liệu, file sao lưu và đồng bộ cũ vẫn dùng được nguyên vẹn.',
    'Khoá ứng dụng bằng mã PIN (băm PBKDF2-SHA-256 310.000 vòng, có muối); sai 5 lần phải chờ, thời gian chờ tăng dần; tự khoá khi không dùng.',
    'Mã hoá file sao lưu tải về/chia sẻ bằng mật khẩu (AES-256-GCM): mất file cũng không ai đọc được; file bị sửa dù 1 byte sẽ bị từ chối.',
    'Siết chính sách bảo mật nội dung (CSP), không gửi địa chỉ trang cho bên ngoài (no-referrer), chặn trang lạ nhúng ứng dụng.',
  ] },
  { v: '1.11.2', d: '01/12/2026', title: 'Lưu xong là thấy, tìm không cần dấu', items: [
    'Lưu sự kiện lặp (VD giỗ âm lịch nhập năm 2024) thì lịch nhảy tới lần diễn ra sắp tới, không nhảy về năm cũ; thông báo ghi rõ ngày.',
    'Nếu sự kiện vừa lưu thuộc nhóm đang ẩn (thanh Hiển thị), nhóm đó được bật lại và có thông báo.',
    'Tìm kiếm và lọc danh sách không phân biệt dấu, hoa thường, kiểu gõ Unicode dựng sẵn/tổ hợp (gõ "ly phuoc thien" vẫn ra).',
    'Danh sách báo số sự kiện khớp nhưng đang bị ẩn theo nhóm, kèm nút Hiện tất cả.',
  ] },
  { v: '1.11.1', d: '01/12/2026', title: 'Sửa nhập ngày âm lịch', items: [
    'Chọn "Âm lịch" thì ngày/tháng đang ghi được hiểu là ngày ÂM (VD giỗ 22/5 âm) và tự quy ra ngày dương; có nút đổi lại nếu thật sự muốn lấy ngày âm của ngày dương đó.',
    'Ở chế độ Âm lịch, chỉ nhập ở ô Ngày âm / Tháng âm / Năm âm; ô ngày dương chuyển thành "Ngày dương (tự tính)", không sửa nhầm được.',
  ] },
  { v: '1.11.0', d: '01/12/2026', title: 'Phục hồi không sinh dữ liệu trùng', items: [
    'Gộp/phục hồi/đồng bộ nhận ra mục trùng NỘI DUNG dù mang mã khác (cùng tên + ngày + giờ, cùng buổi dạy lớp–môn–tiết, cùng học phần lớp–môn, cùng nhóm, ghi chú, ngày nghỉ): chỉ giữ 1 bản sửa sau cùng, gộp dấu "đã xong", ảnh và ghi chú; các máy khác cũng tự dọn khi đồng bộ.',
    'Chọn nhiều file sao lưu một lần: các file được gộp với nhau trước (cũ → mới), bỏ trùng, rồi xem trước một lần.',
    'Cảnh báo khi bản sao lưu cũ hơn dữ liệu trên máy; mặc định chuyển sang Gộp, muốn Thay thế phải xác nhận.',
    'Xem trước cho biết trước số mục mới, cập nhật và số mục trùng sẽ được thay thế.',
    'Nút "Dọn dữ liệu trùng" (Đồng bộ › Sao lưu) để dọn rác đã có, có hoàn tác.',
  ] },
  { v: '1.10.0', d: '30/11/2026', title: 'Đồng bộ lịch dạy với GioDayPro', items: [
    'Tab Giảng dạy có đủ 3 nút: "Nhập lịch .ics", "Xuất lịch .ics" và "Xuất cho GioDayPro (.csv)".',
    'Nhập .ics từ GioDayPro: mỗi buổi được nhận theo mã UID, nạp lại nhiều lần chỉ cập nhật, không nhân đôi; ghi chú và đánh dấu đã dạy trên máy được giữ nguyên.',
    'Xuất .ics cùng định dạng GioDayPro (Lớp Môn (tiết a-b), Phòng – Cơ sở, giữ UID gốc); xuất .csv đúng cột mẫu nhập lịch dạy của GioDayPro.',
    'Xuất theo bộ lọc Lớp/Môn đang chọn.',
  ] },
  { v: '1.9.0', d: '30/11/2026', title: 'Giao diện mới, bật/tắt nhóm sự kiện', items: [
    'Thanh "Hiển thị" trên lịch: bật/tắt từng nhóm (Việc của tôi, Giảng dạy, Lễ VN, Lễ tết âm lịch, Lịch sử, Ngày quốc tế, Ngày lễ trên lịch) và các mẫu nhanh "Gọn mắt", "Chỉ việc của tôi", "Chỉ giảng dạy". Mặc định ẩn Ngày quốc tế.',
    'Giao diện mới: phông Be Vietnam Pro (chạy cả khi offline), bảng màu sáng/tối tinh chỉnh, thẻ bo tròn, bóng mềm, hiệu ứng chuyển động nhẹ.',
    'Ô ngày gọn hơn: tối đa 3 sự kiện, việc của tôi và giờ dạy luôn hiện trước; ngày hôm nay được khoanh nổi bật.',
  ] },
  { v: '1.8.4', d: '30/11/2026', title: 'File đồng bộ đọc được trên mọi phiên bản', items: [
    'File .json xuất ra nay nạp được cả vào bản Lịch DC cũ (v1.0 trở lên); bản cũ bỏ qua phần chưa hiểu (học phần), bản mới đọc đầy đủ.',
  ] },
  { v: '1.8.3', d: '30/11/2026', title: 'Sửa lỗi học phần nhập từ .ics', items: [
    'Sửa thông tin học phần nhập từ .ics không còn làm mất chế độ "giữ nguyên lịch".',
    'Buổi dạy thêm tay vào học phần .ics được giữ khi nạp lại file .ics.',
  ] },
  { v: '1.8.2', d: '30/11/2026', title: 'Nhập lịch từ file .ics', items: [
    'Nút "Nhập lịch từ file .ics" (Google Calendar, Outlook, GioDayPro…): buổi có dạng "Lớp Môn (tiết a-b)" tự thành học phần trong nhóm Giảng dạy, giữ đúng ngày giờ, phòng, cơ sở.',
    'Học phần nhập từ file giữ nguyên lịch từng buổi, không bị sinh lại theo quy tắc.',
  ] },
  { v: '1.8.1', d: '30/11/2026', title: 'Cập nhật tự động, nạp file linh hoạt', items: [
    'Khi có bản mới trên máy chủ, app tự tải lại để chạy bản mới (không cần xoá bộ nhớ đệm).',
    'File từ phiên bản mới hơn vẫn nạp được, kèm cảnh báo nên cập nhật.',
  ] },
  { v: '1.8.0', d: '30/11/2026', title: 'Khắc phục các điểm chưa đạt sau kiểm định', items: [
    'Kho dữ liệu chính chuyển sang IndexedDB: hết giới hạn 5 MB, localStorage chỉ còn là bản dự phòng.',
    'iPhone: banner hướng dẫn cài app ra màn hình chính để Safari không tự xoá dữ liệu. Nhắc xuất sao lưu khi quá 7 ngày chưa sao lưu ra ngoài máy.',
    'Nhắc việc khi tắt app: "Gửi nhắc việc sang lịch điện thoại" tạo file .ics có báo thức (chọn 90 ngày tới, báo thức mặc định, bỏ ngày lễ). Android đã cài app: tóm tắt việc trong ngày cả khi app đóng.',
    'Đồng bộ: đồng hồ logic chống lệch giờ giữa các máy; báo rõ khi cùng một việc bị sửa trên hai máy.',
    'Bảo mật: mã truy cập đám mây chỉ giữ trong phiên; thêm Content-Security-Policy.',
    'Lịch dạy: ghi chú, phòng, giờ đã sửa tay của từng buổi được giữ khi sinh lại lịch.',
    'Trợ năng: điều hướng bàn phím trong lưới giờ, nhãn đọc màn hình cho ô ngày và sự kiện.',
    'Bộ kiểm thử tự động nằm trong mã nguồn (thư mục tests/) và chạy trên GitHub Actions.',
  ] },
  { v: '1.7.0', d: '30/11/2026', title: 'Sao lưu & phục hồi chuẩn, kiểm định chất lượng', items: [
    'Tự động chụp bản sao lưu trên máy (hằng ngày và trước mỗi thao tác lớn: nhập file, đồng bộ, phục hồi, xoá dữ liệu, nạp mẫu, sinh lại lịch).',
    'Xem trước trước khi phục hồi: so sánh số lượng, chỉ ra mục mới, thay đổi, sẽ mất. Có nút Hoàn tác ngay sau khi phục hồi.',
    'File sao lưu có mã kiểm tra toàn vẹn SHA-256, số phiên bản ứng dụng và định dạng (schema 2). File cũ (schema 1) tự chuyển đổi.',
    'Mục Lịch sử nâng cấp (trang này).',
    'Sửa lỗi: lặp hằng tháng ngày 29/30/31 nay rơi vào ngày cuối tháng ở tháng ngắn; lặp hằng năm 29/2 rơi vào 28/2 năm không nhuận.',
    'Sửa lỗi: thêm/sửa ngày nghỉ không còn làm xê dịch các buổi dạy đã qua. Xoá dữ liệu không còn làm mất danh sách nhóm và ngày nghỉ.',
    'Tăng cường an toàn hiển thị icon nhóm từ file nhập.',
  ] },
  { v: '1.6.0', d: '30/11/2026', title: 'Các kiểu xem lịch', items: [
    'Lịch trang chủ, Lịch bloc, Lịch 1 ngày, Lịch cột 3 ngày, Lịch theo tuần, Lịch trình tháng, Danh sách sự kiện, Đến ngày (dương hoặc âm lịch).',
    'Vuốt trái/phải để chuyển ngày, tuần, tháng trên điện thoại.',
  ] },
  { v: '1.5.0', d: '30/11/2026', title: 'Ngày nghỉ lễ, tịnh tiến tiết, icon nhóm', items: [
    'Quản lý ngày nghỉ (âm/dương, hằng năm hoặc một lần, nhiều ngày). Lịch dạy tự tránh ngày nghỉ.',
    'Xoá một buổi dạy có thể tịnh tiến lại số tiết; nút Cập nhật số tiết.',
    'Mỗi nhóm có icon riêng, hiện trên lịch, bộ lọc, bản in, thống kê.',
  ] },
  { v: '1.4.0', d: '30/11/2026', title: 'Công việc giảng dạy', items: [
    'Học phần với đủ thông tin thời khóa biểu; tự sinh buổi học, tiết tự tịnh tiến, đánh dấu Kết thúc.',
    'Cảnh báo đụng lịch; lọc lớp/môn/phòng/tháng; in PDF và xuất ảnh thời khóa biểu.',
  ] },
  { v: '1.3.0', d: '30/11/2026', title: 'Ảnh, nhóm sự kiện, thống kê', items: [
    'Ảnh đính kèm được nén (WebP ~50–120 KB) và đóng nhãn ngày.',
    'Nhóm sự kiện do người dùng quản lý; tìm kiếm có in/xuất ảnh; thống kê theo tháng/quý/năm.',
  ] },
  { v: '1.2.0', d: '30/11/2026', title: 'Chuyển dữ liệu CalendarDC cũ', items: [
    'Nạp 392 sự kiện từ CalendarDC, phân biệt rõ âm/dương lịch; bộ đổi ngày âm ↔ dương.',
  ] },
  { v: '1.1.0', d: '30/11/2026', title: 'Đồng bộ đám mây một chạm', items: [
    'Đồng bộ Google Drive / OneDrive bằng một nút; menu ẩn ở cạnh màn hình trên điện thoại; bản một file LichDC.html.',
  ] },
  { v: '1.0.0', d: '30/11/2026', title: 'Phiên bản đầu tiên', items: [
    'Ứng dụng web cài được (PWA), chạy offline: lịch âm dương, sự kiện lặp, ghi chú, đếm ngược, nhắc việc, xuất/nhập JSON.',
  ] },
];
async function renderAbout() {
  const evs = data.events.length, imgs = data.events.reduce((s, e) => s + (e.images?.length || 0), 0);
  let quota = '';
  try { const e = await navigator.storage?.estimate?.(); if (e) quota = `${fmtSize(e.usage || 0)} / ${fmtSize(e.quota || 0)}`; } catch { /* */ }
  let persisted = '';
  try { persisted = (await navigator.storage?.persisted?.()) ? 'Có (trình duyệt không tự xoá)' : 'Chưa (nên cài ứng dụng ra màn hình chính)'; } catch { /* */ }
  $('#aboutInfo').innerHTML = `
    <div><span>Phiên bản</span><b>${APP_VERSION}</b></div>
    <div><span>Định dạng dữ liệu</span><b>schema ${SCHEMA_VERSION}</b></div>
    <div><span>Sự kiện / ghi chú</span><b>${evs} / ${data.notes.length}</b></div>
    <div><span>Học phần / ngày nghỉ</span><b>${(data.courses || []).length} / ${(data.dayoffs || []).length}</b></div>
    <div><span>Ảnh đính kèm</span><b>${imgs}</b></div>
    ${quota ? `<div><span>Dung lượng đã dùng</span><b>${quota}</b></div>` : ''}
    ${persisted ? `<div class="wide"><span>Lưu trữ bền vững</span><b>${persisted}</b></div>` : ''}`;
  $('#changelog').innerHTML = CHANGELOG.map((c, i) => `
    <article class="cl-item${i === 0 ? ' latest' : ''}">
      <header><span class="cl-v">v${c.v}</span><b>${esc(c.title)}</b><small class="muted">${c.d}</small></header>
      <ul>${c.items.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
    </article>`).join('');
}

// ---------- Kiểm tra toàn vẹn ----------
async function sha256(text) {
  try {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch { return null; }
}
/** 'ok' | 'mismatch' | 'none' | 'unavailable' */
async function verifyIntegrity(text) {
  let obj; try { obj = JSON.parse(text.replace(/^﻿/, '')); } catch { return { status: 'invalid' }; }
  const sum = obj.checksum; if (!sum) return { status: 'none', obj };
  delete obj.checksum;
  const h = await sha256(JSON.stringify(obj));
  if (!h) return { status: 'unavailable', obj };
  return { status: h === sum ? 'ok' : 'mismatch', obj };
}

// ---------- Bản sao lưu tự động trên máy (IndexedDB) ----------
const SNAP_DB = 'cdc-backups';
function snapDb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(SNAP_DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('snaps', { keyPath: 'id' });
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function snapTx(mode, fn) {
  const db = await snapDb();
  return new Promise((res, rej) => {
    const tx = db.transaction('snaps', mode); const st = tx.objectStore('snaps');
    const out = fn(st); tx.oncomplete = () => res(out?.result ?? out); tx.onerror = () => rej(tx.error);
  });
}
const snapList = async () => { try { return (await snapTx('readonly', (s) => s.getAll())).sort((a, b) => b.at - a.at); } catch { return []; } };
const snapGet = (id) => snapTx('readonly', (s) => s.get(id));
const snapDel = (id) => snapTx('readwrite', (s) => s.delete(id));
/** Chụp trạng thái hiện tại. Bỏ qua nếu giống hệt bản gần nhất (trừ khi chụp tay). */
async function snapshot(reason, { manual = false } = {}) {
  try {
    const exp = buildExport(data); exp.appVersion = APP_VERSION;
    const body = { ...exp }; delete body.exportedAt; delete body.deviceId;
    const sha = await sha256(JSON.stringify(body)) || String(Date.now());
    const list = await snapList();
    if (!manual && list[0]?.sha === sha) return list[0].id;
    const json = JSON.stringify(exp);
    const rec = { id: 'snap-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6), at: Date.now(), reason, sha, json, size: json.length,
      appVersion: APP_VERSION, counts: { events: data.events.length, notes: data.notes.length, courses: (data.courses || []).length },
      imgIds: data.events.flatMap((e) => (e.images || []).map((im) => im.id)) };
    await snapTx('readwrite', (s) => s.put(rec));
    const keepN = settings.snapKeep || 20;
    for (const old of [...list, rec].sort((a, b) => b.at - a.at).slice(keepN)) await snapDel(old.id);
    if ($('#view-sync').classList.contains('active')) renderSnaps();
    return rec.id;
  } catch (e) { console.warn('snapshot', e); return null; }
}
async function autoDailySnapshot() {
  if (settings.autoSnap === false) return;
  const list = await snapList();
  if (!list.length || Date.now() - list[0].at > 20 * 3600e3) await snapshot('Tự động hằng ngày');
}
async function renderSnaps() {
  const list = await snapList();
  $('#snapKeep').value = String(settings.snapKeep || 20);
  $('#snapAuto').checked = settings.autoSnap !== false;
  $('#snapList').innerHTML = list.length ? list.map((s) => `
    <div class="snap-row">
      <div><b>${new Date(s.at).toLocaleString('vi-VN')}</b> <span class="tag">${esc(s.reason)}</span>
        <div class="muted small">${s.counts.events} sự kiện · ${s.counts.notes} ghi chú · ${s.counts.courses} học phần · ${fmtSize(s.size)} · v${esc(s.appVersion || '?')}</div></div>
      <span class="spacer"></span>
      <button class="btn small primary no-ro" data-snap-restore="${s.id}">Xem &amp; phục hồi</button>
      <button class="btn small" data-snap-dl="${s.id}" title="Tải về máy">⬇</button>
      <button class="icon-btn small danger no-ro" data-snap-del="${s.id}" aria-label="Xoá bản sao lưu">✕</button>
    </div>`).join('') : '<p class="muted">Chưa có bản sao lưu nào trên máy này.</p>';
}

// ---------- Phục hồi có xem trước, kiểm tra và hoàn tác ----------
function diffSummary(inc) {
  const cur = new Map(data.events.map((e) => [e.id, e]));
  const incIds = new Set(inc.events.map((e) => e.id));
  let added = 0, changed = 0, same = 0;
  for (const e of inc.events) { const c = cur.get(e.id); if (!c) added++; else if ((e.updatedAt || 0) !== (c.updatedAt || 0)) changed++; else same++; }
  const lost = data.events.filter((e) => !incIds.has(e.id));
  return { added, changed, same, lost };
}
/** Hiện hộp thoại xem trước. src = {label, text, integrity, defaultMode} */
async function previewRestore(src) {
  let inc = src.inc;
  if (src.text) { try { src = { ...src, text: await openText(src.text, src.label) }; } catch (e) { toast('❌ ' + e.message, 5000); return; } }
  if (!inc) { try { inc = await parseIn(src.text); } catch (e) { toast('❌ ' + e.message, 5000); return; } }
  const raw = src.raw || (() => { try { return JSON.parse(src.text.replace(/^﻿/, '')); } catch { return {}; } })();
  const integ = src.integrity || (await verifyIntegrity(src.text)).status;
  const d = diffSummary(inc);
  // Mô phỏng "Gộp" trên bản sao để báo trước kết quả, kể cả mục trùng nội dung sẽ được thay thế
  const sim = mergeData(JSON.parse(JSON.stringify(data)), JSON.parse(JSON.stringify(inc))).stats;
  const age = backupAge(inc);
  state.restoreOlder = age.older;
  const row = (name, a, b) => `<tr><td>${name}</td><td>${a}</td><td>${b}</td></tr>`;
  const fmt = +(raw.format || raw.schema || 1);
  const migr = fmt < SCHEMA_VERSION;
  $('#rsInfo').innerHTML = `
    <p><b>${esc(src.label)}</b><br><span class="muted small">Tạo lúc ${raw.exportedAt ? new Date(raw.exportedAt).toLocaleString('vi-VN') : 'không rõ'} · ứng dụng v${esc(raw.appVersion || '≤1.6')} · định dạng ${fmt}</span></p>
    <p class="${integ === 'ok' ? 'ok' : integ === 'mismatch' ? 'warn' : 'muted'}">${{
      ok: '✔ Kiểm tra toàn vẹn: khớp mã SHA-256, file không bị sửa đổi hay hỏng.',
      mismatch: '⚠ Kiểm tra toàn vẹn: KHÔNG khớp. File có thể đã bị sửa tay hoặc hỏng một phần. Chỉ phục hồi nếu anh chắc chắn.',
      none: 'ℹ File không có mã kiểm tra (tạo từ phiên bản cũ). Dữ liệu vẫn được kiểm tra định dạng từng mục.',
      unavailable: 'ℹ Trình duyệt không hỗ trợ kiểm tra mã SHA-256 ở chế độ này.',
    }[integ] || ''}</p>
    ${fmt > SCHEMA_VERSION ? `<p class="rs-warn">⚠ File tạo bởi phiên bản mới hơn (định dạng ${fmt}, app v${esc(raw.appVersion || '?')}). Vẫn nạp được các dữ liệu bản này hiểu; nên cập nhật ứng dụng (Ctrl+F5) để không thiếu tính năng.</p>` : ''}
    ${migr ? `<p class="muted small">↻ File định dạng cũ (định dạng ${fmt}) sẽ được tự chuyển sang định dạng ${SCHEMA_VERSION}.</p>` : ''}
    <table class="lm-table"><thead><tr><th></th><th>Trên máy</th><th>Bản sao lưu</th></tr></thead><tbody>
      ${row('Sự kiện', data.events.length, inc.events.length)}${row('Ghi chú', data.notes.length, inc.notes.length)}
      ${row('Học phần', (data.courses || []).length, (inc.courses || []).length)}${row('Nhóm', (data.categories || []).length, inc.categories.length || '— (giữ nguyên)')}
      ${row('Ngày nghỉ', (data.dayoffs || []).length, inc.dayoffs ? inc.dayoffs.length : '—')}
    </tbody></table>
    <p class="small">So với máy này: <b>${d.added}</b> sự kiện mới, <b>${d.changed}</b> khác phiên bản, ${d.same} giống hệt.
      ${d.lost.length ? `<br><span class="warn">Nếu chọn <b>Thay thế</b>: ${d.lost.length} sự kiện đang có trên máy sẽ mất (VD: ${esc(d.lost.slice(0, 3).map((e) => e.title).join('; '))}${d.lost.length > 3 ? '…' : ''}).</span>` : ''}</p>
    <p class="ok small">Nếu chọn <b>Gộp</b>: +${sim.added} mới, ${sim.updated} cập nhật${sim.dupes.total ? `, <b>${sim.dupes.total} mục trùng nội dung được thay thế</b> (không sinh thêm; VD: ${esc(sim.dupes.samples.slice(0, 3).join('; '))})` : ', không có mục trùng'}. Mục nào máy này sửa sau thì giữ bản của máy.</p>
    ${src.extra || ''}
    ${age.older ? `<p class="rs-warn">⚠ <b>Bản sao lưu này CŨ HƠN dữ liệu trên máy.</b> Bản sao lưu sửa lần cuối lúc ${fmtStamp(age.inc)}, còn máy này có thay đổi lúc ${fmtStamp(age.local)}${age.newerLocal ? ` (${age.newerLocal} mục trên máy mới hơn bản sao lưu)` : ''}.
      Nên chọn <b>Gộp</b>: chỉ bổ sung những gì máy còn thiếu, không đè lên bản mới hơn. Chọn <b>Thay thế</b> sẽ mất các thay đổi mới đó.</p>
      <label class="chk rs-old" id="rsOldWrap" hidden><input type="checkbox" id="rsOldOk"> <span>Tôi hiểu, vẫn <b>thay thế</b> bằng bản cũ hơn</span></label>` : ''}`;
  const f = $('#rsForm'); f.mode.value = age.older ? 'merge' : src.defaultMode || 'merge';
  syncRestoreMode();
  state.pendingRestore = { inc, label: src.label };
  $('#restoreDialog').showModal();
}
async function doRestore(mode) {
  const p = state.pendingRestore; if (!p) return;
  state.pendingRestore = null;
  const undoId = await snapshot('Trước khi phục hồi', { manual: true });
  let st = null;
  if (mode === 'replace') { replaceWith(p.inc); dedupeData(data, Math.max(Date.now(), newestStamp(data) + 1)); }
  else { const r = mergeData(data, p.inc); data = r.data; st = r.stats; }
  p.after?.();
  data.meta.lastImport = Date.now(); data.meta.lastImportFrom = p.label;
  saveData(data); render();
  toastUndo(`✅ Đã phục hồi (${mode === 'replace' ? 'thay thế' : 'gộp'}) từ ${p.label}${st ? `: +${st.added} mới, ${st.updated} cập nhật${st.dupes.total ? `, ${st.dupes.total} mục trùng đã thay thế` : ''}` : ''}.`, undoId);
}
/** So mốc sửa đổi của bản sao lưu với dữ liệu trên máy */
function backupAge(inc) {
  const li = newestStamp(data), bi = newestStamp(inc);
  const incMap = new Map([...inc.events, ...inc.notes, ...(inc.courses || [])].map((x) => [x.id, x.updatedAt || 0]));
  let newerLocal = 0;
  for (const x of [...data.events, ...data.notes, ...(data.courses || [])]) {
    const t = incMap.get(x.id); if ((x.updatedAt || 0) > (t ?? bi)) newerLocal++;
  }
  return { local: li, inc: bi, newerLocal, older: li > bi + 60000 && newerLocal > 0 };
}
const fmtStamp = (t) => (t ? new Date(t).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' }) : 'không rõ');
function syncRestoreMode() {
  const w = $('#rsOldWrap'); if (!w) return;
  w.hidden = !(state.restoreOlder && $('#rsForm').mode.value === 'replace');
  if (w.hidden) $('#rsOldOk').checked = false;
}
/** Nạp một hay nhiều file sao lưu cùng lúc: gộp các file với nhau trước (cũ → mới), bỏ trùng, rồi xem trước một lần */
async function restoreFiles(fileList, defaultMode) {
  const files = [...fileList].filter(Boolean); if (!files.length) return;
  if (files.length === 1) {
    const f = files[0]; if (f.size > 20 * 1024 * 1024) { toast('File quá lớn (>20MB).'); return; }
    return previewRestore({ label: 'file ' + f.name, text: await f.text(), defaultMode });
  }
  const items = []; const bad = [];
  for (const f of files) {
    if (f.size > 20 * 1024 * 1024) { bad.push(`${f.name} (quá lớn)`); continue; }
    try {
      const text = await openText(await f.text(), f.name); const inc = await parseIn(text);
      items.push({ name: f.name, inc, integ: (await verifyIntegrity(text)).status, at: newestStamp(inc) });
    } catch (e) { bad.push(`${f.name} (${e.message})`); }
  }
  if (!items.length) { toast('❌ Không đọc được file nào: ' + bad.join('; '), 6000); return; }
  items.sort((a, b) => a.at - b.at);
  let acc = items[0].inc; let dup = 0;
  for (const it of items.slice(1)) { const r = mergeData(acc, it.inc); acc = r.data; dup += r.stats.dupes.total; }
  const extra = `<div class="rs-files"><b>${items.length} file được gộp với nhau trước</b> (cũ → mới), mục trùng giữa các file chỉ giữ 1 bản mới nhất${dup ? ` (${dup} mục trùng đã bỏ)` : ''}:
    <ul>${items.map((it) => `<li>${esc(it.name)} · sửa lần cuối ${fmtStamp(it.at)} · ${it.inc.events.length} sự kiện · ${it.integ === 'ok' ? '✔ nguyên vẹn' : it.integ === 'mismatch' ? '⚠ không khớp mã kiểm tra' : 'không có mã kiểm tra'}</li>`).join('')}</ul>
    ${bad.length ? `<p class="warn small">Bỏ qua: ${esc(bad.join('; '))}</p>` : ''}</div>`;
  const integ = items.some((it) => it.integ === 'mismatch') ? 'mismatch' : items.every((it) => it.integ === 'ok') ? 'ok' : 'none';
  return previewRestore({ label: `${items.length} file sao lưu`, inc: acc, raw: { exportedAt: new Date(items.at(-1).at || Date.now()).toISOString(), appVersion: APP_VERSION, format: SCHEMA_VERSION }, integrity: integ, defaultMode: 'merge', extra });
}
/** Dọn mục trùng nội dung trong dữ liệu đang có */
async function cleanDuplicates() {
  const test = JSON.parse(JSON.stringify(data)); const st = dedupeData(test, Math.max(Date.now(), newestStamp(test) + 1));
  if (!st.total) { toast('✔ Không có dữ liệu trùng lặp.'); return; }
  const parts = [st.events && `${st.events} sự kiện`, st.courses && `${st.courses} học phần`, st.notes && `${st.notes} ghi chú`, st.categories && `${st.categories} nhóm`, st.dayoffs && `${st.dayoffs} ngày nghỉ`].filter(Boolean).join(', ');
  if (!confirm(`Tìm thấy ${parts} bị trùng nội dung (VD: ${st.samples.slice(0, 3).join('; ')}).\nMỗi nhóm trùng chỉ giữ 1 bản sửa sau cùng (gộp dấu "đã xong", ảnh, ghi chú). Dọn ngay?`)) return;
  const undoId = await snapshot('Trước khi dọn dữ liệu trùng', { manual: true });
  dedupeData(data, Math.max(Date.now(), newestStamp(data) + 1));
  persist();
  toastUndo(`🧹 Đã dọn ${parts} trùng lặp.`, undoId);
}
async function undoTo(id) {
  const s = id && await snapGet(id); if (!s) { toast('Không tìm thấy bản để hoàn tác.'); return; }
  await snapshot('Trước khi hoàn tác', { manual: true });
  replaceWith(await parseIn(s.json)); saveData(data); render();
  toast('↶ Đã hoàn tác về trạng thái trước đó.');
}
function toastUndo(msg, undoId) {
  const t = toastHost();
  t.innerHTML = ''; t.append(msg);
  if (undoId) {
    const b = document.createElement('button'); b.className = 'toast-btn'; b.textContent = 'Hoàn tác';
    b.onclick = () => { t.classList.remove('show'); undoTo(undoId); };
    t.append(b);
  }
  t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 9000);
}
function bindBackup() {
  $('#btnSnapNow').onclick = async () => { await snapshot('Tạo thủ công', { manual: true }); renderSnaps(); toast('📸 Đã tạo bản sao lưu trên máy.'); };
  $('#btnRestoreFile').onclick = () => $('#restoreFile').click();
  $('#restoreFile').onchange = async (e) => { const fs = [...e.target.files]; e.target.value = ''; await restoreFiles(fs, 'merge'); };
  $('#btnDedupe').onclick = () => cleanDuplicates();
  $('#rsForm').addEventListener('change', (e) => { if (e.target.name === 'mode') syncRestoreMode(); });
  $('#snapKeep').onchange = (e) => { settings.snapKeep = +e.target.value; saveSettings(settings); snapshot('Đổi số bản giữ lại'); };
  $('#snapAuto').onchange = (e) => { settings.autoSnap = e.target.checked; saveSettings(settings); };
  $('#snapList').addEventListener('click', async (e) => {
    const r = e.target.closest('[data-snap-restore]');
    if (r) { const s = await snapGet(r.dataset.snapRestore); if (s) previewRestore({ label: `bản sao lưu ${new Date(s.at).toLocaleString('vi-VN')}`, text: s.json, integrity: (await sha256(JSON.stringify((({ exportedAt, deviceId, ...b }) => b)(JSON.parse(s.json))))) === s.sha ? 'ok' : 'mismatch', defaultMode: 'replace' }); return; }
    const dl = e.target.closest('[data-snap-dl]');
    if (dl) {
      const s = await snapGet(dl.dataset.snapDl); if (!s) return;
      const blob = new Blob([s.json], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
      a.download = `lich-dc-saoluu-${new Date(s.at).toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`;
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      return;
    }
    const del = e.target.closest('[data-snap-del]');
    if (del && confirm('Xoá bản sao lưu này?')) { await snapDel(del.dataset.snapDel); renderSnaps(); }
  });
  $('#rsForm').addEventListener('submit', (e) => {
    e.preventDefault(); const mode = $('#rsForm').mode.value;
    if (mode === 'replace' && state.restoreOlder && !$('#rsOldOk')?.checked) { syncRestoreMode(); toast('⚠ Bản sao lưu cũ hơn dữ liệu trên máy: hãy chọn Gộp, hoặc đánh dấu xác nhận để thay thế.', 6000); return; }
    $('#restoreDialog').close(); doRestore(mode);
  });
  $('#restoreDialog').addEventListener('close', () => { if ($('#restoreDialog').returnValue !== 'ok') state.pendingRestore = null; });
}

// ---------- Kế hoạch buổi dạy: giữ nguyên các buổi đã qua ----------
function planSessions(c, keepPast = true) {
  if (c.fixed) { // lịch nhập từ file: giữ nguyên các buổi, không tự sinh
    const ev = data.events.filter((e) => e.teach?.courseId === c.id).sort((a, b) => a.date.localeCompare(b.date));
    return ev.map((e) => ({ id: e.id, date: e.date, from: e.teach.from, to: e.teach.to, n: e.teach.n, last: e.teach.last, past: true }));
  }
  const tk = todayKey();
  const past = keepPast ? data.events.filter((e) => e.teach?.courseId === c.id && e.date < tk).sort((a, b) => a.date.localeCompare(b.date)) : [];
  if (!past.length) return genSessions(c);
  const ps = past.map((e) => ({ id: e.id, date: e.date, from: e.teach.from, to: e.teach.to, n: e.teach.n, last: false, past: true }));
  const lastTo = Math.max(...ps.map((s) => s.to)), maxN = Math.max(...ps.map((s) => s.n));
  if (lastTo >= c.total) { ps.find((s) => s.to === lastTo).last = true; return ps; }
  const fut = genSessions({ ...c, startPeriod: lastTo + 1, firstPps: 0, startDate: addDays(ps.at(-1).date, 1) }).map((s) => ({ ...s, n: s.n + maxN }));
  return [...ps, ...fut];
}

// ---------- Đồng hồ logic: chống lệch giờ giữa các máy ----------
/** Mốc thời gian cho updatedAt/tombstone: không bao giờ nhỏ hơn mốc lớn nhất đã thấy (kể cả từ máy khác) */
function clk() {
  const t = Math.max(Date.now(), (data.meta.clock || 0) + 1);
  data.meta.clock = t;
  return t;
}

// ---------- Banner: cài app trên iPhone, nhắc sao lưu ----------
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
function renderBanner() {
  const el = $('#banner'); const now = Date.now(); const snooze = settings.bannerSnooze || {};
  let html = '';
  if (isIOS() && !isStandalone() && !(snooze.ios > now)) {
    html = `<div class="bn-txt"><b>Cài Calendar_TVT ra màn hình chính</b> để iPhone không tự xoá dữ liệu sau 7 ngày không mở.
      Trong Safari: bấm nút <b>Chia sẻ</b> <span aria-hidden="true">⬆︎</span> → <b>Thêm vào MH chính</b>.</div>
      <button class="btn small" data-bn="ios">Để sau</button>`;
  } else {
    const cs = cloud.cloudState(); const cloudOn = cloud.isConfigured(cs) && !!data.meta.lastCloudSync;
    const last = Math.max(data.meta.lastExport || 0, cloudOn ? data.meta.lastCloudSync : 0);
    const days = Math.floor((now - last) / 86400000);
    const userEvents = data.events.filter((e) => !String(e.id).startsWith('calendardc-')).length;
    if (userEvents >= 3 && days >= 7 && !(snooze.backup > now)) {
      html = `<div class="bn-txt"><b>${last ? `Đã ${days} ngày` : 'Chưa từng'} sao lưu ra ngoài máy.</b> Bản sao lưu tự động chỉ nằm trên máy này; hãy lưu một file lên Google Drive/OneDrive phòng khi hỏng hoặc mất máy.</div>
        <button class="btn small primary" data-bn="export">Xuất file ngay</button><button class="btn small" data-bn="backup">Để sau</button>`;
    }
  }
  el.innerHTML = html; el.hidden = !html;
}
function bindBanner() {
  $('#banner').addEventListener('click', (e) => {
    const b = e.target.closest('[data-bn]'); if (!b) return;
    const k = b.dataset.bn;
    if (k === 'export') { downloadJson(); setTimeout(renderBanner, 500); return; }
    settings.bannerSnooze = { ...(settings.bannerSnooze || {}), [k]: Date.now() + (k === 'ios' ? 7 : 3) * 86400000 };
    saveSettings(settings); renderBanner();
  });
}

// ---------- Gửi nhắc việc sang lịch điện thoại (.ics có báo thức) ----------
function openIcs() { $('#icsDialog').showModal(); icsPreview(); }
function icsOpts() {
  const f = $('#icsForm');
  return { scope: f.scope.value, onlyRemind: f.onlyRemind.checked, skipHist: f.skipHist.checked, defRemind: f.defRemind.value === '' ? null : +f.defRemind.value };
}
function icsPreview() {
  const ics = buildIcs(icsOpts());
  const n = (ics.match(/BEGIN:VEVENT/g) || []).length, a = (ics.match(/BEGIN:VALARM/g) || []).length;
  $('#icsInfo').textContent = `${n} lịch, ${a} có báo thức · ${fmtSize(ics.length)}`;
}
async function exportIcs() {
  const ics = buildIcs(icsOpts());
  const file = new File([ics], 'lich-dc.ics', { type: 'text/calendar' });
  if (matchMedia('(max-width: 767px)').matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Calendar_TVT' }); $('#icsDialog').close(); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = 'lich-dc.ics';
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  $('#icsDialog').close();
  toast('Đã xuất lich-dc.ics. Mở file để thêm vào Lịch của điện thoại/Google/Outlook.', 5000);
}

// ---------- Tóm tắt việc hằng ngày khi app đóng (Android, app đã cài) ----------
let remindT = null;
function scheduleReminderCache() { clearTimeout(remindT); remindT = setTimeout(writeReminderCache, 1500); }
async function writeReminderCache() {
  try {
    if (!('caches' in window)) return;
    const tk = todayKey(); const to = addDays(tk, 7);
    const list = occurrencesBetween(data.events.filter((e) => !['holiday', 'history'].includes(e.category)), tk, to)
      .map((o) => ({ k: o.key, t: o.ev.allDay || !o.ev.start ? '' : o.ev.start, title: (catById(o.ev.category).icon || '') + ' ' + o.ev.title, done: !!o.ev.done?.[o.key] }))
      .sort((a, b) => (a.k + a.t).localeCompare(b.k + b.t)).slice(0, 300);
    const c = await caches.open('cdc-reminders');
    await c.put('/__cdc_reminders.json', new Response(JSON.stringify({ at: Date.now(), list }), { headers: { 'Content-Type': 'application/json' } }));
  } catch { /* */ }
}
async function registerPeriodic() {
  try {
    const reg = await navigator.serviceWorker?.ready;
    if (!reg?.periodicSync) return false;
    const st = await navigator.permissions.query({ name: 'periodic-background-sync' });
    if (st.state !== 'granted') return false;
    await reg.periodicSync.register('cdc-daily', { minInterval: 12 * 3600 * 1000 });
    return true;
  } catch { return false; }
}

// ---------- Trợ năng ----------
function bindA11y() {
  // Enter / Space trên các mục có thể bấm (sự kiện trong lưới giờ, chip, ngày)
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const el = e.target.closest?.('[data-edit][tabindex], [data-day][role="button"], .tg-chip, .tg-ev, .ml-date, .cd');
    if (!el || el.tagName === 'BUTTON' || el.tagName === 'INPUT') return;
    if (e.key === 'Enter' && el === e.target && el.matches('[data-edit],[data-note]')) return; // đã có xử lý Enter riêng
    e.preventDefault(); el.click();
  });
}

// ---------- Nhập file .ics (Google Calendar, Outlook, GioDayPro…) ----------
/** Đọc .ics: trả về danh sách VEVENT {uid, start:{k,t}, end:{k,t}, allDay, summary, location, description, rrule} */
function parseIcsText(text) {
  const t = String(text).replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '');
  const un = (s) => s.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1').trim();
  const out = [];
  for (const blk of t.split('BEGIN:VEVENT').slice(1)) {
    const body = blk.split('END:VEVENT')[0].split(/BEGIN:VALARM[\s\S]*?END:VALARM/).join('');
    const get = (k) => { const m = body.match(new RegExp('^' + k + '((?:;[^:\\n]*)?):(.*)$', 'm')); return m ? { p: m[1], v: m[2] } : null; };
    const dt = (x) => {
      if (!x) return null;
      const m = x.v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?/); if (!m) return null;
      let [, y, mo, d, hh, mi, , z] = m;
      if (z && hh) { // giờ UTC → giờ Việt Nam
        const dd = new Date(Date.UTC(+y, +mo - 1, +d, +hh, +mi) + 7 * 3600000);
        [y, mo, d, hh, mi] = [dd.getUTCFullYear(), pad(dd.getUTCMonth() + 1), pad(dd.getUTCDate()), pad(dd.getUTCHours()), pad(dd.getUTCMinutes())];
      }
      return { k: `${y}-${mo}-${d}`, t: hh ? `${hh}:${mi}` : '' };
    };
    const s = dt(get('DTSTART')), e = dt(get('DTEND'));
    if (!s) continue;
    out.push({
      uid: get('UID')?.v.trim() || '', start: s, end: e, allDay: !s.t,
      summary: un(get('SUMMARY')?.v || '(không tên)'), location: un(get('LOCATION')?.v || ''),
      description: un(get('DESCRIPTION')?.v || ''), rrule: get('RRULE')?.v || '',
      alarm: (blk.match(/TRIGGER[^:]*:-?PT?(\d+)([MHD])/) || []).slice(1),
    });
  }
  return out;
}
const COURSE_COLORS = ['#3949ab', '#00897b', '#8e24aa', '#ef6c00', '#1e88e5', '#c2185b', '#43a047', '#6d4c41', '#5e35b1', '#00acc1', '#f4511e', '#7cb342'];
const shiftOf = (t) => (!t ? 'Sáng' : t < '12:00' ? 'Sáng' : t < '17:30' ? 'Chiều' : 'Tối');
const slugId = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
/** "04THA2 An toàn và bảo mật mạng (tiết 42-45)" → buổi dạy */
const TEACH_RE = /^(\S*\d\S*)\s+(.+?)\s*\(\s*tiết\s*(\d+)\s*[-–]\s*(\d+)\s*\)\s*(?:[_\-–]\s*(.*))?$/i;

/** Chuyển .ics thành dữ liệu nhập: buổi dạy → học phần (lịch cố định), sự kiện khác → nhóm Việc khác */
function icsToImport(text) {
  const vevents = parseIcsText(text);
  const t = Date.now();
  const groups = new Map(); const events = []; const remindOf = (a) => (a?.length ? +a[0] * ({ M: 1, H: 60, D: 1440 }[a[1]] || 1) : null);
  for (const v of vevents) {
    const m = v.summary.match(TEACH_RE);
    const lp = /–|\s-\s/.test(v.location) ? v.location.split(/\s*–\s*|\s+-\s+/).map((x) => x.trim()) : ['', v.location.trim()];
    const room = lp[0] || '', place = lp.slice(1).filter(Boolean).join(' ');
    if (m && v.start.t) {
      const [, cls, subject, from, to, tail] = m;
      const key = cls.toUpperCase() + '|' + subject.toLowerCase();
      if (!groups.has(key)) groups.set(key, { cls: cls.toUpperCase(), subject: subject.trim(), list: [] });
      groups.get(key).list.push({ v, from: +from, to: +to, room, place, tail: tail || '' });
      continue;
    }
    const l = solarToLunar(...parseKey(v.start.k).reverse());
    const freq = (v.rrule.match(/FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)/) || [])[1];
    events.push({
      id: 'ics-' + slugId(v.uid || v.summary + v.start.k), title: v.summary, date: v.start.k,
      endDate: v.allDay && v.end && dayNum(...parseKey(v.end.k)) - dayNum(...parseKey(v.start.k)) > 1 ? addDays(v.end.k, -1) : '',
      calType: 'solar', lunar: { d: l.day, m: l.month, y: l.year, leap: l.leap }, allDay: v.allDay, start: v.start.t, end: v.end?.t || '',
      repeat: { freq: freq ? freq.toLowerCase() : 'none', interval: +(v.rrule.match(/INTERVAL=(\d+)/) || [])[1] || 1, weekdays: [], until: '' },
      category: 'other', color: catById('other').color, remind: remindOf(v.alarm), location: v.location, note: v.description,
      countdown: false, done: {}, images: [], createdAt: t, updatedAt: t,
    });
  }
  const courses = []; const usedIds = new Set();
  for (const g of groups.values()) {
    g.list.sort((a, b) => (a.v.start.k + a.v.start.t).localeCompare(b.v.start.k + b.v.start.t) || a.from - b.from);
    const id = 'ics-' + slugId(g.cls + '-' + g.subject);
    const most = (arr) => { const c = new Map(); arr.forEach((x) => c.set(x, (c.get(x) || 0) + 1)); return [...c].sort((a, b) => b[1] - a[1])[0]?.[0] || ''; };
    const first = g.list[0], total = Math.max(...g.list.map((s) => s.to));
    const c = {
      id, subject: g.subject, creditsLabel: '', total, startPeriod: Math.min(...g.list.map((s) => s.from)), pps: most(g.list.map((s) => s.to - s.from + 1)) || 4, firstPps: 0,
      className: g.cls, place: most(g.list.map((s) => s.place)), homeroom: '', size: 0, teacher: data.teachInfo?.teacher || data.courses?.find((x) => x.teacher)?.teacher || '',
      room: most(g.list.map((s) => s.room)), semester: '', schoolYear: '', startDate: first.v.start.k,
      weekdays: [...new Set(g.list.map((s) => weekday(...parseKey(s.v.start.k))))].sort(),
      shift: shiftOf(most(g.list.map((s) => s.v.start.t))), start: most(g.list.map((s) => s.v.start.t)) || '07:00', end: most(g.list.map((s) => s.v.end?.t || '')) || '11:00',
      skipDates: [], skipHolidays: true, color: COURSE_COLORS[courses.length % COURSE_COLORS.length], note: 'Nhập từ file .ics', fixed: true, removedSessions: [], updatedAt: t,
    };
    courses.push(c);
    const localOf = (uidId, k, from) => data.events.find((e) => e.id === uidId) ||
      data.events.find((e) => e.teach && !e.teach.manual && e.teach.courseId === id && e.date === k && e.teach.from === from && !usedIds.has(e.id));
    g.list.forEach((s, i) => {
      const k = s.v.start.k; const l = solarToLunar(...parseKey(k).reverse());
      const last = s.to >= total;
      const uidId = s.v.uid ? (/@lichdc$/.test(s.v.uid) ? s.v.uid.replace(/@lichdc$/, '') : 'ics-' + slugId(s.v.uid)) : `${id}-s${i + 1}`;
      const loc = localOf(uidId, k, s.from); const evId = loc && !usedIds.has(loc.id) ? loc.id : usedIds.has(uidId) ? `${uidId}-${i + 1}` : uidId; usedIds.add(evId);
      const autoNote = [`Lớp ${g.cls}${s.place ? ' tại ' + s.place : ''}`, s.tail ? 'Ghi chú: ' + s.tail : '', s.v.description || '', last ? 'Kết thúc học phần' : ''].filter(Boolean).join('\n');
      const kept = loc?.teach?.keep;
      events.push({
        id: evId, title: `${g.subject}(${s.from}-${s.to})`, date: k, endDate: '', calType: 'solar', lunar: { d: l.day, m: l.month, y: l.year, leap: l.leap },
        allDay: false, start: s.v.start.t, end: s.v.end?.t || '', location: [s.room, s.place].filter(Boolean).join(' · '),
        note: kept ? kept.note : autoNote,
        color: c.color, category: 'teach', repeat: { freq: 'none', interval: 1, weekdays: [], until: '' }, remind: loc ? loc.remind ?? remindOf(s.v.alarm) : remindOf(s.v.alarm),
        countdown: false, done: loc?.done || {}, images: loc?.images || [], createdAt: loc?.createdAt || t, updatedAt: t,
        teach: { courseId: id, from: s.from, to: s.to, n: i + 1, last, ...(s.v.uid ? { uid: s.v.uid } : {}), ...(loc?.teach?.manual ? { manual: true } : {}), ...(kept ? { keep: { ...kept, location: [s.room, s.place].filter(Boolean).join(' · '), start: s.v.start.t, end: s.v.end?.t || '', allDay: false } } : {}) },
      });
    });
  }
  return { vevents: vevents.length, courses, events, json: JSON.stringify({ app: 'CalendarDC-Web', schema: 1, format: SCHEMA_VERSION, appVersion: APP_VERSION, exportedAt: new Date().toISOString(), events, notes: [], categories: [], courses, dayoffs: null, teachInfo: null, deleted: {} }) };
}
/** Học phần cũ cùng lớp + môn với học phần trong .ics: bỏ đi (lịch .ics thắng) */
function replaceSameCourses(incCourses) {
  const t = clk(); let n = 0;
  for (const ic of incCourses) {
    for (const c of [...(data.courses || [])]) {
      if (c.id === ic.id || c.className.toUpperCase() !== ic.className.toUpperCase() || c.subject.toLowerCase() !== ic.subject.toLowerCase()) continue;
      for (const e of data.events) if (e.teach?.courseId === c.id) data.deleted[e.id] = t;
      data.events = data.events.filter((e) => e.teach?.courseId !== c.id);
      data.courses = data.courses.filter((x) => x.id !== c.id); data.deleted[c.id] = t; n++;
    }
  }
  return n;
}
/** Buổi cũ của học phần .ics không còn trong file mới thì bỏ */
function pruneIcsSessions(incCourses, incEvents) {
  const ids = new Set(incEvents.map((e) => e.id)); const cids = new Set(incCourses.map((c) => c.id)); const t = clk();
  const gone = (e) => cids.has(e.teach?.courseId) && !ids.has(e.id) && !e.teach.manual; // buổi thêm tay được giữ
  for (const e of data.events) if (gone(e)) data.deleted[e.id] = t;
  data.events = data.events.filter((e) => !gone(e));
}
async function importIcsFile(file) {
  const text = await file.text();
  if (!/BEGIN:VCALENDAR/.test(text)) { toast('❌ File không phải lịch .ics.'); return; }
  const r = icsToImport(text);
  if (!r.events.length) { toast('File .ics không có sự kiện nào.'); return; }
  await previewRestore({ text: r.json, label: `file ${file.name}`, integrity: 'ics', defaultMode: 'merge' });
  const nT = r.events.filter((e) => e.teach).length;
  const same = r.courses.filter((ic) => (data.courses || []).some((c) => c.id !== ic.id && c.className.toUpperCase() === ic.className.toUpperCase() && c.subject.toLowerCase() === ic.subject.toLowerCase())).length;
  $('#rsInfo').insertAdjacentHTML('afterbegin', `<p class="ok">📥 Lịch .ics: ${r.vevents} mục → <b>${nT} buổi dạy</b> thuộc <b>${r.courses.length} học phần</b> (nhóm Giảng dạy), ${r.events.length - nT} sự kiện khác.${same ? ` ${same} học phần trùng lớp + môn đã có sẽ được thay bằng lịch trong file.` : ''} Nạp lại file này lần nữa sẽ cập nhật, không nhân đôi.</p>
    <p class="muted small">${r.courses.map((c) => `${esc(c.className)} · ${esc(c.subject)} (tiết ${c.startPeriod}–${c.total})`).join('<br>')}</p>`);
  if (state.pendingRestore) state.pendingRestore.after = () => { replaceSameCourses(r.courses); pruneIcsSessions(r.courses, r.events); };
}

// ---------- Xuất lịch dạy: .ics (định dạng GioDayPro) và .csv (mẫu nhập lịch dạy GioDayPro) ----------
/** Các buổi dạy cần xuất, theo bộ lọc Lớp/Môn đang chọn ở tab Giảng dạy */
function teachSessionsForExport() {
  const cls = $('#tClass')?.value || '', sub = $('#tSubject')?.value || '';
  return data.events.filter((e) => e.category === 'teach' && e.teach && !e.allDay && e.start).filter((e) => {
    const c = (data.courses || []).find((x) => x.id === e.teach.courseId);
    return (!cls || c?.className === cls) && (!sub || c?.subject === sub);
  }).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
}
/** Phòng + cơ sở của một buổi: ưu tiên địa điểm đã sửa trên buổi, sau đó tới học phần */
function sessionPlace(ev, c) {
  const parts = String(ev.location || '').split(/\s*·\s*/).map((x) => x.trim()).filter(Boolean);
  if (parts.length >= 2) return { room: parts[0], place: parts.slice(1).join(' ') };
  if (parts.length === 1) return parts[0] === c?.room ? { room: parts[0], place: c?.place || '' } : { room: c?.room || '', place: parts[0] };
  return { room: c?.room || '', place: c?.place || '' };
}
/** Ghi chú người dùng tự viết (bỏ các dòng ứng dụng tự sinh) */
function userNote(ev, c) {
  const auto = [`Lớp ${c?.className || ''}`, 'Kết thúc học phần'];
  return String(ev.note || '').split('\n').filter((l) => l.trim() && !auto.some((a) => l.startsWith(a))).map((l) => l.replace(/^Ghi chú:\s*/, '')).join('\n');
}
const fold74 = (l) => {
  const enc = new TextEncoder(); const out = []; let s = l;
  while (enc.encode(s).length > 74) { let i = Math.min(s.length, 74); while (enc.encode(s.slice(0, i)).length > 74) i--; out.push(s.slice(0, i)); s = ' ' + s.slice(i); }
  out.push(s); return out.join('\r\n');
};
/** .ics cùng định dạng GioDayPro: SUMMARY "Lớp Môn (tiết a-b)", LOCATION "Phòng – Cơ sở", UID giữ nguyên từ GioDayPro */
function buildTeachIcs(list) {
  const esc2 = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');
  const dt = (k, t) => k.replace(/-/g, '') + 'T' + t.replace(':', '') + '00';
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Calendar_TVT//GiangDay//VI', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:Lịch giảng dạy', 'X-WR-TIMEZONE:Asia/Ho_Chi_Minh',
    'BEGIN:VTIMEZONE', 'TZID:Asia/Ho_Chi_Minh', 'BEGIN:STANDARD', 'DTSTART:19700101T000000', 'TZOFFSETFROM:+0700', 'TZOFFSETTO:+0700', 'TZNAME:ICT', 'END:STANDARD', 'END:VTIMEZONE'];
  for (const ev of list) {
    const c = (data.courses || []).find((x) => x.id === ev.teach.courseId) || {};
    const { room, place } = sessionPlace(ev, c); const note = userNote(ev, c);
    const end = ev.end && ev.end > ev.start ? ev.end : ev.start;
    L.push('BEGIN:VEVENT', 'UID:' + (ev.teach.uid || ev.id + '@lichdc'), 'DTSTAMP:' + stamp,
      'DTSTART;TZID=Asia/Ho_Chi_Minh:' + dt(ev.date, ev.start), 'DTEND;TZID=Asia/Ho_Chi_Minh:' + dt(ev.date, end),
      'SUMMARY:' + esc2(`${c.className || ''} ${c.subject || ev.title} (tiết ${ev.teach.from}-${ev.teach.to})`.trim()),
      'LOCATION:' + esc2((room ? room + ' – ' : '') + place));
    if (note) L.push('DESCRIPTION:' + esc2(note));
    L.push('BEGIN:VALARM', 'TRIGGER:-PT' + (ev.remind ?? 60) + 'M', 'ACTION:DISPLAY', 'DESCRIPTION:Sắp đến giờ dạy', 'END:VALARM', 'END:VEVENT');
  }
  L.push('END:VCALENDAR');
  return L.map(fold74).join('\r\n') + '\r\n';
}
const GDP_COLS = ['Ngày dạy (dd/mm/yyyy)', 'Buổi (Sáng/Chiều)', 'Mã lớp', 'Học phần', 'Tiết từ', 'Tiết đến', 'Phòng', 'Địa điểm', 'Phương tiện (Tự túc/Xe trường)', 'Loại giờ (LT/TH/Tích hợp)', 'Tổng tiết HP', 'Ghi chú'];
/** Buổi theo giờ: Sáng / Chiều / Tối / Cả ngày (như GioDayPro) */
const gdpShift = (s, e) => (s < '12:00' && e > '14:00' ? 'Cả ngày' : s < '12:00' ? 'Sáng' : s < '17:30' ? 'Chiều' : 'Tối');
/** .csv theo đúng cột của "Mau_Nhap_LichDay_GioDayPro.xlsx" – GioDayPro › Nhập dữ liệu đọc được và tự bỏ qua buổi đã có.
 *  Ngày ghi dạng yyyy-mm-dd để Excel/GioDayPro không đọc nhầm ngày/tháng. */
function buildGdpCsv(list) {
  const q = (v) => { const s = String(v ?? ''); return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const rows = [GDP_COLS];
  for (const ev of list) {
    const c = (data.courses || []).find((x) => x.id === ev.teach.courseId) || {};
    const { room, place } = sessionPlace(ev, c);
    rows.push([ev.date, gdpShift(ev.start, ev.end || ev.start), c.className || '', c.subject || ev.title, ev.teach.from, ev.teach.to, room, place, 'Tự túc', '', '', userNote(ev, c).replace(/\n/g, ' · ')]);
  }
  return '\uFEFF' + rows.map((r) => r.map(q).join(',')).join('\r\n') + '\r\n';
}
async function saveTextFile(name, text, type, msg) {
  const file = new File([text], name, { type });
  if (matchMedia('(max-width: 767px)').matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast(msg, 6000);
}
function exportTeach(kind) {
  const list = teachSessionsForExport();
  if (!list.length) { toast('Chưa có buổi dạy nào để xuất.'); return; }
  const y = list[0].date.slice(0, 4), y2 = list[list.length - 1].date.slice(0, 4);
  const tag = y === y2 ? y : `${y}-${y2}`;
  if (kind === 'csv') saveTextFile(`GioDayPro_NhapLichDay_${tag}.csv`, buildGdpCsv(list), 'text/csv', `Đã xuất ${list.length} buổi. Trong GioDayPro: Nhập dữ liệu › kéo thả file .csv này (buổi đã có sẽ tự bỏ qua).`);
  else saveTextFile(`lich-giang-day-${tag}.ics`, buildTeachIcs(list), 'text/calendar', `Đã xuất ${list.length} buổi dạy ra .ics (định dạng GioDayPro, mở được bằng Google Calendar/Outlook/điện thoại).`);
}

// ---------- Bảo mật: khoá bằng mã PIN, mã hoá file sao lưu ----------
/** Hộp nhập mật khẩu (không dùng prompt() vì prompt hiện chữ rõ) */
function askPassword({ title, info = '', confirm2 = false, min = 6, numeric = false }) {
  return new Promise((resolve) => {
    const dlg = $('#pwDialog'), f = $('#pwForm');
    $('#pwTitle').textContent = title; $('#pwInfo').textContent = info; $('#pwMsg').textContent = '';
    f.pw1.value = ''; f.pw2.value = ''; $('#pw2Wrap').hidden = !confirm2;
    for (const i of [f.pw1, f.pw2]) { i.inputMode = numeric ? 'numeric' : 'text'; i.autocomplete = confirm2 ? 'new-password' : 'current-password'; }
    const done = (v) => { f.onsubmit = null; $('[data-pw-cancel]', f).onclick = null; dlg.onclose = null; if (dlg.open) dlg.close(); resolve(v); };
    f.onsubmit = (e) => {
      e.preventDefault();
      const a = f.pw1.value;
      if (a.length < min) { $('#pwMsg').textContent = `Cần ít nhất ${min} ký tự.`; return; }
      if (numeric && !/^\d+$/.test(a)) { $('#pwMsg').textContent = 'Mã PIN chỉ gồm chữ số.'; return; }
      if (confirm2 && a !== f.pw2.value) { $('#pwMsg').textContent = 'Hai lần nhập không khớp.'; return; }
      done(a);
    };
    $('[data-pw-cancel]', f).onclick = () => done(null);
    dlg.onclose = () => done(null);
    dlg.showModal(); f.pw1.focus();
  });
}
/** Mở file sao lưu: nếu đã mã hoá thì hỏi mật khẩu rồi giải mã (nhớ mật khẩu trong phiên để mở nhiều file) */
async function openText(text, name = 'file') {
  if (!sec.isEncrypted(text)) return text;
  if (!sec.cryptoOk()) throw new Error('Trình duyệt không hỗ trợ giải mã (cần HTTPS).');
  if (state.sessPw) { try { return await sec.decryptText(text, state.sessPw); } catch { /* thử hỏi lại */ } }
  for (let i = 0; i < 3; i++) {
    const pw = await askPassword({ title: '🔐 File sao lưu đã mã hoá', info: `Nhập mật khẩu đã đặt khi xuất ${name}.`, min: 1 });
    if (pw == null) throw new Error('Đã huỷ: chưa nhập mật khẩu giải mã.');
    try { const t = await sec.decryptText(text, pw); state.sessPw = pw; return t; } catch (e) { toast('❌ ' + e.message, 4000); }
  }
  throw new Error('Sai mật khẩu quá 3 lần.');
}
/** Nội dung file sao lưu để tải về/chia sẻ: mã hoá nếu đã bật */
async function backupText() {
  const t = await exportText();
  if (!settings.encryptBackup) return t;
  const pw = state.sessPw || await askPassword({ title: '🔐 Mật khẩu mã hoá file sao lưu', info: 'File chỉ mở được khi nhập đúng mật khẩu này. Quên mật khẩu là KHÔNG phục hồi được, hãy ghi lại ở nơi an toàn.', confirm2: true, min: 8 });
  if (pw == null) throw new Error('Đã huỷ xuất file.');
  state.sessPw = pw;
  return sec.encryptText(t, pw);
}
function isLocked() { return document.body.classList.contains('locked'); }
function lockApp() {
  if (!sec.lockInfo()) return;
  $$('dialog[open]').forEach((d) => { if (d.id !== 'pwDialog') d.close(); });
  document.body.classList.add('locked');
  $$('body > *:not(#lockScreen)').forEach((el) => { el.inert = true; });
  $('#lockScreen').hidden = false; $('#lockMsg').textContent = ''; $('#lockPin').value = '';
  setTimeout(() => $('#lockPin').focus(), 50);
}
function unlockApp() {
  document.body.classList.remove('locked');
  $$('body > *:not(#lockScreen)').forEach((el) => { el.inert = false; });
  $('#lockScreen').hidden = true; state.lastAct = Date.now();
}
/** Chặn ở màn hình khoá cho tới khi nhập đúng PIN */
function lockGate() {
  if (!sec.lockInfo()) return Promise.resolve();
  lockApp();
  return new Promise((res) => { state.onUnlock = res; });
}
function bindSecurity() {
  $('#lockForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pin = $('#lockPin').value;
    const r = await sec.verifyPin(pin);
    if (r.ok) { await cloud.ghUnlock(pin); unlockApp(); const f = state.onUnlock; state.onUnlock = null; f?.(); return; }
    $('#lockPin').value = '';
    $('#lockMsg').textContent = r.wait ? `Sai quá nhiều lần. Thử lại sau ${r.wait} giây.` : `Sai mã PIN. Còn ${r.left} lần trước khi bị khoá tạm.`;
  });
  $('#lockForgot').onclick = async () => {
    if (!confirm('Quên mã PIN: để bảo vệ dữ liệu, cách duy nhất là XOÁ mã PIN cùng TOÀN BỘ dữ liệu và bản sao lưu trên máy này.\n\nSau đó nạp lại từ file sao lưu hoặc Google Drive/OneDrive. Tiếp tục?')) return;
    if (!confirm('Xác nhận lần cuối: xoá hết dữ liệu trên máy này?')) return;
    try { localStorage.removeItem('cdc.data.v1'); } catch { /* */ }
    sec.clearPin();
    for (const n of ['cdc-handles', 'cdc-images', SNAP_DB]) try { indexedDB.deleteDatabase(n); } catch { /* */ }
    try { await caches.delete('cdc-reminders'); } catch { /* */ }
    location.reload();
  };
  $('#btnPinSet').onclick = async () => {
    if (!sec.cryptoOk()) { toast('Trình duyệt không hỗ trợ (cần mở qua https://).'); return; }
    if (sec.lockInfo()) {
      const old = await askPassword({ title: 'Nhập mã PIN hiện tại', min: 1, numeric: true }); if (old == null) return;
      const r = await sec.verifyPin(old); if (!r.ok) { toast(r.wait ? `Thử lại sau ${r.wait} giây.` : '❌ Sai mã PIN.'); return; }
    }
    const pin = await askPassword({ title: '🔒 Đặt mã PIN mới', info: 'Từ 4 đến 12 chữ số. Mở ứng dụng phải nhập mã này.', confirm2: true, min: 4, numeric: true });
    if (pin == null) return;
    if (pin.length > 12) { toast('Mã PIN tối đa 12 chữ số.'); return; }
    await sec.setPin(pin, +$('#autoLock').value || 0); await cloud.ghRewrap(pin); renderSecurity(); renderCloud();
    toast('🔒 Đã bật khoá bằng mã PIN.');
  };
  $('#btnPinOff').onclick = async () => {
    const old = await askPassword({ title: 'Nhập mã PIN để tắt khoá', min: 1, numeric: true }); if (old == null) return;
    const r = await sec.verifyPin(old); if (!r.ok) { toast(r.wait ? `Thử lại sau ${r.wait} giây.` : '❌ Sai mã PIN.'); return; }
    sec.clearPin(); await cloud.ghRewrap(''); renderSecurity(); renderCloud(); toast('Đã tắt khoá mã PIN.');
  };
  $('#btnLockNow').onclick = () => lockApp();
  $('#autoLock').onchange = (e) => { sec.setAutoLock(+e.target.value); };
  $('#optEncBackup').onchange = (e) => { settings.encryptBackup = e.target.checked; state.sessPw = null; saveSettings(settings); renderSecurity(); };
  // Tự khoá khi không dùng / khi chuyển sang ứng dụng khác quá lâu
  state.lastAct = Date.now();
  for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart']) document.addEventListener(ev, () => { state.lastAct = Date.now(); }, { passive: true });
  const tooLong = () => { const o = sec.lockInfo(); return o && o.autoMin > 0 && Date.now() - state.lastAct > o.autoMin * 60000; };
  setInterval(() => { if (!isLocked() && tooLong()) lockApp(); }, 15000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { state.sessPw = null; return; }
    if (!isLocked() && tooLong()) lockApp();
  });
}
function renderSecurity() {
  const o = sec.lockInfo();
  $('#btnPinSet').textContent = o ? '🔑 Đổi mã PIN' : '🔒 Đặt mã PIN khoá ứng dụng';
  $('#btnPinOff').hidden = !o; $('#btnLockNow').hidden = !o; $('#autoLockWrap').hidden = !o;
  if (o) $('#autoLock').value = String(o.autoMin ?? 5);
  $('#optEncBackup').checked = !!settings.encryptBackup;
  $('#secStatus').innerHTML = [
    o ? '🔒 <b>Đang bật khoá mã PIN</b>' : '🔓 Chưa đặt mã PIN',
    settings.encryptBackup ? '🔐 <b>File sao lưu tải về được mã hoá AES-256</b>' : 'File sao lưu tải về chưa mã hoá',
    location.protocol === 'https:' ? '✔ Kết nối HTTPS' : location.protocol === 'file:' ? 'Đang chạy từ file trên máy' : '⚠ Không phải HTTPS',
  ].join(' · ');
}
/** Không cho trang lạ nhúng ứng dụng (chống lừa bấm / giả mạo) khi chạy trên GitHub Pages */
function antiFrame() {
  try {
    if (window.top !== window.self && /\.github\.io$/i.test(location.hostname)) {
      document.documentElement.innerHTML = '<p style="font:16px sans-serif;padding:24px">Calendar_TVT không chạy trong khung của trang khác. <a href="' + location.href.replace(/"/g, '') + '" target="_top" rel="noopener">Mở trực tiếp</a>.</p>';
      throw new Error('framed');
    }
  } catch (e) { if (e.message === 'framed') throw e; }
}

// ---------- Lớp hiển thị: bật/tắt nhóm sự kiện cho đỡ rối mắt ----------
const LAYERS = [
  { id: 'mine', icon: '👤', name: 'Việc của tôi' },
  { id: 'teach', icon: '🎓', name: 'Giảng dạy' },
  { id: 'vn', icon: '🎉', name: 'Lễ, kỷ niệm VN' },
  { id: 'lunar', icon: '🌙', name: 'Lễ tết âm lịch' },
  { id: 'hist', icon: '📜', name: 'Sự kiện lịch sử' },
  { id: 'intl', icon: '🌍', name: 'Ngày quốc tế' },
  { id: 'builtin', icon: '🏮', name: 'Ngày lễ trên lịch' },
];
const LAYER_PRESETS = [
  { id: 'all', name: 'Tất cả', hide: [] },
  { id: 'clean', name: 'Gọn mắt', hide: ['intl', 'hist'] },
  { id: 'mine', name: 'Chỉ việc của tôi', hide: ['vn', 'lunar', 'hist', 'intl', 'builtin'] },
  { id: 'teach', name: 'Chỉ giảng dạy', hide: ['mine', 'vn', 'lunar', 'hist', 'intl', 'builtin'] },
];
const LAYER_ORDER = { teach: 0, mine: 1, lunar: 2, vn: 3, hist: 4, intl: 5 };
const INTL_RE = /quốc\s*tế|thế\s*giới|liên\s*hợp\s*quốc|toàn\s*cầu|châu\s*(phi|á|âu|mỹ)|international|world/i;
const layerCache = new WeakMap();
function layerOf(ev) {
  let l = layerCache.get(ev);
  if (l && l.t === ev.title + ev.category + ev.calType) return l.v;
  let v = 'mine';
  if (ev.category === 'teach') v = 'teach';
  else if (ev.category === 'holiday' || ev.category === 'history') {
    v = INTL_RE.test(ev.title) ? 'intl' : ev.calType === 'lunar' ? 'lunar' : ev.category === 'history' ? 'hist' : 'vn';
  }
  layerCache.set(ev, { t: ev.title + ev.category + ev.calType, v });
  return v;
}
let hiddenLayers = new Set(Array.isArray(settings.hiddenLayers) ? settings.hiddenLayers : ['intl']);
let hiddenCats = new Set(Array.isArray(settings.hiddenCats) ? settings.hiddenCats : []);
const layerVisible = (ev) => !hiddenLayers.has(layerOf(ev)) && !hiddenCats.has(ev.category);
function setHiddenCats(list) {
  hiddenCats = new Set(list);
  settings.hiddenCats = [...hiddenCats]; saveSettings(settings);
  render(); renderHiddenCatsNote();
}
function renderHiddenCatsNote() {
  const el = $('#hiddenCatsNote'); if (!el) return;
  const names = [...hiddenCats].map((id) => (data.categories || []).find((c) => c.id === id)).filter(Boolean);
  el.hidden = !names.length || $('#layerBar').hidden;
  el.innerHTML = names.length ? `👁 Đang ẩn nhóm: ${names.map((c) => esc(catLabel(c))).join(', ')} · <a href="#" data-show-cats>Hiện lại</a>` : '';
}
function setHiddenLayers(list) {
  hiddenLayers = new Set(list);
  settings.hiddenLayers = [...hiddenLayers]; saveSettings(settings);
  render();
}
function renderLayerBar() {
  const counts = {};
  for (const ev of data.events) { const l = layerOf(ev); counts[l] = (counts[l] || 0) + 1; }
  const cur = LAYER_PRESETS.find((p) => p.hide.length === hiddenLayers.size && p.hide.every((h) => hiddenLayers.has(h)));
  $('#layerBar').innerHTML = `
    <div class="lb-chips" role="group" aria-label="Bật tắt nhóm sự kiện">
      ${LAYERS.filter((l) => l.id === 'builtin' || counts[l.id]).map((l) => `<button type="button" class="lb-chip${hiddenLayers.has(l.id) ? '' : ' on'}" data-layer="${l.id}" aria-pressed="${!hiddenLayers.has(l.id)}" title="${hiddenLayers.has(l.id) ? 'Đang ẩn — bấm để hiện' : 'Đang hiện — bấm để ẩn'}">
        <span class="lb-ico" aria-hidden="true">${l.icon}</span><span>${l.name}</span>${counts[l.id] ? `<small>${counts[l.id]}</small>` : ''}</button>`).join('')}
    </div>
    <div class="lb-presets" role="group" aria-label="Mẫu hiển thị nhanh">
      ${LAYER_PRESETS.map((p) => `<button type="button" class="lb-preset${cur?.id === p.id ? ' on' : ''}" data-preset="${p.id}">${p.name}</button>`).join('')}
    </div>`;
}
function bindLayerBar() {
  $('#layerBar').addEventListener('click', (e) => {
    const c = e.target.closest('[data-layer]');
    if (c) { const s = new Set(hiddenLayers); s.has(c.dataset.layer) ? s.delete(c.dataset.layer) : s.add(c.dataset.layer); setHiddenLayers([...s]); return; }
    const p = e.target.closest('[data-preset]');
    if (p) setHiddenLayers(LAYER_PRESETS.find((x) => x.id === p.dataset.preset).hide);
  });
  document.addEventListener('click', (e) => { if (e.target.closest('[data-layers-all]')) setHiddenLayers([]); });
  document.addEventListener('click', (e) => { if (e.target.closest('[data-show-cats]')) { e.preventDefault(); setHiddenCats([]); } });
  renderHiddenCatsNote();
}

// ---------- Sự kiện giao diện ----------
function shiftMonth(delta) {
  if (DAY_VIEWS[state.view]) { shiftDays(delta * DAY_VIEWS[state.view]); return; }
  if (state.view === 'list') return;
  if (state.view === 'year') state.y += delta;
  else { state.m += delta; if (state.m < 1) { state.m = 12; state.y--; } if (state.m > 12) { state.m = 1; state.y++; } }
  render();
}

function selectDay(k) {
  const [y, m] = parseKey(k);
  state.selected = k;
  if (y !== state.y || m !== state.m) { state.y = y; state.m = m; }
  if (DAY_VIEWS[state.view] || state.view === 'mlist') { state.mlistScroll = true; render(); return; }
  if (state.view !== 'month') setView('month'); else render();
}

function bind() {
  $('#btnPrev').onclick = () => shiftMonth(-1);
  $('#btnNext').onclick = () => shiftMonth(1);
  $('#btnTitle').onclick = () => (['month', 'year'].includes(state.view) ? setView(state.view === 'year' ? 'month' : 'year') : openGoto());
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
    else if (go === 'cats') openCats();
    else if (go === 'plans') openPlans();
    else if (go === 'report') openReport();
    else if (go === 'offs') openDayoffs();
    else if (go === 'goto') openGoto();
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
  $('#cloudGhRepo').onchange = (e) => { const v = e.target.value.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$|\/+$/g, ''); cloud.updateCloud({ githubRepo: v, githubSha: '' }); renderSync(); renderSyncBadge(); };
  $('#cloudGhSave').onclick = async () => {
    const tok = $('#cloudGhToken').value.trim(); const repo = cloud.cloudState().githubRepo;
    if (!tok) { toast('Hãy dán token GitHub vào ô.'); return; }
    let pin = '';
    if (cloud.ghCanRemember()) {
      pin = await askPassword({ title: '🔒 Nhập mã PIN', info: 'Dùng mã PIN của app để mã hoá token trên máy này.', min: 1, numeric: true }); if (pin == null) return;
      const r = await sec.verifyPin(pin); if (!r.ok) { toast(r.wait ? `Thử lại sau ${r.wait} giây.` : '❌ Sai mã PIN.'); return; }
    }
    try {
      const info = await cloud.ghSetToken(tok, repo, pin);
      $('#cloudGhToken').value = '';
      renderSync(); renderSyncBadge();
      if (!info.private) toast('⚠ Repo ' + info.repo + ' đang CÔNG KHAI: ai cũng đọc được lịch của bạn. Hãy chuyển repo sang Private.', 9000);
      else if (!info.canWrite) toast('⚠ Token chỉ có quyền đọc. Cần quyền Contents: Read and write.', 8000);
      else { toast('✅ Đã kết nối GitHub ' + info.repo + '. Đang đồng bộ…'); cloudSync(); }
    } catch (e) { toast('❌ ' + e.message, 6000); }
  };
  const cloudErr = (e) => { if (e.needLogin && cloud.cloudState().provider === 'github') { renderSync(); toast('🔑 ' + e.message, 6000); } else if (e.needLogin) cloud.signIn().catch((x) => toast('❌ ' + x.message)); else toast('❌ ' + e.message, 5000); };
  $('#cloudPush').onclick = async () => {
    if (!confirm('Ghi đè file trên đám mây bằng dữ liệu của máy này?')) return;
    setSyncBusy(true);
    try { await cloud.upload(await exportText(), { force: true }); data.meta.lastCloudSync = data.meta.lastExport = Date.now(); saveData(data); renderSync(); toast('✅ Đã tải lên đám mây.'); }
    catch (e) { cloudErr(e); } finally { setSyncBusy(false); renderSyncBadge(); }
  };
  $('#cloudPull').onclick = async () => {
    if (!confirm('Thay toàn bộ dữ liệu máy này bằng file trên đám mây?')) return;
    setSyncBusy(true);
    try {
      const r = await cloud.download();
      if (!r) { toast('Chưa có file trên đám mây.'); return; }
      const inc = await parseIn(r.text);
      const undoId = await snapshot('Trước khi nạp từ đám mây', { manual: true });
      replaceWith(inc);
      data.meta.lastCloudSync = Date.now(); saveData(data); render(); toastUndo(`✅ Đã nạp ${inc.events.length} sự kiện.`, undoId);
    } catch (e) { cloudErr(e); } finally { setSyncBusy(false); renderSyncBadge(); }
  };

  $('#tabs').onclick = (e) => { const b = e.target.closest('button[data-view]'); if (b) setView(b.dataset.view); };
  // Nút mở nhanh (thanh tab trên PC, trang Giảng dạy, Đồng bộ): lịch tự sinh, báo cáo, nhóm
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-open]'); if (!b) return;
    const o = b.dataset.open;
    if (o === 'plans') openPlans(); else if (o === 'report') openReport(); else if (o === 'cats') openCats();
  });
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
    const oa = e.target.closest('[data-occ-act]');
    if (oa) { occAction(oa.dataset.occAct, oa.dataset.occId, oa.dataset.occK); return; }
    const add = e.target.closest('[data-add]');
    if (add) { openEvent(null, add.dataset.add); return; }
    const vimg = e.target.closest('[data-view-img]');
    if (vimg) { viewImage(vimg.dataset.viewImg, vimg.dataset.ev); return; }
    const edit = e.target.closest('[data-edit]');
    if (edit) { if ($('#searchDialog').open) $('#searchDialog').close(); openEvent(edit.dataset.edit, edit.dataset.occ); return; }
    const note = e.target.closest('[data-note]');
    if (note) { if ($('#searchDialog').open) $('#searchDialog').close(); openNote(note.dataset.note); return; }
    const hm = e.target.closest('[data-month]');
    if (hm) { state.m = +hm.dataset.month; setView('month'); return; }
    if (cell && cell.closest('#monthHead')) { selectDay(cell.dataset.k); return; }
    if (cell && (cell.closest('#monthGrid') || cell.closest('#yearGrid'))) {
      if (cell.dataset.k === state.selected && cell.closest('#monthGrid') && window.matchMedia('(min-width: 900px)').matches && !settings.readonly) openEvent(null, cell.dataset.k);
      else selectDay(cell.dataset.k);
      if (window.matchMedia('(max-width: 899px)').matches && cell.closest('#monthGrid')) $('#dayPanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('[data-edit],[data-note]')) { e.preventDefault(); e.target.click(); return; } // chặn Enter lan sang nút trong hộp thoại vừa mở
    if (document.querySelector('dialog[open]') || e.target.matches('input,textarea,select')) return;
    if (e.key === 'ArrowLeft') shiftMonth(-1);
    if (e.key === 'ArrowRight') shiftMonth(1);
    if (e.key === 'n' && !settings.readonly) openEvent(null, state.selected);
  });

  $$('dialog [data-close]').forEach((b) => (b.onclick = () => b.closest('dialog').close()));
  $$('dialog').forEach((d) => d.addEventListener('click', (e) => { if (e.target === d) d.close(); }));

  const f = $('#evForm');
  ['freq', 'allDay', 'date'].forEach((n) => f[n].addEventListener('change', syncEvForm));
  f.calType.addEventListener('change', () => {
    if (f.calType.value === 'lunar') {
      if (f.freq.value === 'none') f.freq.value = 'yearly';
      // Chuyển sang Âm lịch: ngày/tháng đang ghi được hiểu là NGÀY ÂM (VD giỗ 22/5 âm), rồi tự quy ra dương
      if (f.date.value) {
        const [y, m, d] = parseKey(f.date.value);
        const r = lunarToSolar(d, m, y, 0) || (d === 30 ? lunarToSolar(29, m, y, 0) : null);
        if (r) { state.evAltSolar = f.date.value; f.date.value = keyOf(r[2], r[1], r[0]); }
      }
    }
    syncEvForm();
  });
  $('#evLunarHint').addEventListener('click', (e) => {
    if (!e.target.closest('[data-lunar-alt]') || !state.evAltSolar) return;
    f.date.value = state.evAltSolar; state.evAltSolar = null; syncEvForm();
  });
  f.category.addEventListener('change', () => { f.color.value = catById(f.category.value).color; });
  f.addEventListener('submit', (e) => { e.preventDefault(); if (settings.readonly) return; saveEventFromForm(); $('#evDialog').close(); });
  $('#evDelete').onclick = () => {
    const dev = data.events.find((x) => x.id === state.editingId);
    if (dev?.teach) { if (deleteTeachSession(dev)) $('#evDialog').close(); return; }
    if (dev?.plan) { if (deletePlanSession(dev)) $('#evDialog').close(); return; }
    if (state.editingId && confirm('Xoá sự kiện này (tất cả các lần lặp)?')) { deleteEvent(state.editingId); $('#evDialog').close(); }
  };

  $('#btnAddNote').onclick = () => openNote();
  $('#noteForm').addEventListener('submit', (e) => { e.preventDefault(); if (settings.readonly) return; saveNoteFromForm(); $('#noteDialog').close(); });
  $('#noteDelete').onclick = () => {
    if (state.editingNoteId && confirm('Xoá ghi chú này?')) {
      data.notes = data.notes.filter((n) => n.id !== state.editingNoteId);
      data.deleted[state.editingNoteId] = clk(); persist(); $('#noteDialog').close();
    }
  };

  $('#agendaRange').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    state.agendaRange = b.dataset.r; $$('#agendaRange button').forEach((x) => x.classList.toggle('active', x === b)); renderAgenda();
  };
  $('#agendaHideDone').onchange = renderAgenda;
  $('#agendaCat').onchange = renderAgenda;
  $('#agendaChips').addEventListener('click', (e) => { const b = e.target.closest('[data-chip]'); if (!b) return; $('#agendaCat').value = b.dataset.chip; renderAgenda(); });
  $('#btnOffs').onclick = openDayoffs;
  bindDayoffs();
  $('#agendaCal').onchange = renderAgenda;
  $('#btnLegacy').onclick = importLegacy;
  ['evLD', 'evLM', 'evLY', 'evLLeap'].forEach((id) => $('#' + id).addEventListener('input', lunarInputToSolar));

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
  const cvT = () => {
    const ly = +$('#cvTY').value; if (!ly || ly < 1901 || ly > 2198) return;
    const rows = [];
    for (let m = 1; m <= 12; m++) {
      for (const leap of [0, 1]) {
        const s = lunarToSolar(1, m, ly, leap); if (!s) continue;
        const len = lunarMonthLength(s[0], s[1], s[2]);
        rows.push(`<tr${leap ? ' class="leap"' : ''}><td>Tháng ${m}${leap ? ' nhuận' : ''}${m === 1 ? ' (Giêng)' : m === 12 ? ' (Chạp)' : ''}</td><td>${canChiMonth(m, ly)}</td><td><button class="btn small" data-cvk="${keyOf(s[2], s[1], s[0])}">${pad(s[0])}/${pad(s[1])}/${s[2]}</button></td><td>${len === 30 ? 'Đủ (30)' : 'Thiếu (29)'}</td></tr>`);
      }
    }
    $('#cvTable').innerHTML = `<thead><tr><th>Tháng âm</th><th>Can chi</th><th>Mùng 1 (dương lịch)</th><th>Số ngày</th></tr></thead><tbody>${rows.join('')}</tbody>`;
  };
  $('#cvTY').value = solarToLunar(t.getDate(), t.getMonth() + 1, t.getFullYear()).year;
  $('#cvTY').oninput = cvT;
  $('#cvTable').addEventListener('click', (e) => { const b = e.target.closest('[data-cvk]'); if (b) selectDay(b.dataset.cvk); });
  cvS(); cvL(); cvT();

  // Đồng bộ
  $('#btnDownload').onclick = downloadJson;
  $('#btnShare').onclick = shareJson;
  $('#btnSaveAs').onclick = saveAs;
  $('#btnSaveLinked').onclick = () => saveLinked();
  $('#btnImport').onclick = pickImport;
  $('#btnReloadLinked').onclick = reloadLinked;
  $('#fileInput').onchange = (e) => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length > 1) restoreFiles(fs, 'merge'); else importFile(fs[0]); };
  $('#importMode').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    state.importMode = b.dataset.m; $$('#importMode button').forEach((x) => x.classList.toggle('active', x === b)); renderSync();
  };
  $('#autoSave').onchange = (e) => { settings.autoSave = e.target.checked; saveSettings(settings); if (settings.autoSave) saveLinked(); };
  $('#btnIcs').onclick = openIcs;
  $('#btnIcsImport').onclick = () => $('#icsImportFile').click();
  $('#btnTeachIcs').onclick = () => $('#icsImportFile').click();
  $('#btnTeachIcsOut').onclick = () => exportTeach('ics');
  $('#btnTeachCsvOut').onclick = () => exportTeach('csv');
  $('#icsImportFile').onchange = async (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) await importIcsFile(f); };
  $('#icsForm').addEventListener('change', icsPreview);
  $('#icsForm').addEventListener('submit', (e) => { e.preventDefault(); exportIcs(); });
  bindBanner(); bindA11y(); bindLayerBar();
  $('#btnNotify').onclick = async () => {
    if (!('Notification' in window)) { toast('Trình duyệt này không hỗ trợ thông báo. Trên iPhone hãy cài ứng dụng ra màn hình chính trước.'); return; }
    const p = await Notification.requestPermission();
    if (p !== 'granted') { toast('Thông báo bị từ chối.'); return; }
    const daily = await registerPeriodic();
    toast(daily ? 'Đã bật thông báo: nhắc đúng giờ khi app mở, và tóm tắt việc trong ngày cả khi app đóng.' : 'Đã bật thông báo (nhắc khi app đang mở). Để nhắc cả khi tắt app, dùng "Gửi nhắc việc sang lịch điện thoại".', 6000);
  };
  $('#btnClear').onclick = async () => {
    if (!confirm('Xoá TOÀN BỘ sự kiện, ghi chú và học phần trên thiết bị này? (Có bản sao lưu tự động để hoàn tác)')) return;
    const undoId = await snapshot('Trước khi xoá toàn bộ', { manual: true });
    data = ensureCategories({ events: [], notes: [], courses: [], deleted: {}, categories: data.categories, dayoffs: data.dayoffs, teachInfo: data.teachInfo, meta: { deviceId: data.meta.deviceId } }); saveData(data); render(); toastUndo('Đã xoá dữ liệu.', undoId);
  };
  $('#optMondayFirst').onchange = (e) => { settings.mondayFirst = e.target.checked; saveSettings(settings); };
  $('#optHolidays').onchange = (e) => { settings.holidays = e.target.checked; saveSettings(settings); };
  $('#optReadonly').onchange = (e) => { settings.readonly = e.target.checked; saveSettings(settings); setView(state.view); };

  // Tìm kiếm
  $('#btnSearch').onclick = () => { const v = $('#searchCat').value; $('#searchCat').innerHTML = catOptions(v, 'Mọi nhóm'); $('#searchDialog').showModal(); runSearch(); $('#searchInput').focus(); };
  $('#searchInput').oninput = runSearch;
  ['searchCat', 'searchCal', 'searchWhen'].forEach((id) => ($('#' + id).onchange = runSearch));
  $('#btnSearchMove').onclick = () => {
    const to = $('#searchMoveCat').value; const all = [...new Map((state.searchRows || []).map((r) => [r.ev.id, r.ev])).values()];
    const ok = all.filter((e) => !e.teach && !e.plan && e.category !== to); const skip = all.filter((e) => e.teach || e.plan).length;
    if (!ok.length) { toast(skip ? 'Các kết quả là buổi dạy / lịch tự sinh: đổi nhóm trong học phần hoặc lịch tự sinh.' : 'Các kết quả đã thuộc nhóm này.'); return; }
    if (!confirm(`Gán ${ok.length} sự kiện vào nhóm "${catById(to).name}"?${skip ? `\n(Bỏ qua ${skip} buổi dạy / lịch tự sinh.)` : ''}`)) return;
    const n = moveCategory(null, to, { ids: new Set(ok.map((e) => e.id)) });
    persist(); runSearch(); toast(`🏷 Đã gán ${n} sự kiện vào nhóm "${catById(to).name}".`);
  };
  $('#btnSearchPrint').onclick = printSearch;
  $('#btnSearchImg').onclick = exportSearchImage;
  // ảnh
  $('#evImgPick').onclick = () => $('#evImgFile').click();
  $('#evImgCam').onclick = () => $('#evImgCamFile').click();
  ['evImgFile', 'evImgCamFile'].forEach((id) => ($('#' + id).onchange = async (e) => { await addImages(e.target.files); e.target.value = ''; }));
  $('#evImages').addEventListener('click', (e) => {
    const del = e.target.closest('[data-img-del]');
    if (del) { state.editImages = state.editImages.filter((im) => im.id !== del.dataset.imgDel); renderEvImages(); }
  });
  $('#btnEvCats').onclick = openCats;
  $('#btnCats').onclick = openCats;
  bindCats(); bindPlans(); bindReport();
  bindStats();
  bindTeach();
  bindViews();
  bindBackup();
  $('#btnAbout').onclick = () => setView('about');

  // Kéo thả file JSON vào cửa sổ (PC)
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => { e.preventDefault(); const file = e.dataTransfer.files?.[0]; if (file) importFile(file); });

  // Cài đặt PWA
  let deferred;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; $('#btnInstall').hidden = false; });
  $('#btnInstall').onclick = async () => { if (!deferred) return; deferred.prompt(); await deferred.userChoice; deferred = null; $('#btnInstall').hidden = true; };

  // Mở file .json từ hệ điều hành (PWA đã cài trên PC: "Mở bằng Calendar_TVT")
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
  antiFrame();
  bind(); bindSecurity();
  await lockGate();
  try { const better = await loadDataAsync(data); if (better) data = better; } catch { /* */ }
  data.courses = data.courses || [];
  const auth = await cloud.handleRedirect();
  try { state.fileHandle = (await idbGet('fileHandle')) || null; } catch { /* */ }
  let v = 'month';
  try { v = sessionStorage.getItem('cdc.view') || 'month'; } catch { /* */ }
  const hashView = location.hash.slice(1);
  if (['month', 'agenda', 'year', 'notes', 'convert', 'sync', 'stats', 'teach', 'bloc', 'day', 'days3', 'week', 'mlist', 'list', 'about'].includes(hashView)) v = hashView;
  setView(v);
  renderSyncBadge();
  setTimeout(() => gcImages().catch(() => {}), 4000);
  try { navigator.storage?.persist?.(); } catch { /* */ }
  if (auth && !auth.ok) toast('❌ ' + auth.error, 6000);
  if (auth?.ok) { toast('Đã đăng nhập ' + PROVIDER_NAME[cloud.cloudState().provider]); if (auth.resumeSync) cloudSync(); }
  else if (cloud.cloudState().autoSyncOnOpen && cloud.isConfigured() && cloud.isSignedIn() && navigator.onLine) cloudSync({ quiet: true });
  checkReminders();
  setInterval(checkReminders, 30000);
  setTimeout(() => autoDailySnapshot(), 2500);
  renderBanner(); scheduleReminderCache();
  if (settings.lastSeenVersion !== APP_VERSION) {
    const first = !settings.lastSeenVersion; settings.lastSeenVersion = APP_VERSION; saveSettings(settings);
    if (!first) setTimeout(() => toast(`🆕 Đã cập nhật lên v${APP_VERSION}. Xem menu → Lịch sử nâng cấp.`, 6000), 1500);
  }
  // Tự cập nhật ngày khi qua nửa đêm
  let lastDay = todayKey();
  setInterval(() => { if (todayKey() !== lastDay) { lastDay = todayKey(); render(); } }, 60000);
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    // Có bản mới: service worker mới tiếp quản thì tự tải lại trang một lần để chạy bản mới ngay
    const hadCtrl = !!navigator.serviceWorker.controller; let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadCtrl || reloaded) return; reloaded = true;
      location.reload();
    });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
      reg.update().catch(() => {});
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
    }).catch(() => { /* */ });
  }
}

init();
