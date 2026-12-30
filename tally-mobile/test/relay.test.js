import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { addressFrom, relayConfig } from '../relay/setup.js';
import { Store } from '../server/store.js';
import { Engine } from '../server/engine.js';
import { Auth } from '../server/auth.js';
import { createApp } from '../server/index.js';

test('the link address is read from the deploy report, and only the hash of the key is sent to Cloudflare', () => {
  const report = '{"type":"wrangler-session","version":1}\n{"type":"deploy","version":1,"worker_name":"tally-ab12","targets":["https://tally-ab12.my-shop.workers.dev"]}\n';
  assert.equal(addressFrom(report, 'tally-ab12'), 'https://tally-ab12.my-shop.workers.dev');
  assert.equal(addressFrom(report, 'tally-other'), null);
  const config = JSON.stringify(relayConfig('tally-ab12', 'the-key'));
  assert.ok(!config.includes('the-key')); assert.ok(config.includes(createHash('sha256').update('the-key').digest('hex')));
});
test('the phone is answered the moment something changes, not before', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tm-test-')), store = new Store(dir), auth = new Auth(store), engine = new Engine({ store }), { phone } = createApp({ store, engine, auth });
  const port = await new Promise((r) => phone.listen(0, '127.0.0.1', () => r(phone.address().port)));
  t.after(() => { phone.closeAllConnections(); phone.close(); fs.rmSync(dir, { recursive: true }); });
  auth.newCode(); const cookie = `tm_device=${auth.pair(auth.code.text, 'x').token}`, get = async (q = '') => (await fetch(`http://127.0.0.1:${port}/api/pulse${q}`, { headers: { cookie } })).json();
  const { rev } = await get(), t0 = Date.now();
  engine.companies.set('c', { id: 'c', name: 'C', order: 0, settings: { gst: true } });
  setTimeout(() => engine.saveSettings('c', { gst: false }), 250);
  const next = await get(`?seen=${rev}`), took = Date.now() - t0;
  assert.notEqual(next.rev, rev); assert.ok(took >= 240 && took < 1500, `${took} ms`);
  const t1 = Date.now(); await get('?seen=old'); assert.ok(Date.now() - t1 < 200, 'something missed is told at once');
});
