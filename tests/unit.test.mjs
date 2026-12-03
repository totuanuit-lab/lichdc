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

test('Gộp nhiều bản sao lưu: mục trùng nội dung (khác mã) được thay thế, không sinh rác, các máy hội tụ', () => {
  const ev = (id, title, date, upd, extra = {}) => ({ id, title, date, calType: 'solar', allDay: false, start: '08:00', end: '', repeat: { freq: 'none', interval: 1, weekdays: [] }, category: 'work', updatedAt: upd, done: {}, images: [], note: '', ...extra });
  const base = { events: [], notes: [], categories: [], courses: [], deleted: {}, meta: {} };
  const A = { ...base, events: [ev('a1', 'Họp tổ', '2026-12-01', 10), ev('a2', 'Khám răng', '2026-12-02', 10)],
    courses: [{ id: 'c1', className: '04THA4', subject: 'Mạng LAN', updatedAt: 5 }] };
  const B = { ...base, events: [ev('b1', 'họp  TỔ', '2026-12-01', 20, { done: { x: true } }), ev('b2', 'Đi chợ', '2026-12-03', 20),
    ev('bs', 'LAN(1-4)', '2026-12-04', 20, { teach: { courseId: 'c9', from: 1, to: 4 } })],
    courses: [{ id: 'c9', className: '04tha4', subject: 'mạng lan', updatedAt: 30 }] };
  A.events.push(ev('as', 'LAN(1-4)', '2026-12-04', 5, { teach: { courseId: 'c1', from: 1, to: 4 }, note: 'ghi chú A' }));
  const r = St.mergeData(structuredClone(A), structuredClone(B));
  const d = r.data;
  assert.equal(d.events.filter((e) => /họp/i.test(e.title)).length, 1, 'Họp tổ chỉ còn 1');
  assert.equal(d.events.find((e) => /họp/i.test(e.title)).id, 'b1', 'giữ bản sửa sau');
  assert.equal(d.courses.length, 1); assert.equal(d.events.filter((e) => e.teach).length, 1, 'buổi dạy không nhân đôi');
  assert.equal(d.events.find((e) => e.teach).note, 'ghi chú A', 'giữ ghi chú của bản bị thay');
  assert.ok(d.deleted.a1 && d.deleted.as && d.deleted.c1, 'bản bị thay có tombstone');
  assert.equal(d.events.length, 4); assert.equal(r.stats.dupes.total, 3);
  // máy A nhận lại kết quả → cũng sạch, gộp lần nữa không đổi
  const back = St.mergeData(structuredClone(A), structuredClone(d));
  assert.deepEqual(back.data.events.map((e) => e.id).sort(), d.events.map((e) => e.id).sort());
  assert.equal(St.mergeData(structuredClone(d), structuredClone(d)).stats.dupes.total, 0);
  // sự kiện khác giờ / khác ngày không bị gộp nhầm
  const C = { ...base, events: [ev('c1e', 'Họp tổ', '2026-12-01', 1, { start: '14:00' }), ev('c2e', 'Họp tổ', '2026-12-08', 1)] };
  assert.equal(St.mergeData(structuredClone(d), C).data.events.length, 6);
});

test('Mã hoá file sao lưu AES-256-GCM: đúng mật khẩu mở được, sai mật khẩu / bị sửa thì từ chối', async () => {
  const Sec = await import('../js/security.js');
  const plain = JSON.stringify({ app: 'CalendarDC-Web', events: [{ title: 'Giỗ Lý Phước Thiện' }] });
  const enc = await Sec.encryptText(plain, 'mật khẩu 123');
  assert.ok(Sec.isEncrypted(enc) && !enc.includes('Phước'));
  assert.equal(await Sec.decryptText(enc, 'mật khẩu 123'), plain);
  await assert.rejects(() => Sec.decryptText(enc, 'sai'), /Sai mật khẩu/);
  const o = JSON.parse(enc); const d = Buffer.from(o.data, 'base64'); d[5] ^= 1; o.data = d.toString('base64');
  await assert.rejects(() => Sec.decryptText(JSON.stringify(o), 'mật khẩu 123'), /Sai mật khẩu/);
  assert.notEqual(await Sec.encryptText(plain, 'x'), await Sec.encryptText(plain, 'x'), 'muối/IV ngẫu nhiên');
});

// ---- v1.13: Lịch tự sinh theo ràng buộc ----
import * as AP from '../js/autoplan.js';
const vdHocViec = () => ({
  id: 'plan-test', title: 'Học việc BV ĐH Tây Nguyên', startDate: '2026-12-01', endDate: '', autoEnd: true,
  phases: [{ name: 'Khoa YHCT', amount: 6, unit: 'month' }, { name: 'Khoa Cấp cứu', amount: 3, unit: 'month' }],
  slots: [{ id: 'sang', label: 'Sáng', start: '07:00', end: '11:00', weekdays: [2, 3, 4, 5], phase: -1 },
    { id: 'chieu', label: 'Chiều', start: '13:30', end: '17:00', weekdays: [3, 4], phase: -1 }],
  skipHolidays: false, skipDates: [], removed: [],
});

