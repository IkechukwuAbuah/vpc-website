// Plain static server for site/ with byte ranges and gzip, like the host. No dev scripts injected,
// so page weights measured against it are what visitors download.
// Usage: node qa/serve.mjs [port]
import { createServer } from 'node:http';
import { createReadStream, statSync, existsSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../site/', import.meta.url));
const port = +(process.argv[2] || 5174);
const { redirects = [] } = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.avif': 'image/avif', '.mp4': 'video/mp4',
  '.json': 'application/json', '.xml': 'application/xml', '.txt': 'text/plain', '.pdf': 'application/pdf', '.woff2': 'font/woff2' };
const text = new Set(['.html', '.css', '.js', '.svg', '.json', '.xml', '.txt']);

createServer((req, res) => {
  let url, path;
  try {
    url = new URL(req.url, 'http://x');
    path = normalize(decodeURIComponent(url.pathname));
  } catch { res.writeHead(400).end(); return; }
  const redirect = redirects.find(({ source, has, missing }) => source === url.pathname && !has && !missing);
  if (redirect) {
    const status = redirect.statusCode ?? (redirect.permanent === false ? 307 : 308);
    const separator = redirect.destination.includes('?') ? '&' : '?';
    const query = url.search ? separator + url.search.slice(1) : '';
    res.writeHead(status, { Location: redirect.destination + query }).end();
    return;
  }
  if (path.endsWith('/')) path += 'index.html';
  let file = join(root, path);
  if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
  if (!existsSync(file) && existsSync(file + '.html')) file += '.html';
  if (!existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404).end('not found'); return; }
  const ext = extname(file), size = statSync(file).size;
  const head = { 'Content-Type': types[ext] || 'application/octet-stream', 'Accept-Ranges': 'bytes' };
  if (text.has(ext) && /gzip/.test(req.headers['accept-encoding'] || '')) {
    const body = gzipSync(readFileSync(file));
    res.writeHead(200, { ...head, 'Content-Encoding': 'gzip', 'Content-Length': body.length }).end(body);
    return;
  }
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
  if (m) {
    const start = m[1] ? +m[1] : size - Math.min(+m[2] || 0, size), end = m[1] && m[2] ? Math.min(+m[2], size - 1) : size - 1;
    if (start > end || start >= size) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }).end(); return; }
    res.writeHead(206, { ...head, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
    createReadStream(file, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { ...head, 'Content-Length': size });
  createReadStream(file).pipe(res);
}).listen(port, () => console.log(`site/ on http://localhost:${port}`));
