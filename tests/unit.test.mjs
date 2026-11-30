// Kiểm thử đơn vị (chạy bằng Node, không cần trình duyệt): node --test tests/unit.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../js/lunar.js';
import * as R from '../js/recurrence.js';
import * as St from '../js/store.js';

test('Âm ↔ dương khứ hồi đúng mọi ngày 1900–2199', () => {
  let bad = 0;
  for (let jd = L.jdFromDate(1, 1, 1900); jd <= L.jdFromDate(31, 12, 2199); jd++) {
    const [d, m, y] = L.jdToDate(jd);
    const l = L.solarToLunar(d, m, y);
    const s = L.lunarToSolar(l.day, l.month, l.year, l.leap);
    if (s[0] !== d || s[1] !== m || s[2] !== y) bad++;
  }
  assert.equal(bad, 0);
});

test('Ngày Tết Nguyên Đán (múi giờ Việt Nam)', () => {
  const tet = { 1985: '1985-01-21', 2000: '2000-02-05', 2007: '2007-02-17', 2020: '2020-01-25', 2023: '2023-01-22',
    2024: '2024-02-10', 2025: '2025-01-29', 2026: '2026-02-17', 2027: '2027-02-06', 2028: '2028-01-26', 2030: '2030-02-02' };
  for (const [y, k] of Object.entries(tet)) {
    const [d, m, yy] = L.lunarToSolar(1, 1, +y, 0);
    assert.equal(R.keyOf(yy, m, d), k, 'Tết ' + y);
  }
});

test('Lặp hằng tháng ngày 31 rơi vào ngày cuối tháng ngắn; 29/2 → 28/2 năm thường', () => {
  const e = { id: 'x', date: '2026-01-31', calType: 'solar', repeat: { freq: 'monthly', interval: 1 } };
  assert.ok(R.occursOn(e, 2026, 2, 28)); assert.ok(R.occursOn(e, 2026, 4, 30)); assert.ok(!R.occursOn(e, 2026, 4, 29));
  const y = { id: 'y', date: '2024-02-29', calType: 'solar', repeat: { freq: 'yearly', interval: 1 } };
  assert.ok(R.occursOn(y, 2025, 2, 28)); assert.ok(R.occursOn(y, 2028, 2, 29)); assert.ok(!R.occursOn(y, 2028, 2, 28));
});

const blank = () => St.ensureCategories({ events: [], notes: [], categories: [], courses: [], dayoffs: [], deleted: {}, meta: {} });
const inc = (events, deleted = {}) => ({ events, notes: [], categories: [], courses: [], dayoffs: null, teachInfo: null, deleted });

test('Gộp: bản sửa sau thắng, tombstone xoá, báo xung đột, đồng hồ logic', () => {
  const L0 = blank(); L0.events = [{ id: 'a', title: 'A1', date: '2026-12-01', updatedAt: 300 }, { id: 'b', title: 'B', date: '2026-12-02', updatedAt: 100 }];
  const r = St.mergeData(L0, inc([{ id: 'a', title: 'A2', date: '2026-12-01', updatedAt: 400 }], { b: 500 }), 200);
  assert.equal(r.data.events.find((e) => e.id === 'a').title, 'A2');
  assert.equal(r.data.events.find((e) => e.id === 'b'), undefined);
  assert.equal(r.stats.conflicts.length, 1);
  assert.ok(r.data.meta.clock >= 500);
  // Không coi là xung đột khi chỉ một bên sửa sau lần đồng bộ
  const r2 = St.mergeData(L0, inc([{ id: 'a', title: 'A2', date: '2026-12-01', updatedAt: 400 }]), 350);
  assert.equal(r2.stats.conflicts.length, 0);
});

test('parseImport lọc dữ liệu độc hại / sai định dạng và giữ phần sửa tay buổi dạy', () => {
  const p = St.parseImport(JSON.stringify({ app: 'CalendarDC-Web', schema: 2, events: [
    { id: 'ok', title: '<img src=x onerror=alert(1)>', date: '2026-12-01', start: '25:99', teach: { courseId: 'c', from: 1, to: 4, n: 1, keep: { note: 'máy chiếu', start: '07:30' } } },
    { id: 'bad', title: 'x', date: 'hôm nay' },
  ] }));
  assert.equal(p.events.length, 1);
  assert.equal(p.events[0].start, '');
  assert.equal(p.events[0].teach.keep.note, 'máy chiếu');
  assert.equal(p.events[0].teach.keep.start, '07:30');
});

test('File từ phiên bản mới hơn vẫn nạp được (bỏ qua trường lạ)', () => {
  const p = St.parseImport(JSON.stringify({ app: 'CalendarDC-Web', schema: 3, futureField: 1, events: [{ id: 'x', title: 'A', date: '2026-12-01', newThing: true }] }));
  assert.equal(p.events.length, 1);
  assert.equal(p.events[0].newThing, undefined);
});