test('Lịch tự sinh: 6 tháng YHCT + 3 tháng Cấp cứu từ 01/12/2026 kết thúc 31/08/2027', () => {
  const p = vdHocViec();
  assert.equal(AP.autoEndDate(p), '2027-08-31');
  const r = AP.phaseRanges({ ...p, endDate: AP.autoEndDate(p) });
  assert.deepEqual(r.map((x) => [x.from, x.to]), [['2026-12-01', '2027-05-31'], ['2027-06-01', '2027-08-31']]);
  p.endDate = '2027-08-31';
  const g = AP.genPlan(p);
  // chỉ sáng T3–T6 và chiều T4–T5
  for (const it of g.items) {
    const wd = R.weekday(...R.parseKey(it.date));
    assert.ok(it.slot === 'sang' ? [2, 3, 4, 5].includes(wd) : [3, 4].includes(wd), it.date + ' ' + it.slot);
    assert.ok(it.date >= '2026-12-01' && it.date <= '2027-08-31');
    assert.equal(it.phase, it.date <= '2027-05-31' ? 0 : 1);
  }
  // đếm độc lập theo lịch
  let want = 0;
  for (let n = R.dayNum(2026, 12, 1); n <= R.dayNum(2027, 8, 31); n++) { const wd = R.weekday(...R.fromDayNum(n)); want += ([2, 3, 4, 5].includes(wd) ? 1 : 0) + ([3, 4].includes(wd) ? 1 : 0); }
  assert.equal(g.items.length, want);
  assert.equal(new Set(g.items.map((i) => i.id)).size, g.items.length, 'mã sự kiện không trùng');
  assert.equal(g.items[0].date, '2026-12-01'); // 01/12/2026 là thứ Ba → buổi sáng đầu tiên
  assert.equal(g.items.at(-1).date, '2027-08-31'); // 31/08/2027 là thứ Ba
});

test('Lịch tự sinh: bỏ ngày nghỉ lễ, ngày nghỉ riêng, buổi đã xoá tay; giới hạn theo giai đoạn', () => {
  const p = { ...vdHocViec(), endDate: '2027-08-31', skipHolidays: true, skipDates: ['2026-12-02'], removed: ['2026-12-03|chieu'] };
  const off = (y, m, d) => (m === 4 && d === 30) || (m === 5 && d === 1);
  const g = AP.genPlan(p, { isOff: off });
  assert.ok(!g.items.some((i) => i.date === '2026-12-02'));
  assert.ok(!g.items.some((i) => i.date === '2027-04-30' || i.date === '2027-05-01'));
  assert.ok(g.items.some((i) => i.date === '2026-12-03' && i.slot === 'sang'));
  assert.ok(!g.items.some((i) => i.date === '2026-12-03' && i.slot === 'chieu'));
  // buổi chỉ áp dụng cho giai đoạn 2
  const p2 = { ...vdHocViec(), endDate: '2027-08-31', slots: [{ id: 'cc', label: 'Tối', start: '18:00', end: '21:00', weekdays: [6], phase: 1 }] };
  assert.ok(AP.genPlan(p2).items.every((i) => i.date >= '2027-06-01'));
  // ngày kết thúc sớm hơn → cắt giai đoạn
  const p3 = { ...vdHocViec(), endDate: '2027-03-31' };
  const r3 = AP.phaseRanges(p3);
  assert.equal(r3[0].to, '2027-03-31'); assert.ok(r3[1].empty);
  assert.deepEqual(AP.validatePlan({ ...vdHocViec(), slots: [] }).length, 1);
  assert.equal(AP.addMonthsKey('2027-01-31', 1), '2027-02-28');
});

test('Lịch tự sinh: đồng bộ giữ trường plan của sự kiện và danh sách plans', () => {
  const data = { events: [{ id: 'plan-test-20261201-sang', title: 'Học việc', date: '2026-12-01', start: '07:00', end: '11:00', category: 'cat-x', plan: { id: 'plan-test', phase: 0, slot: 'sang', keep: { title: 'Sửa tay', note: 'n', location: '', start: '07:30', end: '11:00' } }, updatedAt: 5 }],
    notes: [], categories: [], courses: [], plans: [{ ...vdHocViec(), updatedAt: 5 }], deleted: {}, meta: { deviceId: 'a' } };
  const back = St.parseImport(JSON.stringify(St.buildExport(St.ensureCategories(data))));
  assert.equal(back.plans.length, 1); assert.equal(back.plans[0].phases[1].name, 'Khoa Cấp cứu');
  assert.deepEqual(back.plans[0].slots[1].weekdays, [3, 4]);
  assert.equal(back.events[0].plan.slot, 'sang'); assert.equal(back.events[0].plan.keep.start, '07:30');
  const m = St.mergeData({ ...St.ensureCategories({ events: [], notes: [], categories: [], deleted: {}, meta: {} }) }, back);
  assert.equal(m.data.plans.length, 1); assert.equal(m.data.events.length, 1);
});

