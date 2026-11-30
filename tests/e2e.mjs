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

  // Nhập file mẫu qua hộp xem trước
  await p.click('#tabs [data-view=sync]');
  await p.setInputFiles('#fileInput', 'mau-du-lieu.json');
  await p.waitForSelector('#restoreDialog[open]'); await p.click('#rsForm [type=submit]'); await p.waitForTimeout(400);
  ok('Nhập file sao lưu', (await D()).events.length === 7);

  // Xuất có checksum, sửa tay bị phát hiện
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#btnDownload')]);
  const ex = JSON.parse(readFileSync(await dl.path(), 'utf8'));
  ok('File xuất có schema 2 + SHA-256', ex.schema === 2 && /^[0-9a-f]{64}$/.test(ex.checksum || ''));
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
  const tg = await p.$('.tg-ev[tabindex="0"], .tg-chip[tabindex="0"]');
  if (tg) { await tg.focus(); await p.keyboard.press('Enter'); await p.waitForTimeout(200); }
  ok('Bàn phím: Enter mở sự kiện', !tg || !!(await p.$('#evDialog[open]')));
  await p.keyboard.press('Escape');

  // Các kiểu xem
  for (const m of ['month', 'bloc', 'days3', 'day', 'mlist', 'week', 'list']) {
    await p.click(`#calModes [data-mode=${m}]`); await p.waitForTimeout(80);
  }
  ok('Chuyển qua 7 kiểu xem không lỗi', errs.length === 0);

  // iPhone
  const ip = await b.newContext({ ...devices['iPhone 13'] });
  const q = await ip.newPage(); q.on('pageerror', (e) => errs.push('iphone: ' + e.message));
  await q.goto(URL); await q.waitForSelector('.cell'); await q.waitForTimeout(300);
  ok('iPhone: banner hướng dẫn cài app', /màn hình chính/i.test(await q.$eval('#banner', (e) => (e.hidden ? '' : e.innerText))));
  ok('iPhone: không tràn ngang', (await q.evaluate(() => document.documentElement.scrollWidth)) <= 390);
  await ip.close();

  ok('Không có lỗi JavaScript / CSP', errs.length === 0, errs.join(' | '));
} catch (e) {
  failed++; console.error('✘ Lỗi khi chạy:', e.message);
} finally {
  await b.close(); srv.close();
}
console.log(failed ? `\n${failed} kiểm thử KHÔNG đạt` : '\nTất cả kiểm thử giao diện đều đạt');
process.exit(failed ? 1 : 0);
