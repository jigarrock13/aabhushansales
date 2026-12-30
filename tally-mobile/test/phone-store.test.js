import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// The helper serves shared/ inside web/, so the phone's import path is pointed at the real file here.
const source = fs.readFileSync(new URL('../web/store.js', import.meta.url), 'utf8').replace("'./shared/gst.js'", JSON.stringify(new URL('../shared/gst.js', import.meta.url).href));
const { createStore } = await import('data:text/javascript,' + encodeURIComponent(source));
globalThis.document = { hidden: true }; // the app rests while hidden, so only the syncs asked for here run
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

function phone({ slow = 5, server = [] } = {}) {
  const disk = new Map(), on = { ok: true, diskFull: false };
  const net = async (fn) => { await pause(Math.random() * slow); if (!on.ok) throw Object.assign(new Error('offline'), { status: 0 }); return fn(); };
  const api = {
    pulse: () => net(() => ({ now: Date.now(), companies: [], entries: server.map(({ data, ...e }) => ({ ...e })) })),
    addEntry: (e) => net(() => { if (!server.some((x) => x.id === e.id)) server.push({ ...e, status: 'waiting', createdAt: Date.now() }); return {}; }),
    removeEntry: (id) => net(() => { const i = server.findIndex((x) => x.id === id); if (i >= 0) server.splice(i, 1); return {}; }),
  };
  const db = { get: async (k) => structuredClone(disk.get(k)), set: async (k, v) => { const copy = structuredClone(v); await pause(Math.random() * slow); if (on.diskFull) throw new Error('full'); copy === undefined ? disk.delete(k) : disk.set(k, copy); } };
  return { store: createStore(api, db), disk, server, on, api, db };
}
const sale = (n) => ({ companyId: 'c', kind: 'sale', total: 100, data: { party: `Party ${n}`, date: '2026-12-30', lines: [{ item: 'x', qty: 1, rate: 1 }] } });

test('no bill is lost when many are saved while the phone is syncing', async () => {
  const { store, disk, server } = phone({ slow: 8 }), ids = [];
  await Promise.all(Array.from({ length: 40 }, async (_, i) => { await pause(Math.random() * 60); ids.push(await store.addEntry(sale(i))); store.sync(); }));
  for (let i = 0; i < 30 && server.length < 40; i++) await store.sync();
  assert.equal(new Set(server.map((e) => e.id)).size, 40);
  await pause(30);
  assert.deepEqual(disk.get('outbox').map((e) => e.id).sort(), ids.sort());
});
test('a bill is on the disk before the phone says it is saved, and a full disk is reported', async () => {
  const { store, disk, on } = phone({ slow: 8 }); on.ok = false;
  const id = await store.addEntry(sale(1));
  assert.ok(disk.get('outbox').some((e) => e.id === id));
  on.diskFull = true;
  await assert.rejects(store.addEntry(sale(2)), /full/);
  assert.equal(store.get().outbox.length, 1);
});
test('a deleted entry stays deleted, and a bill the computer has forgotten is handed over again', async () => {
  const { store, server } = phone({ slow: 6 });
  const a = await store.addEntry(sale(1)), b = await store.addEntry(sale(2));
  await store.sync(); await store.sync();
  const adding = store.addEntry(sale(3)), removing = store.removeEntry({ id: a });
  await Promise.all([adding, removing, store.sync()]); await store.sync(); await store.sync();
  assert.ok(!store.entries().some((e) => e.id === a)); assert.ok(!server.some((e) => e.id === a));
  server.length = 0; await store.sync(); await store.sync();
  assert.ok(server.some((e) => e.id === b));
});
