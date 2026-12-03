// Tự sinh lịch theo ràng buộc: khoảng thời gian, các giai đoạn nối tiếp, các buổi theo thứ trong tuần.
// Module thuần (không đụng DOM) để kiểm thử được bằng node.
import { pad, keyOf, parseKey, dayNum, fromDayNum, weekday } from './recurrence.js';

export const PLAN_UNITS = { month: 'tháng', week: 'tuần', day: 'ngày' };
export const PLAN_SHIFTS = { 'Sáng': ['07:00', '11:00'], 'Chiều': ['13:30', '17:00'], 'Tối': ['18:00', '21:00'], 'Cả ngày': ['07:00', '17:00'] };
export const MAX_PLAN_EVENTS = 3000;

const addDaysKey = (k, n) => keyOf(...fromDayNum(dayNum(...parseKey(k)) + n));
const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
/** Cộng n tháng, giữ ngày trong tháng (31/01 + 1 tháng → 28 hoặc 29/02) */
export function addMonthsKey(k, n) {
  const [y, m, d] = parseKey(k);
  const t = y * 12 + (m - 1) + n; const ny = Math.floor(t / 12), nm = (t % 12) + 1;
  return keyOf(ny, nm, Math.min(d, daysIn(ny, nm)));
}
/** Ngày cuối của giai đoạn bắt đầu từ `from`, dài `amount` đơn vị */
export function phaseEnd(from, amount, unit) {
  const n = Math.max(1, Math.round(+amount || 1));
  if (unit === 'week') return addDaysKey(from, n * 7 - 1);
  if (unit === 'day') return addDaysKey(from, n - 1);
  return addDaysKey(addMonthsKey(from, n), -1);
}
/** Khoảng ngày của từng giai đoạn (nối tiếp nhau, cắt ở ngày kết thúc chung nếu có) */
export function phaseRanges(plan) {
  const out = []; let from = plan.startDate;
  const phases = plan.phases?.length ? plan.phases : [{ name: '', amount: 0, unit: 'all' }];
  for (const [i, p] of phases.entries()) {
    const last = i === phases.length - 1;
    let to = p.unit === 'all' || !(+p.amount > 0) ? (plan.endDate || from) : phaseEnd(from, p.amount, p.unit);
    if (plan.endDate && (to > plan.endDate || (last && plan.extendLast))) to = plan.endDate;
    if (from > to) { out.push({ idx: i, from, to: '', empty: true }); continue; }
    out.push({ idx: i, from, to });
    from = addDaysKey(to, 1);
  }
  return out;
}
/** Ngày kết thúc tự tính theo tổng thời lượng các giai đoạn */
export function autoEndDate(plan) {
  return phaseRanges({ ...plan, endDate: '' }).filter((r) => !r.empty).at(-1)?.to || plan.startDate;
}
export const slotKey = (date, slotId) => `${date}|${slotId}`;
export const planEventId = (planId, date, slotId) => `${planId}-${date.replace(/-/g, '')}-${slotId}`;

/**
 * Sinh danh sách buổi của kế hoạch.
 * opts.isOff(y,m,d) → true nếu là ngày nghỉ lễ (khi plan.skipHolidays)
 * Trả { items: [{date, phase, slot, start, end, id}], skipped: [{date, slot, why}], ranges, capped }
 */
export function genPlan(plan, opts = {}) {
  const ranges = phaseRanges(plan);
  const skipDates = new Set(plan.skipDates || []);
  const removed = new Set(plan.removed || []);
  const items = [], skipped = []; let capped = false;
  const end = plan.endDate || ranges.filter((r) => !r.empty).at(-1)?.to || plan.startDate;
  for (const r of ranges) {
    if (r.empty) continue;
    const a = dayNum(...parseKey(r.from)), b = dayNum(...parseKey(r.to < end ? r.to : end));
    for (let n = a; n <= b; n++) {
      const [y, m, d] = fromDayNum(n); const date = keyOf(y, m, d); const wd = weekday(y, m, d);
      const slots = (plan.slots || []).filter((s) => s.weekdays?.includes(wd) && (s.phase == null || s.phase < 0 || s.phase === r.idx));
      if (!slots.length) continue;
      let why = '';
      if (skipDates.has(date)) why = 'Ngày nghỉ riêng';
      else if (plan.skipHolidays && opts.isOff?.(y, m, d)) why = 'Nghỉ lễ';
      for (const s of slots) {
        if (why) { skipped.push({ date, slot: s.id, why }); continue; }
        if (removed.has(slotKey(date, s.id))) { skipped.push({ date, slot: s.id, why: 'Đã xoá tay' }); continue; }
        if (items.length >= MAX_PLAN_EVENTS) { capped = true; break; }
        items.push({ date, phase: r.idx, slot: s.id, start: s.start, end: s.end, id: planEventId(plan.id, date, s.id) });
      }
    }
  }
  items.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : x.start < y.start ? -1 : 1));
  return { items, skipped, ranges, capped };
}

/** Mô tả ngắn các buổi: "Sáng T3, T4, T5, T6 (07:00–11:00)" */
export function slotText(s) {
  const W = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  const days = [1, 2, 3, 4, 5, 6, 0].filter((w) => s.weekdays?.includes(w)).map((w) => W[w]).join(', ');
  return `${s.label || 'Buổi'} ${days || '(chưa chọn thứ)'} (${s.start}–${s.end})`;
}
export const fmtDMY = (k) => { if (!k) return ''; const [y, m, d] = parseKey(k); return `${pad(d)}/${pad(m)}/${y}`; };

/** Kiểm tra ràng buộc, trả danh sách lỗi tiếng Việt (rỗng = hợp lệ) */
export function validatePlan(plan) {
  const err = [];
  if (!plan.title?.trim()) err.push('Chưa nhập tên lịch.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(plan.startDate || '')) err.push('Chưa chọn ngày bắt đầu.');
  if (plan.endDate && plan.endDate < plan.startDate) err.push('Ngày kết thúc trước ngày bắt đầu.');
  if (!plan.slots?.length) err.push('Thêm ít nhất một buổi (VD: sáng thứ 3).');
  for (const [i, s] of (plan.slots || []).entries()) {
    if (!s.weekdays?.length) err.push(`Buổi ${i + 1}: chọn ít nhất một thứ.`);
    if (!s.start || !s.end || s.end <= s.start) err.push(`Buổi ${i + 1}: giờ kết thúc phải sau giờ bắt đầu.`);
  }
  const days = dayNum(...parseKey(plan.endDate || autoEndDate(plan))) - dayNum(...parseKey(plan.startDate || '2000-01-01'));
  if (days > 366 * 5) err.push('Khoảng thời gian quá dài (tối đa 5 năm).');
  return err;
}