// ---- v1.14: Đụng lịch, trạng thái, báo cáo ----
import * as RP from '../js/report.js';
test('Đụng lịch: phát hiện trùng giờ, bỏ việc cả ngày; trạng thái buổi', () => {
  const a = { id: 'a', title: 'Học việc', start: '07:00', end: '11:00' };
  const b = { id: 'b', title: 'Dạy lớp 04THA4', start: '10:00', end: '11:30' };
  const c = { id: 'c', title: 'Họp', start: '11:00', end: '12:00' }; // chạm biên với a: không tính trùng
  const d = { id: 'd', title: 'Giỗ', allDay: true };
  const m = RP.findConflicts([a, b, c, d]);
  assert.deepEqual(m.get('a').map((x) => x.id), ['b']);
  assert.deepEqual(m.get('b').map((x) => x.id).sort(), ['a', 'c']);
  assert.ok(!m.has('d'));
  const ev = { done: { '2026-12-01': true }, skip: { '2026-12-02': { why: 'conflict', by: 'Dạy' }, '2026-12-03': { why: 'cancel' } } };
  assert.equal(RP.occStatus(ev, '2026-12-01', '2026-12-10'), 'done');
  assert.equal(RP.occStatus(ev, '2026-12-02', '2026-12-10'), 'conflict');
  assert.equal(RP.occStatus(ev, '2026-12-03', '2026-12-10'), 'cancel');
  assert.equal(RP.occStatus(ev, '2026-12-04', '2026-12-10'), 'unconfirmed');
  assert.equal(RP.occStatus(ev, '2026-12-20', '2026-12-10'), 'upcoming');
});
test('Báo cáo: tổng hợp theo nhóm, tách buổi tăng cường, tỉ lệ đi đúng lịch; CSV cho Excel', () => {
  const rows = [
    { status: 'done', extra: false, g: 'YHCT' }, { status: 'done', extra: false, g: 'YHCT' }, { status: 'conflict', extra: false, g: 'YHCT' },
    { status: 'cancel', extra: false, g: 'CC' }, { status: 'upcoming', extra: false, g: 'CC' }, { status: 'done', extra: true, g: 'CC' },
  ];
  const s = RP.summarize(rows, (r) => ({ id: r.g, label: r.g }));
  assert.equal(s.total.scheduled, 5); assert.equal(s.total.extra, 1); assert.equal(s.total.extraDone, 1);
  assert.equal(s.total.done, 2); assert.equal(s.total.conflict, 1); assert.equal(s.total.cancel, 1);
  assert.equal(RP.doneRate(s.total), 50); // 2 đã làm / 4 buổi đã tới hạn
  assert.equal(s.groups.find((g) => g.id === 'YHCT').scheduled, 3);
  const csv = RP.toCsv(['Ngày', 'Ghi chú'], [['01/12/2026', 'Đụng với: Dạy; "lớp"']]);
  assert.ok(csv.startsWith('﻿Ngày;Ghi chú\r\n'));
  assert.ok(csv.includes('"Đụng với: Dạy; ""lớp"""'));
});
test('Đồng bộ giữ trạng thái bị đụng/huỷ và buổi tăng cường', () => {
  const ev = { id: 'x', title: 'Học việc', date: '2026-12-01', start: '07:00', category: 'work', extra: true, planRef: 'plan-1',
    skip: { '2026-12-01': { why: 'conflict', by: 'Dạy' }, 'rac': { why: 'x' } }, updatedAt: 3 };
  const back = St.parseImport(JSON.stringify({ events: [ev], notes: [], deleted: {} }));
  assert.deepEqual(back.events[0].skip, { '2026-12-01': { why: 'conflict', by: 'Dạy' } });
  assert.equal(back.events[0].extra, true); assert.equal(back.events[0].planRef, 'plan-1');
  // bên mới hơn đã đánh dấu xong ngày đó → bỏ trạng thái bị đụng
  const local = St.ensureCategories({ events: [{ ...back.events[0] }], notes: [], categories: [], deleted: {}, meta: {} });
  const inc = { ...back, events: [{ ...back.events[0], skip: undefined, done: { '2026-12-01': true }, updatedAt: 9 }] };
  const m = St.mergeData(local, inc);
  assert.ok(!m.data.events[0].skip?.['2026-12-01']); assert.ok(m.data.events[0].done['2026-12-01']);
});
