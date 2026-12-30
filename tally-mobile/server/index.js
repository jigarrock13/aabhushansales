// Tally Mobile helper. Two local servers, both reachable only from this PC:
//   8123  the phone app. A private link (Tailscale or Cloudflare Tunnel) carries it to the iPhone.
//   8124  the control page on this PC: Tally status, pairing, and which PCs to read. Never put this one online.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Store } from './store.js';
import { Engine } from './engine.js';
import { Auth, COOKIE } from './auth.js';
import { EntryError } from './build.js';
import { TallyError } from './tally.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8' };
const HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; frame-src blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Opener-Policy': 'same-origin',
};

/** Files the phone may load: web/ and the arithmetic in shared/. */
function appFiles() {
  const files = new Map();
  const walk = (dir, url) => { for (const f of fs.readdirSync(dir, { withFileTypes: true })) f.isDirectory() ? walk(path.join(dir, f.name), `${url}${f.name}/`) : files.set(url + f.name, fs.readFileSync(path.join(dir, f.name))); };
  walk(path.join(root, 'web'), '/');
  walk(path.join(root, 'shared'), '/shared/');
  files.delete('/admin.html'); files.delete('/admin.js');
  const version = createHash('sha256').update([...files].map(([n, b]) => n + createHash('sha256').update(b).digest('hex')).join()).digest('hex').slice(0, 12);
  const list = ['/', ...[...files.keys()].filter((n) => !['/index.html', '/sw.js'].includes(n) && !n.endsWith('.txt'))];
  files.set('/sw.js', Buffer.from(`const VERSION = '${version}';\nconst FILES = ${JSON.stringify(list)};\n${files.get('/sw.js')}`));
  files.set('/', files.get('/index.html'));
  return files;
}

const readBody = (req) => new Promise((resolve, reject) => {
  if (!/^application\/json/.test(req.headers['content-type'] ?? '')) return reject(new EntryError('Wrong kind of request.'));
  const chunks = []; let size = 0;
  req.on('data', (c) => { size += c.length; if (size > 1e6) { reject(new EntryError('This entry is too large.')); req.destroy(); } else chunks.push(c); });
  req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(new EntryError('Wrong kind of request.')); } });
  req.on('error', reject);
});
const sameOrigin = (req) => { const o = req.headers.origin; if (!o) return true; try { return new URL(o).host === (req.headers['x-forwarded-host'] ?? req.headers.host); } catch { return false; } };

function serve(handler, log) {
  return http.createServer(async (req, res) => {
    const send = (status, body, headers = {}) => {
      const raw = Buffer.isBuffer(body);
      res.writeHead(status, { ...HEADERS, 'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8', ...headers });
      res.end(raw ? body : JSON.stringify(body));
    };
    try {
      if (req.method !== 'GET' && !sameOrigin(req)) return send(403, { error: 'Not allowed.' });
      await handler(req, new URL(req.url, 'http://x').pathname, send);
    } catch (e) {
      if (res.headersSent) return res.end();
      if (e instanceof EntryError) return send(422, { error: e.message });
      if (e instanceof TallyError) return send(503, { error: e.message });
      log(e); send(500, { error: 'Something went wrong on the Tally computer.' });
    }
  });
}

