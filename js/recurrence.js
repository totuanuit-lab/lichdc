// Tính sự kiện lặp lại (dương lịch & âm lịch)
import { solarToLunar, lunarMonthLength } from './lunar.js';

export const pad = (n) => String(n).padStart(2, '0');
export const keyOf = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
export const parseKey = (k) => k.split('-').map(Number); // [y,m,d]
export const dayNum = (y, m, d) => Math.floor(Date.UTC(y, m - 1, d) / 86400000);
export const fromDayNum = (n) => { const t = new Date(n * 86400000); return [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()]; };
export const weekday = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();

/** Sự kiện có diễn ra vào ngày y-m-d không? */
export function occursOn(ev, y, m, d) {
  const k = keyOf(y, m, d);
  if (k < ev.date) return false;
  const r = ev.repeat || { freq: 'none' };
  if (r.until && k > r.until) return false;
  const [sy, sm, sd] = parseKey(ev.date);
  const interval = Math.max(1, r.interval || 1);

  switch (r.freq) {
    case 'none':
      return k === ev.date || (ev.endDate && ev.endDate > ev.date && k <= ev.endDate);
    case 'daily':
      return (dayNum(y, m, d) - dayNum(sy, sm, sd)) % interval === 0;
    case 'weekly': {
      const days = r.weekdays && r.weekdays.length ? r.weekdays : [weekday(sy, sm, sd)];
      if (!days.includes(weekday(y, m, d))) return false;
      const startWeek = Math.floor((dayNum(sy, sm, sd) - weekday(sy, sm, sd)) / 7);
      const curWeek = Math.floor((dayNum(y, m, d) - weekday(y, m, d)) / 7);
      return (curWeek - startWeek) % interval === 0;
    }
    case 'monthly':
      if (ev.calType === 'lunar') {
        const l = solarToLunar(d, m, y);
        const target = ev.lunar?.d || solarToLunar(sd, sm, sy).day;
        if (!lunarDayMatch(l, target, d, m, y)) return false;
        if (interval === 1) return true;
        const s = solarToLunar(sd, sm, sy);
        const diff = Math.round((l.jd - l.day - (s.jd - s.day)) / 29.53);
        return diff % interval === 0;
      } else {
        // ngày 29/30/31 ở tháng ngắn hơn → ngày cuối tháng
        if (d !== Math.min(sd, new Date(Date.UTC(y, m, 0)).getUTCDate())) return false;
        return ((y - sy) * 12 + (m - sm)) % interval === 0;
      }
    case 'yearly':
      if (r.nth) { // thứ n trong tháng, VD Thứ Năm tuần thứ 4 của tháng 4
        if (m !== r.nth.month || weekday(y, m, d) !== r.nth.weekday || Math.ceil(d / 7) !== r.nth.week) return false;
        return (y - sy) % interval === 0;
      }
      if (ev.calType === 'lunar') {
        const l = solarToLunar(d, m, y);
        const s = solarToLunar(sd, sm, sy);
        const tm = ev.lunar?.m || s.month, td = ev.lunar?.d || s.day;
        if (l.leap || l.month !== tm) return false;
        if (!lunarDayMatch(l, td, d, m, y)) return false;
        return (l.year - s.year) % interval === 0;
      } else {
        // 29/2 → 28/2 ở năm không nhuận
        if (m !== sm || d !== Math.min(sd, new Date(Date.UTC(y, m, 0)).getUTCDate())) return false;
        return (y - sy) % interval === 0;
      }
    default:
      return k === ev.date;
  }
}

// Ngày 30 âm: nếu tháng chỉ có 29 ngày thì rơi vào ngày 29
function lunarDayMatch(l, target, d, m, y) {
  if (l.day === target) return true;
  if (target === 30 && l.day === 29 && lunarMonthLength(d, m, y) === 29) return true;
  return false;
}

/** Danh sách lần xuất hiện trong khoảng [fromKey, toKey] → [{ev, key}] */
export function occurrencesBetween(events, fromKey, toKey) {
  const out = [];
  const [fy, fm, fd] = parseKey(fromKey), [ty, tm, td] = parseKey(toKey);
  const a = dayNum(fy, fm, fd), b = dayNum(ty, tm, td);
  for (let n = a; n <= b; n++) {
    const [y, m, d] = fromDayNum(n);
    const k = keyOf(y, m, d);
    for (const ev of events) if (occursOn(ev, y, m, d)) out.push({ ev, key: k });
  }
  return out;
}

/** Lần xuất hiện kế tiếp kể từ ngày fromKey (tối đa ~3 năm) */
export function nextOccurrence(ev, fromKey) {
  const [y, m, d] = parseKey(fromKey);
  const start = Math.max(dayNum(y, m, d), dayNum(...parseKey(ev.date)));
  for (let n = start; n < start + 1100; n++) {
    const [yy, mm, dd] = fromDayNum(n);
    if (occursOn(ev, yy, mm, dd)) return keyOf(yy, mm, dd);
    if (ev.repeat?.freq === 'none' && n > dayNum(...parseKey(ev.endDate || ev.date))) break;
  }
  return null;
}

export const timeOrder = (ev) => (ev.allDay || !ev.start ? '00:00' : ev.start);
