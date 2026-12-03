// Trạng thái từng lần diễn ra, phát hiện đụng lịch, tổng hợp báo cáo thống kê. Module thuần (không đụng DOM).

export const STATUS = {
  done: { name: 'Đã thực hiện', icon: '✔' },
  conflict: { name: 'Bị đụng lịch, không thực hiện', icon: '⚡' },
  cancel: { name: 'Đã huỷ', icon: '⛔' },
  unconfirmed: { name: 'Đã qua, chưa xác nhận', icon: '❔' },
  upcoming: { name: 'Sắp tới', icon: '🕒' },
};
export const STATUS_ORDER = ['done', 'conflict', 'cancel', 'unconfirmed', 'upcoming'];

/** Trạng thái của lần diễn ra ngày k (today: 'yyyy-mm-dd') */
export function occStatus(ev, k, today) {
  const s = ev.skip?.[k];
  if (s?.why === 'conflict') return 'conflict';
  if (s?.why === 'cancel') return 'cancel';
  if (ev.done?.[k]) return 'done';
  return k < today ? 'unconfirmed' : 'upcoming';
}

const toMin = (t) => { const [h, m] = String(t || '0:0').split(':').map(Number); return h * 60 + (m || 0); };
/** Khoảng giờ [bắt đầu, kết thúc) tính bằng phút; không có giờ kết thúc → 60 phút */
export function timeSpan(ev) {
  if (ev.allDay || !ev.start) return null;
  const a = toMin(ev.start); let b = ev.end ? toMin(ev.end) : a + 60;
  if (b <= a) b = a + 60;
  return [a, b];
}

/**
 * Tìm các việc trùng giờ trong cùng một ngày.
 * evs: các sự kiện diễn ra trong ngày. Trả Map idSựKiện → [các sự kiện trùng giờ với nó]
 */
export function findConflicts(evs) {
  const timed = evs.map((ev) => ({ ev, sp: timeSpan(ev) })).filter((x) => x.sp);
  const res = new Map();
  for (let i = 0; i < timed.length; i++) for (let j = i + 1; j < timed.length; j++) {
    const a = timed[i], b = timed[j];
    if (a.ev.id === b.ev.id) continue;
    if (a.sp[0] < b.sp[1] && b.sp[0] < a.sp[1]) {
      if (!res.has(a.ev.id)) res.set(a.ev.id, []);
      if (!res.has(b.ev.id)) res.set(b.ev.id, []);
      res.get(a.ev.id).push(b.ev); res.get(b.ev.id).push(a.ev);
    }
  }
  return res;
}

const emptyAgg = () => ({ total: 0, scheduled: 0, done: 0, conflict: 0, cancel: 0, unconfirmed: 0, upcoming: 0, extra: 0, extraDone: 0 });
/**
 * Tổng hợp các dòng {ev, key, status, extra} theo khoá nhóm.
 * keyFn(row) → {id, label, color?}. Trả { total: agg, groups: [{id,label,color, ...agg}] }
 */
export function summarize(rows, keyFn) {
  const total = emptyAgg(); const groups = new Map();
  for (const r of rows) {
    const g = keyFn(r);
    if (!groups.has(g.id)) groups.set(g.id, { ...g, ...emptyAgg() });
    for (const a of [total, groups.get(g.id)]) {
      a.total++;
      if (r.extra) { a.extra++; if (r.status === 'done') a.extraDone++; }
      else { a.scheduled++; a[r.status]++; }
    }
  }
  return { total, groups: [...groups.values()] };
}
/** Tỉ lệ thực hiện trên các buổi theo lịch đã tới hạn (bỏ buổi sắp tới) */
export function doneRate(a) {
  const due = a.scheduled - a.upcoming;
  return due > 0 ? Math.round((a.done / due) * 1000) / 10 : null;
}

/** CSV cho Excel (dấu phân cách ';' + BOM để mở đúng tiếng Việt) */
export function toCsv(header, rows) {
  const q = (v) => { const s = String(v ?? ''); return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return '﻿' + [header, ...rows].map((r) => r.map(q).join(';')).join('\r\n') + '\r\n';
}