export function createApp({ store, engine, auth, log = console.error }) {
  const files = appFiles();
  const file = (send, name, buf) => send(200, buf, { 'Content-Type': TYPES[path.extname(name)] ?? TYPES['.html'], 'Cache-Control': 'no-cache' });

  const phone = serve(async (req, url, send) => {
    if (!url.startsWith('/api/')) {
      const buf = req.method === 'GET' && files.get(url);
      return buf ? file(send, url, buf) : send(404, { error: 'Not found.' });
    }
    const https = req.headers['x-forwarded-proto'] === 'https';
    const cookie = (value, age) => ({ 'Set-Cookie': `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${https ? '; Secure' : ''}` });
    if (url === '/api/pair' && req.method === 'POST') {
      const body = await readBody(req), r = auth.pair(body.code, body.name);
      return r.token ? send(200, { ok: true }, cookie(r.token, 400 * 86400)) : send(403, r);
    }
    const device = auth.check(req.headers.cookie);
    if (!device) return send(401, { error: 'This phone is not paired.' });
    if (url === '/api/pulse') return send(200, engine.pulse());
    if (url === '/api/refresh' && req.method === 'POST') { engine.requestRefresh(); return send(200, { ok: true }); }
    let m;
    if ((m = url.match(/^\/api\/company\/(\w+)$/))) { const v = engine.view(m[1]); return v ? send(200, v) : send(404, { error: 'This company has not been read from Tally yet.' }); }
    if ((m = url.match(/^\/api\/company\/(\w+)\/voucher\/(\d+)$/))) return send(200, await engine.voucher(m[1], m[2]));
    if ((m = url.match(/^\/api\/company\/(\w+)\/settings$/)) && req.method === 'PUT') return send(200, engine.saveSettings(m[1], await readBody(req)));
    if (url === '/api/entries' && req.method === 'POST') { const { data, ...e } = engine.add(await readBody(req)); return send(200, e); }
    if ((m = url.match(/^\/api\/entries\/([0-9a-f-]{36})$/i))) {
      if (req.method === 'DELETE') return engine.remove(m[1]) ? send(200, { ok: true }) : send(409, { error: 'This entry may already be in Tally, so it cannot be taken back here.' });
      if (req.method === 'POST') { const e = engine.retry(m[1]); return e ? send(200, { ok: true }) : send(404, { error: 'This entry is not on the Tally computer.' }); }
    }
    send(404, { error: 'Not found.' });
  }, log);

  const adminFile = (n) => fs.readFileSync(path.join(root, 'web', n));
  const admin = serve(async (req, url, send) => {
    // Refuses other sites that try to reach this page through the browser on this PC.
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? '') || req.headers['x-forwarded-for']) return send(403, { error: 'Open this page on the Tally computer itself.' });
    if (req.method === 'GET') {
      if (url === '/') return file(send, 'admin.html', adminFile('admin.html'));
      if (url === '/admin.js') return file(send, url, adminFile('admin.js'));
      if (url === '/status') {
        const code = auth.liveCode();
        return send(200, { pcs: engine.pcs.map((p) => ({ host: p.host, port: p.port, status: p.status, open: p.open })), companies: engine.pulse().companies, address: store.read('config.json', {}).address ?? '',
          waiting: engine.entries.filter((e) => e.status !== 'posted').map((e) => ({ ref: e.ref, title: e.title, status: e.status, error: e.error })), code: code && { text: code.text, until: code.until }, devices: auth.devices.map(({ token, ...d }) => d) });
      }
      const buf = files.get(url);
      return buf ? file(send, url, buf) : send(404, { error: 'Not found.' });
    }
    const body = await readBody(req);
    if (url === '/code') { auth.newCode(); return send(200, { ok: true }); }
    if (url === '/unpair') { auth.remove(body.id); return send(200, { ok: true }); }
    if (url === '/pcs') {
      const pcs = (body.pcs ?? []).map((p) => ({ host: String(p.host).trim(), port: Number(p.port) || 9000 }));
      if (!pcs.length || pcs.some((p) => !/^[a-z0-9._-]+$/i.test(p.host) || p.port < 1 || p.port > 65535)) throw new EntryError('Check the computer name or IP address.');
      engine.setPcs(pcs); return send(200, { ok: true });
    }
    if (url === '/address') {
      const address = String(body.address ?? '').trim().replace(/\/+$/, '');
      if (address && !/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(address)) throw new EntryError('The address must start with https://');
      store.write('config.json', { ...store.read('config.json', {}), address }); return send(200, { ok: true });
    }
    send(404, { error: 'Not found.' });
  }, log);
  return { phone, admin };
}

/** Fills in the phone address by itself when Tailscale is set up on this PC. */
function findTailscaleAddress(store) {
  if (store.read('config.json', {}).address) return;
  const exe = process.platform === 'win32' ? path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Tailscale', 'tailscale.exe') : 'tailscale';
  execFile(exe, ['status', '--json'], { timeout: 8000, windowsHide: true }, (err, out) => {
    if (err) return;
    try {
      const name = JSON.parse(out).Self?.DNSName?.replace(/\.$/, '');
      if (name && !store.read('config.json', {}).address) store.write('config.json', { ...store.read('config.json', {}), address: `https://${name}` });
    } catch { /* leave the box empty */ }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const store = new Store();
  const logFile = path.join(store.dir, 'helper.log');
  const log = (e) => { const line = `${new Date().toISOString()} ${e?.stack ?? e}\n`; process.stderr.write(line); try { if (fs.existsSync(logFile) && fs.statSync(logFile).size > 2e6) fs.renameSync(logFile, logFile + '.old'); fs.appendFileSync(logFile, line); } catch { /* the log is not worth stopping for */ } };
  process.on('uncaughtException', log); process.on('unhandledRejection', log);
  const engine = new Engine({ store, log }), auth = new Auth(store);
  const { phone, admin } = createApp({ store, engine, auth, log });
  const port = Number(process.env.PORT ?? 8123), adminPort = Number(process.env.ADMIN_PORT ?? 8124);
  const busy = (e) => { console.error(e.code === 'EADDRINUSE' ? 'Tally Mobile is already running on this computer.' : e.message); process.exit(1); };
  phone.on('error', busy).listen(port, '127.0.0.1', () => admin.on('error', busy).listen(adminPort, '127.0.0.1', () => {
    engine.start(); findTailscaleAddress(store);
    console.log(`Tally Mobile is running.\nOpen http://localhost:${adminPort} on this computer.`);
  }));
}
