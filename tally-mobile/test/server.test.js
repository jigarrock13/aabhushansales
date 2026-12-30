import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { Store } from '../server/store.js';
import { Engine } from '../server/engine.js';
import { Auth } from '../server/auth.js';
import { createApp } from '../server/index.js';

const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(s.address().port)));
async function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tm-test-')), store = new Store(dir), auth = new Auth(store), engine = new Engine({ store });
  const { phone, admin } = createApp({ store, engine, auth }), p = await listen(phone), a = await listen(admin);
  t.after(() => { for (const s of [phone, admin]) { s.closeAllConnections(); s.close(); } fs.rmSync(dir, { recursive: true }); });
  const call = (port, method, url, { body, headers = {} } = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: url, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers } }, (res) => { let s = ''; res.on('data', (c) => (s += c)).on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: s, json: () => JSON.parse(s) })); });
    req.on('error', reject); req.end(body ? JSON.stringify(body) : undefined);
  });
  return { store, auth, engine, phone: (...x) => call(p, ...x), admin: (...x) => call(a, ...x) };
}

test('nothing is readable without pairing', async (t) => {
  const { phone } = await setup(t);
  for (const [m, u] of [['GET', '/api/pulse'], ['GET', '/api/company/abc'], ['POST', '/api/entries'], ['POST', '/api/refresh'], ['DELETE', '/api/entries/2f1c9e2a-1111-4222-8333-444455556666']]) assert.equal((await phone(m, u, m === 'POST' ? { body: {} } : {})).status, 401, `${m} ${u}`);
  assert.equal((await phone('GET', '/api/pulse', { headers: { cookie: 'tm_device=guess' } })).status, 401);
  for (const u of ['/admin.html', '/admin.js', '/status', '/../server/auth.js', '/%2e%2e/package.json']) assert.equal((await phone('GET', u)).status, 404, u);
  assert.equal((await phone('GET', '/')).status, 200);
});
test('pairing: one phone, one use, limited guesses', async (t) => {
  const { phone, admin, auth } = await setup(t);
  assert.equal((await phone('POST', '/api/pair', { body: { code: '12345678' } })).status, 403);
  await admin('POST', '/code', { body: {} });
  const code = (await admin('GET', '/status')).json().code.text;
  const r = await phone('POST', '/api/pair', { body: { code: `${code.slice(0, 4)} ${code.slice(4)}`, name: 'iPhone' }, headers: { 'x-forwarded-proto': 'https' } });
  assert.equal(r.status, 200);
  const cookie = r.headers['set-cookie'][0];
  for (const flag of ['HttpOnly', 'SameSite=Strict', 'Secure']) assert.ok(cookie.includes(flag));
  assert.equal((await phone('GET', '/api/pulse', { headers: { cookie: cookie.split(';')[0] } })).status, 200);
  assert.ok(!fs.readFileSync(path.join(auth.store.dir, 'devices.json'), 'utf8').includes(cookie.split(';')[0].split('=')[1]), 'only a hash of the key is kept');
  auth.newCode();
  assert.match((await phone('POST', '/api/pair', { body: { code: auth.code.text } })).json().error, /already paired/);
  auth.remove(auth.devices[0].id);
  assert.equal((await phone('GET', '/api/pulse', { headers: { cookie: cookie.split(';')[0] } })).status, 401);
  auth.newCode(); const good = auth.code.text, bad = good === '11111111' ? '22222222' : '11111111';
  for (let i = 0; i < 5; i++) await phone('POST', '/api/pair', { body: { code: bad } });
  assert.equal((await phone('POST', '/api/pair', { body: { code: good } })).status, 403);
});
test('other websites and other computers cannot use the control page', async (t) => {
  const { admin, phone } = await setup(t);
  assert.equal((await admin('GET', '/status', { headers: { host: 'evil.example' } })).status, 403);
  assert.equal((await admin('GET', '/status', { headers: { 'x-forwarded-for': '100.1.1.1' } })).status, 403);
  assert.equal((await admin('POST', '/code', { body: {}, headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await phone('POST', '/api/pair', { body: { code: '1' }, headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await admin('POST', '/pcs', { body: { pcs: [{ host: 'bad host/x', port: 9000 }] } })).status, 422);
});
test('a damaged file is set aside, not lost', async (t) => {
  const { store } = await setup(t);
  fs.writeFileSync(path.join(store.dir, 'entries.json'), '[{"id":');
  assert.deepEqual(store.read('entries.json', []), []);
  assert.ok(fs.readdirSync(store.dir).some((f) => f.startsWith('entries.json.damaged-')));
});
