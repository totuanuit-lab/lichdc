// Máy chủ tĩnh tối giản để chạy kiểm thử (không cần cài thêm gì)
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' };
export function serve(port = 0) {
  return new Promise((res) => {
    const srv = http.createServer(async (req, rsp) => {
      let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (p.endsWith('/')) p += 'index.html';
      const f = normalize(join(ROOT, p));
      if (!f.startsWith(ROOT)) { rsp.writeHead(403).end(); return; }
      try { const b = await readFile(f); rsp.writeHead(200, { 'Content-Type': TYPES[extname(f)] || 'application/octet-stream' }); rsp.end(b); }
      catch { rsp.writeHead(404).end('not found'); }
    });
    srv.listen(port, '127.0.0.1', () => res({ srv, url: `http://127.0.0.1:${srv.address().port}/` }));
  });
}
