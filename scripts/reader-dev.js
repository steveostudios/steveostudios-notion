#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { randomBytes } = require('node:crypto');
require('dotenv').config({ quiet: true });
const config = path.join(__dirname, '..', '.env.reader');
if (!fs.existsSync(config)) {
  fs.writeFileSync(config, `BOOKS_APP_KEY=${randomBytes(32).toString('base64url')}\n`, { mode: 0o600, flag: 'wx' });
}
require('dotenv').config({ path: config, quiet: true });
const port = Number(process.env.READER_PORT || 8787);
process.env.BOOKS_APP_ORIGIN = `http://localhost:${port}`;
const handler = require('../lib/reader/api').createHandler();
const root = path.resolve(__dirname, '..', '_site');
const types = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  if (req.url === '/api/reader') {
    let body = '';
    for await (const chunk of req) { body += chunk; if (Buffer.byteLength(body) > 16000) { res.writeHead(413); res.end(); return; } }
    const result = await handler({ httpMethod: req.method, headers: req.headers, body });
    res.writeHead(result.statusCode, result.headers); res.end(result.body); return;
  }
  if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405); res.end(); return; }
  let url;
  try { url = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); } catch { res.writeHead(400); res.end(); return; }
  if (url === '/') { res.writeHead(302, { Location: '/reader/' }); res.end(); return; }
  const target = path.resolve(root, '.' + url, url.endsWith('/') ? 'index.html' : '');
  if (!target.startsWith(root + path.sep)) { res.writeHead(403); res.end(); return; }
  try { const data = await fs.promises.readFile(target); res.writeHead(200, { 'Content-Type': types[path.extname(target)] || 'application/octet-stream' }); res.end(req.method === 'HEAD' ? undefined : data); }
  catch { res.writeHead(404); res.end('Not found. Run npm run build first.'); }
});
server.listen(port, '127.0.0.1', () => {
  console.log(`Reader: http://localhost:${port}/reader/`);
  console.log('Your private access key is in .env.reader. Paste it into the sign-in screen.');
  console.log('Local server binds to this computer only. Phone camera testing requires an HTTPS deployment.');
});
