// Kiểm thử giao diện đầu-cuối bằng Playwright (Chromium): node tests/e2e.mjs
import { chromium, devices } from 'playwright';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from './server.mjs';

const { srv, url: URL } = await serve();
const TMP = mkdtempSync(join(tmpdir(), 'lichdc-'));
let failed = 0;
const ok = (name, cond, extra = '') => { if (!cond) failed++; console.log(`${cond ? '✔' : '✘'} ${name}${extra ? ' — ' + extra : ''}`); };

const b = await chromium.launch();
const errs = [];
const ctx = await b.newContext({ viewport: { width: 1366, height: 900 }, acceptDownloads: true });
const p = await ctx.newPage();
p.on('pageerror', (e) => errs.push(e.message));
p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
p.on('dialog', (d) => d.accept());
const D = () => p.evaluate(() => JSON.parse(localStorage.getItem('cdc.data.v1')));
try {
  await p.goto(URL); await p.waitForSelector('.cell');
  ok('Mở ứng dụng, có lưới tháng', (await p.$$('.cell')).length === 42);
  ok('v1.15: đầu tháng có tiêu đề và màu riêng của tháng', /Tháng \d+/.test(await p.textContent('#monthHead .mh-title')) && String(await p.getAttribute('#view-month', 'style')).includes('--mc'));

  // Nhập file mẫu qua hộp xem trước
  await p.click('#tabs [data-view=sync]');
  await p.setInputFiles('#fileInput', 'mau-du-lieu.json');
  await p.waitForSelector('#restoreDialog[open]'); await p.click('#rsForm [type=submit]'); await p.waitForTimeout(400);
  ok('Nhập file sao lưu', (await D()).events.length === 7);

  // Xuất có checksum, sửa tay bị phát hiện
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#btnDownload')]);
  const ex = JSON.parse(readFileSync(await dl.path(), 'utf8'));
  ok('File xuất có schema 2 + SHA-256', ex.schema === 1 && ex.format === 2 && /^[0-9a-f]{64}$/.test(ex.checksum || ''));
  ex.events[0].title = 'SỬA TAY';
  writeFileSync(join(TMP, 't.json'), JSON.stringify(ex));
  await p.setInputFiles('#restoreFile', join(TMP, 't.json')); await p.waitForSelector('#restoreDialog[open]');
  ok('Phát hiện file bị sửa', /KHÔNG khớp/.test(await p.textContent('#rsInfo')));
  await p.click('#restoreDialog [data-close]');

  // Xoá toàn bộ rồi hoàn tác
  await p.click('#btnClear'); await p.waitForTimeout(400);
  const cleared = (await D()).events.length;
  await p.click('#toast .toast-btn'); await p.waitForTimeout(400);
  ok('Xoá toàn bộ có hoàn tác', cleared === 0 && (await D()).events.length === 7);

  // Lịch dạy mẫu + IndexedDB là kho chính
  await p.click('#tabs [data-view=teach]'); await p.click('#btnSampleTeach'); await p.waitForTimeout(1200);
  const n1 = (await D()).events.length;
  await p.evaluate(() => localStorage.removeItem('cdc.data.v1'));
  await p.reload(); await p.waitForTimeout(1000);
  ok('IndexedDB giữ dữ liệu khi mất localStorage', (await D())?.events.length === n1, `${n1} sự kiện`);

  // Sửa tay buổi dạy, sinh lại vẫn giữ
  const d = await D();
  const now = new Date();
  const tk = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const fut = d.events.filter((e) => e.teach && e.date > tk).sort((a, c) => a.date.localeCompare(c.date))[0];
  if (fut) {
    await p.click('#tabs [data-view=month]');
    for (let i = 0; i < 14 && !(await p.$(`.cell[data-k="${fut.date}"]`)); i++) { await p.click('#btnNext'); await p.waitForTimeout(100); }
    await p.click(`.cell[data-k="${fut.date}"]`); await p.waitForTimeout(150);
    await p.click(`#dayPanel [data-edit="${fut.id}"]`); await p.waitForSelector('#evDialog[open]');
    await p.fill('#evForm [name=note]', 'Mang máy chiếu'); await p.click('#evForm [type=submit]'); await p.waitForTimeout(300);
    await p.click('#tabs [data-view=teach]'); await p.click('[data-course-edit]'); await p.click('#courseForm [type=submit]'); await p.waitForTimeout(400);
    ok('Giữ ghi chú sửa tay khi sinh lại lịch dạy', (await D()).events.find((e) => e.id === fut.id)?.note === 'Mang máy chiếu');
  } else ok('Giữ ghi chú sửa tay khi sinh lại lịch dạy (bỏ qua: không còn buổi tương lai)', true);

  // .ics có báo thức
  await p.click('#tabs [data-view=sync]'); await p.click('#btnIcs'); await p.waitForSelector('#icsDialog[open]');
  const [dl2] = await Promise.all([p.waitForEvent('download'), p.click('#icsForm [type=submit]')]);
  const ics = readFileSync(await dl2.path(), 'utf8');
  ok('.ics có báo thức', /BEGIN:VCALENDAR/.test(ics) && (ics.match(/BEGIN:VALARM/g) || []).length === (ics.match(/BEGIN:VEVENT/g) || []).length);

  // Token đám mây chỉ trong phiên
  const tok = await p.evaluate(async () => {
    localStorage.setItem('cdc.cloud.v1', JSON.stringify({ provider: 'google', token: 'SECRET', expires: Date.now() + 3e6 }));
    const c = await import('./js/cloud.js'); c.cloudState();
    const r = { ls: localStorage.getItem('cdc.cloud.v1').includes('SECRET'), ss: (sessionStorage.getItem('cdc.cloud.tok') || '').includes('SECRET') };
    localStorage.removeItem('cdc.cloud.v1'); sessionStorage.removeItem('cdc.cloud.tok'); return r;
  });
  ok('Mã truy cập đám mây không lưu lâu dài', !tok.ls && tok.ss);

  // Bàn phím
  await p.click('#tabs [data-view=month]'); await p.click('#calModes [data-mode=week]'); await p.waitForTimeout(200);
  ok('v1.15: tuần có thanh độ bận và nhãn buổi', (await p.$$('.tg-dh .dh-load')).length === 7 && (await p.$$('.tg-h.part em')).length === 3);
  const tg = await p.$('.tg-ev[tabindex="0"], .tg-chip[tabindex="0"]');
  if (tg) { await tg.focus(); await p.keyboard.press('Enter'); await p.waitForTimeout(200); }
  ok('Bàn phím: Enter mở sự kiện', !tg || !!(await p.$('#evDialog[open]')));
  await p.keyboard.press('Escape');

  // Các kiểu xem
  for (const m of ['month', 'bloc', 'days3', 'day', 'mlist', 'week', 'list']) {
    await p.click(`#calModes [data-mode=${m}]`); await p.waitForTimeout(80);
  }
  ok('Chuyển qua 7 kiểu xem không lỗi', errs.length === 0);

  // Nhập .ics: buổi dạy thành học phần cố định
  const ICS = ['BEGIN:VCALENDAR', 'VERSION:2.0',
    'BEGIN:VEVENT', 'UID:a1@t', 'DTSTART;TZID=Asia/Ho_Chi_Minh:20270104T070000', 'DTEND;TZID=Asia/Ho_Chi_Minh:20270104T110000', 'SUMMARY:09XYZ1 Lập trình we', ' b (tiết 1-4)', 'LOCATION:TH02 – Krông Pắc', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:a2@t', 'DTSTART;TZID=Asia/Ho_Chi_Minh:20270111T070000', 'DTEND;TZID=Asia/Ho_Chi_Minh:20270111T110000', 'SUMMARY:09XYZ1 Lập trình web (tiết 5-8)', 'LOCATION:TH02 – Krông Pắc', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:b1@t', 'DTSTART;VALUE=DATE:20270115', 'SUMMARY:Họp tổ bộ môn', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  writeFileSync(join(TMP, 'l.ics'), ICS);
  await p.click('#tabs [data-view=sync]');
  const before = (await D()).events.length;
  await p.setInputFiles('#icsImportFile', join(TMP, 'l.ics')); await p.waitForSelector('#restoreDialog[open]');
  await p.click('#rsForm [type=submit]'); await p.waitForTimeout(400);
  await p.setInputFiles('#icsImportFile', join(TMP, 'l.ics')); await p.waitForSelector('#restoreDialog[open]');
  await p.click('#rsForm [type=submit]'); await p.waitForTimeout(400);
  const di = await D(); const ic = di.courses.find((c) => c.className === '09XYZ1');
  const ses = di.events.filter((e) => e.teach?.courseId === ic?.id);
  await p.click('#tabs [data-view=teach]'); await p.click(`[data-course-edit="${ic.id}"]`); await p.click('#courseForm [type=submit]'); await p.waitForTimeout(300);
  ok('Sửa học phần nhập từ .ics vẫn giữ lịch cố định', (await D()).courses.find((c) => c.id === ic.id)?.fixed === true);
  ok('Nhập .ics thành học phần + buổi dạy, nạp lại không nhân đôi', ic?.fixed && ic.subject === 'Lập trình web' && ses.length === 2 && ses[1].teach.last && ses[0].location === 'TH02 · Krông Pắc' && di.events.length === before + 3, `${di.events.length - before} mục mới`);

  // Phục hồi nhiều file sao lưu: trùng thì thay thế, cảnh báo bản cũ
  await p.click('#tabs [data-view=sync]');
  const [dl5] = await Promise.all([p.waitForEvent('download'), p.click('#btnDownload')]);
  const cur = JSON.parse(readFileSync(await dl5.path(), 'utf8')); delete cur.checksum;
  const nCur = (await D()).events.length;
  const other = JSON.parse(JSON.stringify(cur)); other.events = other.events.filter((e) => !e.teach).map((e) => ({ ...e, id: e.id + '-may2' }));
  other.events.push({ ...other.events[0], id: 'moi-may2', title: 'Việc mới máy 2', updatedAt: Date.now() });
  const old = JSON.parse(JSON.stringify(cur)); old.events = old.events.map((e) => ({ ...e, id: e.id + '-cu', updatedAt: 1000 })); old.deleted = {};
  for (const c of ['courses', 'notes', 'categories', 'dayoffs']) for (const x of old[c] || []) x.updatedAt = 1000;
  writeFileSync(join(TMP, 'm2.json'), JSON.stringify(other)); writeFileSync(join(TMP, 'cu.json'), JSON.stringify(old));
  await p.setInputFiles('#restoreFile', [join(TMP, 'm2.json'), join(TMP, 'cu.json')]); await p.waitForSelector('#restoreDialog[open]');
  const info5 = await p.textContent('#rsInfo');
  ok('Xem trước nhiều file: báo mục trùng sẽ thay thế', /2 file được gộp/.test(info5) && /trùng nội dung được thay thế/.test(info5));
  await p.click('#rsForm [type=submit]'); await p.waitForTimeout(500);
  ok('Phục hồi 2 file chồng chéo không sinh rác', (await D()).events.length === nCur + 1, `${nCur} → ${(await D()).events.length}`);
  await p.setInputFiles('#restoreFile', join(TMP, 'cu.json')); await p.waitForSelector('#restoreDialog[open]');
  const older = /CŨ HƠN/.test(await p.textContent('#rsInfo')) && (await p.$eval('#rsForm', (f) => f.mode.value)) === 'merge';
  await p.check('#rsForm [name=mode][value=replace]'); await p.click('#rsForm [type=submit]'); await p.waitForTimeout(300);
  const blocked = await p.$eval('#restoreDialog', (d) => d.open) && !(await p.$eval('#rsOldWrap', (e) => e.hidden));
  await p.check('#rsForm [name=mode][value=merge]'); await p.click('#rsForm [type=submit]'); await p.waitForTimeout(500);
  ok('Cảnh báo bản sao lưu cũ hơn, chặn Thay thế khi chưa xác nhận', older && blocked && (await D()).events.length === nCur + 1);
  await p.click('#btnDedupe'); await p.waitForTimeout(300);
  ok('Dọn dữ liệu trùng: không còn mục trùng', /Không có dữ liệu trùng/.test(await p.textContent('#toast')));

  // Xuất lịch dạy .ics (định dạng GioDayPro) + .csv, nạp lại theo UID không nhân đôi
  await p.click('#tabs [data-view=teach]'); await p.waitForTimeout(200);
  const [dl3] = await Promise.all([p.waitForEvent('download'), p.click('#btnTeachIcsOut')]);
  const tIcs = readFileSync(await dl3.path(), 'utf8').replace(/\r\n /g, '');
  ok('Xuất lịch dạy .ics định dạng GioDayPro', /SUMMARY:09XYZ1 Lập trình web \(tiết 1-4\)/.test(tIcs) && /LOCATION:TH02 – Krông Pắc/.test(tIcs) && /UID:a1@t/.test(tIcs));
  const [dl4] = await Promise.all([p.waitForEvent('download'), p.click('#btnTeachCsvOut')]);
  const tCsv = readFileSync(await dl4.path(), 'utf8');
  ok('Xuất .csv theo mẫu GioDayPro', tCsv.startsWith('\uFEFFNgày dạy (dd/mm/yyyy),Buổi') && /2027-01-04,Sáng,09XYZ1,Lập trình web,1,4,TH02,Krông Pắc/.test(tCsv));
  writeFileSync(join(TMP, 'back.ics'), tIcs);
  const nBack = (await D()).events.length;
  await p.click('#tabs [data-view=sync]');
  await p.setInputFiles('#icsImportFile', join(TMP, 'back.ics')); await p.waitForSelector('#restoreDialog[open]');
  await p.click('#rsForm [type=submit]'); await p.waitForTimeout(400);
  const dBack = await D();
  ok('Nạp lại .ics vừa xuất không nhân đôi, giữ UID', dBack.events.length === nBack && dBack.events.filter((e) => e.teach?.uid === 'a1@t').length === 1);

  // Bật/tắt nhóm sự kiện
  await p.click('#tabs [data-view=month]'); await p.click('#calModes [data-mode=month]'); await p.waitForTimeout(200);
  await p.click('[data-preset=all]'); await p.waitForTimeout(150); const nAll = (await p.$$('#monthGrid .chip')).length;
  await p.click('[data-preset=teach]'); await p.waitForTimeout(150); const nT = (await p.$$('#monthGrid .chip')).length;
  await p.reload(); await p.waitForSelector('.cell'); await p.waitForTimeout(300);
  const kept = await p.$eval('.lb-preset.on', (e) => e.dataset.preset).catch(() => '');
  ok('Bật/tắt nhóm sự kiện, nhớ lựa chọn', nT <= nAll && kept === 'teach', `tất cả ${nAll}, chỉ giảng dạy ${nT}`);
  await p.click('[data-preset=all]');

  // Bảo mật: khoá mã PIN + mã hoá file sao lưu
  const pw = async (a, b = a) => { await p.waitForSelector('#pwDialog[open]'); await p.fill('#pwForm [name=pw1]', a); if (b !== null) await p.fill('#pwForm [name=pw2]', b); await p.click('#pwForm [type=submit]'); await p.waitForTimeout(400); };
  await p.click('#tabs [data-view=sync]');
  await p.click('#btnPinSet'); await pw('2468');
  await p.reload(); await p.waitForTimeout(800);
  const lockedUI = await p.isVisible('#lockScreen') && !(await p.isVisible('#view-sync'));
  await p.fill('#lockPin', '0000'); await p.click('#lockForm [type=submit]'); await p.waitForTimeout(600);
  const wrongMsg = /Sai mã PIN/.test(await p.textContent('#lockMsg'));
  await p.fill('#lockPin', '2468'); await p.click('#lockForm [type=submit]'); await p.waitForSelector('#lockScreen', { state: 'hidden' });
  ok('Khoá bằng mã PIN: chặn khi mở, sai thì báo, đúng thì vào', lockedUI && wrongMsg && !(await p.isVisible('#lockScreen')));
  await p.click('#tabs [data-view=sync]'); await p.check('#optEncBackup');
  const [dl6] = await Promise.all([p.waitForEvent('download'), (async () => { await p.click('#btnDownload'); await pw('matkhau-123'); })()]);
  const encTxt = readFileSync(await dl6.path(), 'utf8');
  ok('File sao lưu được mã hoá AES-256-GCM', /"enc":"AES-256-GCM"/.test(encTxt) && !/Lập trình web|Họp/.test(encTxt));
  writeFileSync(join(TMP, 'enc.json'), encTxt);
  await p.reload(); await p.fill('#lockPin', '2468'); await p.click('#lockForm [type=submit]'); await p.waitForSelector('#lockScreen', { state: 'hidden' });
  await p.click('#tabs [data-view=sync]');
  await p.setInputFiles('#restoreFile', join(TMP, 'enc.json'));
  await pw('sai-mat-khau', null);
  await pw('matkhau-123', null);
  await p.waitForSelector('#restoreDialog[open]');
  ok('Mở file mã hoá: sai mật khẩu bị từ chối, đúng thì xem trước được', /Sự kiện/.test(await p.textContent('#rsInfo')));
  await p.click('#restoreDialog [data-close]');
  await p.uncheck('#optEncBackup'); await p.click('#btnPinOff'); await pw('2468', null);
  ok('Tắt mã PIN', !(await p.evaluate(() => localStorage.getItem('cdc.lock.v1'))));

  // v1.13: Lịch tự sinh theo ràng buộc (ví dụ học việc BV ĐH Tây Nguyên) + quản lý nhóm
  await p.click('#tabs [data-view=month]');
  await p.click('#tabs [data-open=plans]');
  await p.waitForSelector('#planDialog[open]');
  await p.click('#planSample'); await p.waitForSelector('#planEditDialog[open]'); await p.waitForTimeout(300);
  const prevTxt = await p.textContent('#planPreview');
  const nPrev = +(prevTxt.match(/(\d+) buổi từ/) || [])[1];
  ok('Lịch tự sinh: xem trước ví dụ 01/12/2026 → 31/08/2027', nPrev > 200 && /01\/12\/2026 đến 31\/08\/2027/.test(prevTxt) && await p.inputValue('#planForm [name=endDate]') === '2027-08-31', `${nPrev} buổi`);
  await p.click('#planForm [type=submit]'); await p.waitForTimeout(600);
  let dd = await D();
  const pev = dd.events.filter((e) => e.plan);
  const wdOf = (k) => new Date(k + 'T00:00:00Z').getUTCDay();
  const okSlots = pev.every((e) => (e.start === '07:00' ? [2, 3, 4, 5] : [3, 4]).includes(wdOf(e.date)));
  const yhct = dd.categories.find((c) => c.name === 'Khoa Y học cổ truyền'), cc = dd.categories.find((c) => c.name === 'Khoa Cấp cứu');
  const okPh = yhct && cc && pev.every((e) => e.category === (e.date <= '2027-05-31' ? yhct.id : cc.id));
  ok('Lịch tự sinh: lưu đúng số buổi, đúng thứ/buổi, đúng nhóm từng giai đoạn', dd.plans.length === 1 && pev.length === nPrev && okSlots && okPh, `${pev.length} buổi`);
  ok('Lịch tự sinh: hiện trên lịch tháng', (await p.$$('.cell .chip')).length > 0);
  // Sửa ràng buộc: thêm chiều thứ 6 → sinh lại cả chuỗi
  await p.click('#planList [data-plan-edit]'); await p.waitForSelector('#planEditDialog[open]');
  await p.click('#planSlots [data-slot]:nth-child(2) .weekdays-pick label:nth-child(5)'); await p.waitForTimeout(300);
  await p.click('#planForm [type=submit]'); await p.waitForTimeout(600);
  dd = await D();
  const pev2 = dd.events.filter((e) => e.plan);
  ok('Lịch tự sinh: sửa ràng buộc rồi sinh lại (thêm chiều T6)', pev2.length > pev.length && pev2.some((e) => e.start === '13:30' && wdOf(e.date) === 5), `${pev.length} → ${pev2.length}`);
  // Xoá chuỗi rồi hoàn tác
  await p.click('#planList [data-plan-del]'); await p.waitForTimeout(600);
  const afterDel = (await D()).events.filter((e) => e.plan).length;
  await p.click('#toast .toast-btn'); await p.waitForTimeout(600);
  ok('Lịch tự sinh: xoá cả chuỗi có hoàn tác', afterDel === 0 && (await D()).events.filter((e) => e.plan).length === pev2.length);
  await p.click('#planDialog [data-close]');
  // Quản lý nhóm: đổi tên, ẩn/hiện, gộp
  await p.evaluate(() => document.querySelector('#drawer [data-go=cats]').click()); await p.waitForSelector('#catDialog[open]');
  const row = `#catList [data-cat="${yhct.id}"]`;
  await p.fill(`${row} [data-cat-name]`, 'Học việc YHCT'); await p.dispatchEvent(`${row} [data-cat-name]`, 'change'); await p.waitForTimeout(200);
  dd = await D();
  ok('Nhóm: đổi tên giữ nguyên sự kiện', dd.categories.find((c) => c.id === yhct.id)?.name === 'Học việc YHCT' && dd.events.some((e) => e.category === yhct.id));
  const chips0 = (await p.$$('.cell .chip')).length;
  await p.click(`${row} [data-cat-eye]`); await p.waitForTimeout(200);
  const chips1 = (await p.$$('.cell .chip')).length;
  await p.click(`${row} [data-cat-eye]`); await p.waitForTimeout(200);
  ok('Nhóm: ẩn/hiện trên lịch', chips1 < chips0 && (await p.$$('.cell .chip')).length === chips0, `${chips0} → ${chips1}`);
  await p.click(`#catList [data-cat="${cc.id}"] [data-cat-move]`);
  await p.selectOption('[data-move-from] [data-move-to]', yhct.id); await p.check('[data-move-from] [data-move-del]');
  await p.click('[data-move-go]'); await p.waitForTimeout(300);
  dd = await D();
  ok('Nhóm: gộp nhóm (chuyển hết sự kiện, xoá nhóm cũ, cập nhật lịch tự sinh)', !dd.categories.some((c) => c.id === cc.id) && !dd.events.some((e) => e.category === cc.id) && dd.plans[0].phases.every((ph) => ph.category === yhct.id));
  await p.click('#catDialog [data-close]');

  // v1.14: Đụng lịch (chỉ cảnh báo) → chọn việc thực hiện; huỷ; tăng cường; báo cáo 9 tháng học việc
  const planId = (await D()).plans[0].id;
  await p.click('#tabs [data-view=month]');
  await p.click('#monthGrid [data-k="2026-12-08"]'); await p.waitForTimeout(200);
  await p.click('#dayPanel [data-add]'); await p.waitForSelector('#evDialog[open]');
  await p.fill('#evForm [name=title]', 'Dạy lớp 04THA4'); await p.fill('#evForm [name=start]', '09:00'); await p.fill('#evForm [name=end]', '10:30');
  await p.click('#evForm [type=submit]'); await p.waitForTimeout(1600);
  const warnTxt = await p.textContent('#toast');
  ok('Đụng lịch: lưu vẫn được, chỉ cảnh báo trùng giờ', /Trùng giờ/.test(warnTxt) && (await D()).events.some((e) => e.title === 'Dạy lớp 04THA4'), warnTxt.slice(0, 60));
  ok('Đụng lịch: ô ngày có dấu ⚠ và khung ngày có nút chọn việc', !!(await p.$('#monthGrid [data-k="2026-12-08"] .clash-dot')) && (await p.$$('#dayPanel [data-occ-act=choose]')).length >= 2);
  const dayId = (await D()).events.find((e) => e.title === 'Dạy lớp 04THA4').id;
  await p.click(`#dayPanel [data-occ-act=choose][data-occ-id="${dayId}"]`); await p.waitForTimeout(300);
  let d14 = await D();
  const hv = d14.events.find((e) => e.plan && e.date === '2026-12-08' && e.start === '07:00');
  ok('Đụng lịch: chọn "Dạy" → Dạy đã làm, buổi học việc vào danh sách bị đụng', d14.events.find((e) => e.id === dayId).done['2026-12-08'] && hv.skip?.['2026-12-08']?.why === 'conflict' && hv.skip['2026-12-08'].by === 'Dạy lớp 04THA4' && !(await p.$(`#dayPanel [data-occ-act=choose][data-occ-id="${dayId}"]`)));
  // huỷ một buổi, đánh dấu đã đi 2 buổi
  await p.click('#monthGrid [data-k="2026-12-09"]'); await p.waitForTimeout(200);
  const hv9 = (await D()).events.find((e) => e.plan && e.date === '2026-12-09' && e.start === '07:00');
  await p.click(`#dayPanel [data-occ-act=cancel][data-occ-id="${hv9.id}"]`); await p.waitForTimeout(200);
  for (const k of ['2026-12-01', '2026-12-02']) { await p.click(`#monthGrid [data-k="${k}"]`); await p.waitForTimeout(150); const n = (await p.$$('#dayPanel input[data-done]')).length; for (let i = 0; i < n; i++) { await p.locator('#dayPanel input[data-done]').nth(i).check(); await p.waitForTimeout(100); } }
  await p.waitForTimeout(200);
  // buổi tăng cường gắn với lịch tự sinh
  await p.evaluate(() => document.querySelector('#drawer [data-go=plans]').click()); await p.waitForSelector('#planDialog[open]');
  await p.click(`#planList [data-plan-extra="${planId}"]`); await p.waitForSelector('#evDialog[open]');
  const extraOn = await p.isChecked('#evForm [name=extra]');
  await p.fill('#evForm [name=date]', '2026-12-12'); await p.click('#evForm [type=submit]'); await p.waitForTimeout(400);
  d14 = await D();
  ok('Buổi tăng cường: tạo từ lịch tự sinh, được đánh dấu ngoài lịch', extraOn && d14.events.some((e) => e.extra && e.planRef === planId && e.date === '2026-12-12'));
  // báo cáo
  await p.evaluate(() => document.querySelector('#drawer [data-go=plans]').click()); await p.waitForSelector('#planDialog[open]');
  await p.click(`#planList [data-plan-report="${planId}"]`); await p.waitForSelector('#reportDialog[open]'); await p.waitForTimeout(300);
  const kp = await p.$$eval('#rpOut .rp-kpi', (els) => Object.fromEntries(els.map((e) => [e.querySelector('span').textContent, e.querySelector('b').textContent])));
  ok('Báo cáo lịch tự sinh: đếm đúng đã đi / bị đụng / huỷ / tăng cường', kp['Đã thực hiện'] === '3' && kp['Bị đụng, không đi'] === '1' && kp['Đã huỷ'] === '1' && kp['Tăng cường ngoài lịch'] === '1' && await p.inputValue('#rpFrom') === '2026-12-01' && await p.inputValue('#rpTo') === '2027-08-31', JSON.stringify(kp));
  const [dlr] = await Promise.all([p.waitForEvent('download'), p.click('#rpCsv')]);
  const csvR = readFileSync(await dlr.path(), 'utf8');
  ok('Báo cáo: xuất Excel (.csv) có tổng hợp và chi tiết', csvR.startsWith('﻿') && /Tổng cộng/.test(csvR) && /Bị đụng lịch, không thực hiện;Đụng với: Dạy lớp 04THA4/.test(csvR) && /Tăng cường/.test(csvR));
  await p.selectOption('#rpScope', ''); await p.waitForTimeout(300);
  ok('Báo cáo theo nhóm việc chạy được', /Tổng cộng/.test(await p.textContent('#rpOut')));
  await p.click('#reportDialog [data-close]');

  // v1.16: đồng bộ 2 máy qua GitHub (giả lập API, có tình huống máy khác ghi xen vào)
  {
    const gh = { sha: '', text: '', puts: 0, injectNext: false, auth: [] };
    const nextSha = () => 's' + Math.random().toString(16).slice(2);
    const inject = () => { const o = JSON.parse(gh.text); delete o.checksum; o.events.push({ id: 'gh-x', title: 'Việc từ máy thứ ba', date: '2026-12-20', allDay: true, category: 'work', calType: 'solar', createdAt: Date.now(), updatedAt: Date.now() + 5e6 }); gh.text = JSON.stringify(o); gh.sha = nextSha(); };
    const route = async (r) => {
      const req = r.request(); const u = new globalThis.URL(req.url());
      gh.auth.push(req.headers().authorization || '');
      const j = (st, o) => r.fulfill({ status: st, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(o) });
      if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,PUT' } });
      if (u.pathname === '/repos/thay/lich-dc-data') return j(200, { full_name: 'thay/lich-dc-data', private: true, permissions: { push: true } });
      if (u.pathname !== '/repos/thay/lich-dc-data/contents/lich-dc.json') return j(404, { message: 'Not Found' });
      if (req.method() === 'GET') return gh.sha ? j(200, { sha: gh.sha, encoding: 'base64', content: Buffer.from(gh.text, 'utf8').toString('base64') }) : j(404, { message: 'Not Found' });
      const body = JSON.parse(req.postData());
      if (gh.injectNext) { gh.injectNext = false; inject(); }
      if ((body.sha || '') !== gh.sha) return j(gh.sha && !body.sha ? 422 : 409, { message: 'sha mismatch' });
      gh.text = Buffer.from(body.content, 'base64').toString('utf8'); gh.sha = nextSha(); gh.puts++;
      return j(200, { content: { sha: gh.sha }, commit: { committer: { date: new Date().toISOString() } } });
    };
    const dev = async () => {
      const c = await b.newContext({ viewport: { width: 1366, height: 900 } }); await c.route('https://api.github.com/**', route);
      const pg = await c.newPage(); pg.on('pageerror', (e) => errs.push('gh: ' + e.message)); pg.on('dialog', (d) => d.accept());
      await pg.goto(URL); await pg.waitForSelector('.cell'); await pg.click('#tabs [data-view=sync]');
      return { c, pg, D: () => pg.evaluate(() => JSON.parse(localStorage.getItem('cdc.data.v1') || '{"events":[]}')) };
    };
    const connect = async (pg) => {
      await pg.selectOption('#cloudProvider', 'github');
      await pg.fill('#cloudGhRepo', 'https://github.com/thay/lich-dc-data'); await pg.press('#cloudGhRepo', 'Tab');
      await pg.fill('#cloudGhToken', 'github_pat_TEST123'); await pg.click('#cloudGhSave'); await pg.waitForTimeout(1500);
    };
    const A = await dev();
    await A.pg.setInputFiles('#fileInput', 'mau-du-lieu.json'); await A.pg.waitForSelector('#restoreDialog[open]'); await A.pg.click('#rsForm [type=submit]'); await A.pg.waitForTimeout(400);
    await connect(A.pg);
    ok('GitHub: máy 1 tạo file lich-dc.json trong repo', gh.puts === 1 && JSON.parse(gh.text).events.length === 7 && gh.auth.every((a) => a === 'Bearer github_pat_TEST123'));
    ok('GitHub: token không nằm trong localStorage khi chưa đặt PIN', !(await A.pg.evaluate(() => JSON.stringify(localStorage))).includes('TEST123'));
    const B = await dev();
    await connect(B.pg);
    ok('GitHub: máy 2 tải về đủ dữ liệu', (await B.D()).events.length === 7);
    gh.injectNext = true;
    await B.pg.click('#tabs [data-view=sync]'); await B.pg.click('#cloudPush'); await B.pg.waitForTimeout(800);
    ok('GitHub: "Ghi đè lên mây" ghi được dù máy khác vừa đổi file', gh.puts === 2 && !JSON.parse(gh.text).events.some((e) => e.id === 'gh-x'));
    await B.pg.uncheck('#cloudAutoUp');
    await B.pg.click('#tabs [data-view=teach]'); await B.pg.click('#btnSampleTeach'); await B.pg.waitForTimeout(1200);
    const nB = (await B.D()).events.length;
    gh.injectNext = true; const p0 = gh.puts;
    await B.pg.click('#tabs [data-view=sync]'); await B.pg.click('#view-sync .js-sync'); await B.pg.waitForTimeout(1500);
    const remote = JSON.parse(gh.text).events;
    ok('GitHub: máy khác ghi xen vào → tự tải lại, gộp, ghi lại không mất dữ liệu', gh.puts === p0 + 1 && (await B.D()).events.some((e) => e.id === 'gh-x') && remote.some((e) => e.id === 'gh-x') && remote.some((e) => e.teach) && remote.length === nB + 1, `puts=${gh.puts - p0}, ${remote.length} việc`);
    await A.pg.click('#view-sync .js-sync'); await A.pg.waitForTimeout(1200);
    ok('GitHub: máy 1 đồng bộ nhận việc mới', (await A.D()).events.length === nB + 1);
    // PIN: token được mã hoá, mở lại app nhập PIN là dùng tiếp
    await A.pg.evaluate(async () => { const s = await import('./js/security.js'); await s.setPin('2468', 0); const c = await import('./js/cloud.js'); await c.ghRewrap('2468'); });
    const ls = await A.pg.evaluate(() => localStorage.getItem('cdc.cloud.v1'));
    ok('GitHub: có PIN thì token được mã hoá AES-GCM', ls.includes('AES-256-GCM') && !ls.includes('TEST123'));
    await A.pg.evaluate(() => sessionStorage.clear()); await A.pg.reload(); await A.pg.waitForSelector('#lockScreen:not([hidden])');
    await A.pg.fill('#lockPin', '2468'); await A.pg.press('#lockPin', 'Enter'); await A.pg.waitForTimeout(1500);
    ok('GitHub: nhập PIN xong tự dùng lại token và đồng bộ', await A.pg.evaluate(async () => (await import('./js/cloud.js')).isSignedIn()) && gh.auth.at(-1) === 'Bearer github_pat_TEST123');
    await A.c.close(); await B.c.close();
  }

  // iPhone
  const ip = await b.newContext({ ...devices['iPhone 13'] });
  const q = await ip.newPage(); q.on('pageerror', (e) => errs.push('iphone: ' + e.message));
  await q.goto(URL); await q.waitForSelector('.cell'); await q.waitForTimeout(300);
  ok('iPhone: banner hướng dẫn cài app', /màn hình chính/i.test(await q.$eval('#banner', (e) => (e.hidden ? '' : e.innerText))));
  ok('iPhone: không tràn ngang', (await q.evaluate(() => document.documentElement.scrollWidth)) <= 390);
  await q.evaluate(() => document.querySelector('#drawer [data-go=plans]').click()); await q.click('#planSample'); await q.waitForTimeout(300);
  ok('iPhone: hộp thoại lịch tự sinh không tràn ngang', await q.$eval('#planEditDialog', (e) => e.scrollWidth <= e.clientWidth + 1));
  await q.click('#planEditDialog [data-close]'); await q.evaluate(() => document.querySelector('#drawer [data-go=report]').click()); await q.waitForTimeout(300);
  ok('iPhone: báo cáo thống kê không tràn ngang', await q.$eval('#reportDialog', (e) => e.scrollWidth <= e.clientWidth + 1));
  await ip.close();

  ok('Không có lỗi JavaScript / CSP', errs.length === 0, errs.join(' | '));
} catch (e) {
  failed++; console.error('✘ Lỗi khi chạy:', e.message);
} finally {
  await b.close(); srv.close();
}
console.log(failed ? `\n${failed} kiểm thử KHÔNG đạt` : '\nTất cả kiểm thử giao diện đều đạt');
process.exit(failed ? 1 : 0);
