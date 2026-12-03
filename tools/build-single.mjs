// Đóng gói bản một file Calendar_TVT.html (CSS + font + icon + JS nhúng sẵn, mở trực tiếp bằng file://)
// Chạy: node tools/build-single.mjs   (từ thư mục gốc dự án)
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const rd = (p, enc = 'utf8') => readFileSync(join(ROOT, p), enc);
const b64 = (p) => readFileSync(join(ROOT, p)).toString('base64');
// Thứ tự module: phụ thuộc trước
const MODULES = ['config', 'lunar', 'holidays', 'store', 'recurrence', 'autoplan', 'report', 'cloud', 'media', 'security', 'app'];

function bundleModule(name) {
  let src = rd(`js/${name}.js`);
  // import { a, b } from './x.js';  →  const { a, b } = __m_x;
  src = src.replace(/^import\s*\{([\s\S]*?)\}\s*from\s*'\.\/(\w+)\.js';/gm, (_, names, m) => `const {${names.replace(/\s+as\s+/g, ': ')}} = __m_${m};`);
  // import * as x from './x.js';  →  const x = __m_x;
  src = src.replace(/^import\s+\*\s+as\s+(\w+)\s+from\s*'\.\/(\w+)\.js';/gm, (_, v, m) => `const ${v} = __m_${m};`);
  if (/^import\s/m.test(src)) throw new Error(`${name}.js: còn câu lệnh import chưa xử lý`);
  const exported = [];
  src = src.replace(/^export\s+(async\s+function|function|const|let|class)\s+(\w+)/gm, (_, kw, id) => { exported.push(id); return `${kw} ${id}`; });
  src = src.replace(/^export\s*\{([^}]*)\};?\s*$/gm, (_, list) => { exported.push(...list.split(',').map((x) => x.trim()).filter(Boolean)); return ''; });
  if (/^export\s/m.test(src)) throw new Error(`${name}.js: còn câu lệnh export chưa xử lý`);
  return `// ===== ${name}.js =====\nconst __m_${name} = (() => {\n${src.replace(/\s+$/, '')}\n\nreturn { ${exported.join(', ')} };\n})();\n`;
}

const js = '"use strict";\n' + MODULES.filter((m) => existsSync(join(ROOT, `js/${m}.js`))).map(bundleModule).join('\n');
if (js.includes('</script')) throw new Error('JS chứa "</script" — sẽ làm hỏng file HTML');
const fonts = rd('css/fonts.css').replace(/url\(\.\.\/fonts\/([\w.-]+\.woff2)\)/g, (_, f) => `url(data:font/woff2;base64,${b64('fonts/' + f)})`);
const css = rd('css/styles.css');
const icon = `data:image/png;base64,${b64('icons/icon-192.png')}`;
const touch = `data:image/png;base64,${b64('icons/apple-touch-icon.png')}`;
const legacy = existsSync(join(ROOT, 'lich-dc-tu-CalendarDC.json')) ? rd('lich-dc-tu-CalendarDC.json').trim() : null;

let html = rd('index.html');
const rep = (from, to) => { if (!html.includes(from)) throw new Error('Không tìm thấy trong index.html: ' + from.slice(0, 80)); html = html.split(from).join(to); };
html = html.replace(/<html lang="vi">\n/, '<html lang="vi">\n<!-- Calendar_TVT — bản một file HTML5 (tự chứa CSS + JS). Mở trực tiếp bằng Chrome / Cốc Cốc. -->\n');
html = html.replace(/^\s*<meta http-equiv="Content-Security-Policy"[^\n]*\n/m, ''); // file:// không có 'self' hợp lệ
html = html.replace(/^\s*<link rel="manifest"[^\n]*\n/m, '');
rep('href="icons/icon-192.png"', `href="${icon}"`);
rep('href="icons/apple-touch-icon.png"', `href="${touch}"`);
rep('src="icons/icon-192.png"', `src="${icon}"`);
rep('<link rel="stylesheet" href="css/fonts.css">', `<style>\n${fonts}\n</style>`);
rep('<link rel="stylesheet" href="css/styles.css">', `<style>\n${css}\n</style>`);
rep('<script type="module" src="js/app.js"></script>',
  (legacy ? `<script>window.__CDC_LEGACY__ = ${legacy};</script>\n` : '') + `<script>\n${js}\n</script>`);
writeFileSync(join(ROOT, 'Calendar_TVT.html'), html);
console.log(`Calendar_TVT.html: ${(html.length / 1024).toFixed(1)} KB, ${MODULES.length} module`);
