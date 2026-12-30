import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { mockTally } from '../mock/mock-tally.js';
import { Store } from '../server/store.js';
import { Engine } from '../server/engine.js';
import { todayIso, computeBill } from '../shared/gst.js';

const wait = async (what, ok, ms = 8000) => { const end = Date.now() + ms; for (;;) { const v = await ok(); if (v) return v; if (Date.now() > end) throw new Error(`Timed out: ${what}`); await new Promise((r) => setTimeout(r, 15)); } };

async function setup(t, { timeout = 1500 } = {}) {
  const tally = mockTally(), port = await tally.listen();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tm-test-')), store = new Store(dir);
  store.write('config.json', { allowEntries: true, pcs: [{ host: '127.0.0.1', port }] });
  const make = () => new Engine({ store: new Store(dir), idleMs: 40, timeout, log: (e) => { throw e; } });
  const ctx = { tally, port, dir, make, engine: make() };
  ctx.engine.start();
  ctx.company = async (name) => ctx.engine.view((await wait(`${name} synced`, () => ctx.engine.pulse().companies.find((c) => c.name === name && c.syncedAt))).id);
  ctx.done = (id) => wait('entry finished', () => ctx.engine.entries.find((e) => e.id === id && ['posted', 'failed'].includes(e.status)));
  t.after(async () => { await ctx.engine.stop(); await tally.close(); fs.rmSync(dir, { recursive: true }); });
  return ctx;
}
const today = todayIso();
const line = (item, qty, extra = {}) => ({ item: item.name, unit: item.unit, qty, rate: 100, gstRate: item.gstRate ?? 0, hsn: item.hsn, ...extra });
const book = (ctx, name) => ctx.tally.books.find(name);
const balance = (ctx, co, ledger) => book(ctx, co).ledgers.find((l) => l.name === ledger).opening;

test('reads all companies and works out how each one bills', async (t) => {
  const ctx = await setup(t);
  const a = await ctx.company('Suvarna Jewels'), b = await ctx.company('Ratna Creations'), c = await ctx.company('Moti Trading');
  assert.deepEqual([a.settings.gst, a.settings.items, a.settings.gstRate], [true, true, 3]);
  assert.deepEqual([b.settings.gst, b.settings.items, b.settings.gstRate], [true, false, 5]);
  assert.deepEqual([c.settings.gst, c.settings.items], [false, true]);
  assert.equal(a.settings.sales.type, 'Tax Invoice');
  assert.deepEqual([a.settings.sales.ledger, a.settings.sales.interLedger], ['Sales', 'Interstate Sales']);
  assert.deepEqual([a.settings.sales.tax.cgst['*'], a.settings.purchase.tax.cgst['*']], ['Output CGST', 'Input CGST']);
  assert.equal(b.settings.sales.ledger, 'Job Work Income');
  assert.equal(a.settings.roundOff, 'Round Off');
  assert.equal(a.voucherTypes.find((v) => v.name === 'Tax Invoice').base, 'Sales');
  const books = book(ctx, 'Suvarna Jewels'), cust = a.ledgers.find((l) => l.name === 'Meera Bangles');
  assert.deepEqual([cust.kind, cust.balance, cust.state, cust.billWise], ['customer', balance(ctx, 'Suvarna Jewels', 'Meera Bangles'), 'Gujarat', true]);
  assert.ok(cust.gstin.startsWith('24'));
  assert.equal(a.vouchers.length, books.vouchers.filter((v) => v.date.slice(0, 7) >= a.vouchers[0].date.slice(0, 7)).length);
  assert.equal(a.bills.receivable.reduce((s, x) => s + x.amount, 0), books.pending.filter((p) => p.amount < 0).reduce((s, p) => s + p.amount, 0));
});

test('a GST item bill inside the state lands in Tally with the right tax, stock and balance', async (t) => {
  const ctx = await setup(t), co = await ctx.company('Suvarna Jewels'), item = co.items[0], id = randomUUID();
  const before = { party: balance(ctx, co.name, 'Meera Bangles'), cgst: balance(ctx, co.name, 'Output CGST'), qty: item.qty, count: book(ctx, co.name).vouchers.length };
  const lines = [line(item, 7, { rate: 123.45, disc: 5 }), line(co.items[1], 3, { rate: 99.99 })], bill = computeBill({ lines });
  ctx.engine.add({ id, companyId: co.id, kind: 'sale', data: { date: today, party: 'Meera Bangles', lines, total: bill.total, narration: 'Urgent & "fragile" <pack>' } });
  const e = await ctx.done(id), saved = book(ctx, co.name).vouchers.at(-1);
  assert.equal(e.status, 'posted', e.error);
  assert.equal(e.number, saved.no); assert.match(e.number, /^SJ\//); assert.equal(e.voucherId, saved.id); assert.equal(e.warning, undefined);
  assert.equal(saved.entryMode, 'Item Invoice');
  assert.equal(saved.narration, `Urgent & "fragile" <pack> [${e.ref}]`);
  assert.equal(balance(ctx, co.name, 'Meera Bangles') - before.party, -bill.total);
  assert.equal(balance(ctx, co.name, 'Output CGST') - before.cgst, bill.cgst);
  assert.equal(book(ctx, co.name).items[0].qty, before.qty - 7);
  assert.equal(book(ctx, co.name).vouchers.length, before.count + 1);
  assert.equal(book(ctx, 'Ratna Creations').vouchers.some((v) => v.narration.includes(e.ref)), false);
  await wait('phone sees new balance', () => ctx.engine.view(co.id).ledgers.find((l) => l.name === 'Meera Bangles').balance === before.party - bill.total);
  const detail = await ctx.engine.voucher(co.id, e.voucherId);
  assert.deepEqual([detail.items.length, detail.items[0].disc, detail.items[0].gstRate, detail.amount], [2, 5, 3, bill.total]);
});

test('another state means IGST and the interstate sales ledger', async (t) => {
  const ctx = await setup(t), co = await ctx.company('Suvarna Jewels'), id = randomUUID();
  ctx.engine.add({ id, companyId: co.id, kind: 'sale', data: { date: today, party: 'Shringar Point', lines: [line(co.items[2], 10)] } });
  const e = await ctx.done(id), v = book(ctx, co.name).vouchers.at(-1);
  assert.equal(e.status, 'posted', e.error);
  assert.deepEqual(v.ledgers.map((l) => [l.name, l.amount]), [['Shringar Point', -103000], ['Output IGST', 3000]]);
  assert.equal(v.items[0].ledger, 'Interstate Sales');
});

test('bills without items, bills without GST, purchases, receipts and payments', async (t) => {
  const ctx = await setup(t), b = await ctx.company('Ratna Creations'), c = await ctx.company('Moti Trading'), a = await ctx.company('Suvarna Jewels');
  const run = async (co, kind, data) => { const id = randomUUID(); ctx.engine.add({ id, companyId: co.id, kind, data: { date: today, ...data } }); const e = await ctx.done(id); assert.equal(e.status, 'posted', e.error); return book(ctx, co.name).vouchers.at(-1); };
  let v = await run(b, 'sale', { party: 'Meera Bangles', lines: [{ amount: 1000.5, gstRate: 5 }, { amount: 200, gstRate: 18 }] });
  assert.equal(v.entryMode, 'Accounting Invoice');
  assert.equal(v.ledgers.find((l) => l.name === 'Job Work Income').amount, 120050);
  assert.equal(v.ledgers.find((l) => l.name === 'Output CGST').amount, 2501 + 1800);
  v = await run(c, 'sale', { party: 'Shringar Point', lines: [{ item: c.items[0].name, unit: c.items[0].unit, qty: 2, rate: 50, gstRate: 3 }] });
  assert.deepEqual(v.ledgers.map((l) => l.name), ['Shringar Point']); assert.equal(v.amount, -10000);
  const stock = book(ctx, a.name).items[0].qty;
  v = await run(a, 'purchase', { party: 'Om Casting Works', supplierBillNo: 'OC-77', lines: [line(a.items[0], 20)] });
  assert.equal(book(ctx, a.name).items[0].qty, stock + 20);
  assert.deepEqual([v.ref, v.amount, v.ledgers[0].bills[0].ref], ['OC-77', 206000, 'OC-77']);
  const due = a.bills.receivable[0], cash = balance(ctx, a.name, 'Cash');
  v = await run(a, 'receipt', { party: due.party, account: 'Cash', amount: -due.amount + 5000, against: [{ ref: due.ref, amount: -due.amount }] });
  assert.equal(balance(ctx, a.name, 'Cash'), cash + due.amount - 5000);
  assert.equal(book(ctx, a.name).pending.some((p) => p.ref === due.ref && p.party === due.party), false);
  v = await run(a, 'payment', { party: 'Om Casting Works', account: 'HDFC Bank', amount: 100000 });
  assert.deepEqual(v.ledgers.map((l) => [l.name, l.amount]), [['HDFC Bank', 100000], ['Om Casting Works', -100000]]);
});

test('a new party and a new item can be used on a bill straight away, and never overwrite an existing one', async (t) => {
  const ctx = await setup(t), co = await ctx.company('Suvarna Jewels'), ids = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  ctx.engine.add({ id: ids[0], companyId: co.id, kind: 'party', data: { name: 'ગૌરી & Sons', state: 'Maharashtra', phone: '9000000000' } });
  ctx.engine.add({ id: ids[1], companyId: co.id, kind: 'item', data: { name: 'Test ring', unit: 'Pcs', group: 'Rings', gstRate: 3, hsn: '7117' } });
  ctx.engine.add({ id: ids[2], companyId: co.id, kind: 'sale', data: { date: today, party: 'ગૌરી & Sons', lines: [{ item: 'Test ring', unit: 'Pcs', qty: 1, rate: 100, gstRate: 3 }] } });
  for (const id of ids.slice(0, 3)) { const e = await ctx.done(id); assert.equal(e.status, 'posted', e.error); }
  assert.equal(book(ctx, co.name).vouchers.at(-1).ledgers[1].name, 'Output IGST');
  const old = structuredClone(book(ctx, co.name).ledgers.find((l) => l.name === 'Payal Jewels'));
  ctx.engine.add({ id: ids[3], companyId: co.id, kind: 'party', data: { name: 'payal jewels', state: 'Goa' } });
  const e = await ctx.done(ids[3]);
  assert.equal(e.status, 'failed'); assert.match(e.error, /already in Tally/);
  assert.deepEqual(book(ctx, co.name).ledgers.find((l) => l.name === 'Payal Jewels'), old);
});

test('no bill is ever saved twice: lost replies, cut replies, double taps and restarts', async (t) => {
  const ctx = await setup(t, { timeout: 250 }), co = await ctx.company('Suvarna Jewels');
  const count = (ref) => ctx.tally.books.companies.flatMap((c) => c.vouchers).filter((v) => v.narration.includes(ref)).length;
  const sale = (id) => ({ id, companyId: co.id, kind: 'sale', data: { date: today, party: 'Meera Bangles', lines: [line(co.items[0], 1)] } });
  for (const fault of ['hangAfterSave', 'hangNextImport', 'cutImportReply', 'doubleTap']) {
    const id = randomUUID();
    if (fault in ctx.tally) ctx.tally[fault] = true;
    const first = ctx.engine.add(sale(id));
    if (fault === 'doubleTap') assert.equal(ctx.engine.add(sale(id)), first);
    const e = await ctx.done(id);
    assert.equal(e.status, 'posted', `${fault}: ${e.error}`); assert.equal(count(e.ref), 1, fault); assert.equal(e.number, book(ctx, co.name).vouchers.find((v) => v.narration.includes(e.ref)).no);
  }
  // The program is stopped after Tally saved the bill but before the answer came back.
  const id = randomUUID(); ctx.tally.hangAfterSave = true;
  ctx.engine.add(sale(id));
  await wait('sending', () => ctx.engine.entries.find((e) => e.id === id).status === 'sending' && count(ctx.engine.entries.find((e) => e.id === id).ref) === 1);
  const stopping = ctx.engine.stop(); ctx.engine = ctx.make();
  assert.equal(ctx.engine.entries.find((e) => e.id === id).status, 'checking');
  ctx.engine.start(); await stopping;
  const e = await ctx.done(id);
  assert.equal(e.status, 'posted'); assert.equal(count(e.ref), 1);
});

test('bills wait while Tally or the company is closed, and never land in another company', async (t) => {
  const ctx = await setup(t), co = await ctx.company('Suvarna Jewels'), id = randomUUID(), id2 = randomUUID();
  const sale = (x) => ({ id: x, companyId: co.id, kind: 'sale', data: { date: today, party: 'Meera Bangles', lines: [line(co.items[0], 1)] } });
  book(ctx, co.name).open = false;
  const total = () => ctx.tally.books.companies.reduce((s, c) => s + c.vouchers.length, 0), before = total();
  ctx.engine.add(sale(id));
  await wait('company seen closed', () => !ctx.engine.pulse().companies.find((c) => c.id === co.id).online);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(ctx.engine.entries[0].status, 'waiting'); assert.equal(total(), before);
  book(ctx, co.name).open = true;
  assert.equal((await ctx.done(id)).status, 'posted');
  // Closed between looking for the bill and sending it.
  const id3 = randomUUID();
  ctx.tally.onList = (type) => { if (type === 'Voucher' && ctx.engine.entries.some((e) => e.id === id3 && e.status === 'waiting')) { book(ctx, co.name).open = false; ctx.tally.onList = null; } };
  ctx.engine.add(sale(id3));
  await wait('closed mid-way', () => !book(ctx, co.name).open);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(total(), before + 1); assert.equal(ctx.engine.entries.find((e) => e.id === id3).status, 'waiting');
  book(ctx, co.name).open = true;
  assert.equal((await ctx.done(id3)).status, 'posted');
  await ctx.tally.close();
  await wait('offline', () => !ctx.engine.pulse().companies.some((c) => c.online));
  ctx.engine.add(sale(id2)); await new Promise((r) => setTimeout(r, 150));
  assert.equal(ctx.engine.entries.find((e) => e.id === id2).status, 'waiting');
  await new Promise((r) => ctx.tally.server.listen(ctx.port, '127.0.0.1', r));
  assert.equal((await ctx.done(id2)).status, 'posted'); assert.equal(total(), before + 3);
});

test("Tally's refusals reach the phone in words, and a refused entry can be taken back", async (t) => {
  const ctx = await setup(t), co = await ctx.company('Suvarna Jewels'), id = randomUUID();
  book(ctx, co.name).ledgers = book(ctx, co.name).ledgers.filter((l) => l.name !== 'Payal Jewels');
  ctx.engine.add({ id, companyId: co.id, kind: 'sale', data: { date: today, party: 'Payal Jewels', lines: [line(co.items[0], 1)] } });
  const e = await ctx.done(id);
  assert.deepEqual([e.status, e.error], ['failed', "Ledger 'Payal Jewels' does not exist!"]);
  assert.equal(ctx.engine.remove(id), true);
  assert.throws(() => ctx.engine.add({ id: randomUUID(), companyId: co.id, kind: 'sale', data: { date: today, party: 'Meera Bangles', total: 1, lines: [line(co.items[0], 1)] } }), /do not match/);
  assert.throws(() => ctx.engine.add({ id: randomUUID(), companyId: co.id, kind: 'party', data: { name: 'X', gstin: '24AAACT1234A1Z9' } }), /GSTIN is not valid/);
});

test('one company open on two PCs is read once, and companies on different PCs are all found', async (t) => {
  const ctx = await setup(t), { Books } = await import('../mock/books.js');
  const second = mockTally(new Books({ companies: [ctx.tally.books.companies[0], { ...structuredClone(ctx.tally.books.companies[2]), name: 'Fourth Company', guid: 'sample-99' }] })), port = await second.listen();
  t.after(() => second.close());
  await ctx.company('Moti Trading');
  ctx.engine.setPcs([{ host: '127.0.0.1', port: ctx.port }, { host: '127.0.0.1', port }]);
  await ctx.company('Fourth Company');
  assert.equal(ctx.engine.pulse().companies.length, 4);
  await ctx.tally.close();
  await wait('the second PC takes over', () => { const c = ctx.engine.pulse().companies; return c.find((x) => x.name === 'Suvarna Jewels').online && !c.find((x) => x.name === 'Moti Trading').online; });
});

test('read only: nothing is written to Tally until the owner turns entries on', async (t) => {
  const ctx = await setup(t), co = await ctx.company('Suvarna Jewels'), sale = () => ({ id: randomUUID(), companyId: co.id, kind: 'sale', data: { date: today, party: 'Meera Bangles', lines: [line(co.items[0], 1)] } });
  // One entry is already waiting when read only is turned on.
  book(ctx, co.name).open = false; await wait('closed', () => !ctx.engine.pulse().companies.find((c) => c.id === co.id).online);
  const early = sale(); ctx.engine.add(early); ctx.engine.setAllowEntries(false); book(ctx, co.name).open = true;
  await wait('open again', () => ctx.engine.pulse().companies.find((c) => c.id === co.id).online);
  for (const kind of ['sale', 'party', 'item', 'receipt']) assert.throws(() => ctx.engine.add({ ...sale(), kind }), /Read only is on/);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(ctx.tally.imports, 0);
  const restarted = ctx.make(); assert.equal(restarted.allowEntries, false, 'stays read only after a restart');
  const fresh = new Engine({ store: new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'tm-test-'))) }); assert.equal(fresh.allowEntries, false, 'a new installation starts read only');
  ctx.engine.setAllowEntries(true);
  assert.equal((await ctx.done(early.id)).status, 'posted'); assert.equal(ctx.tally.imports, 1);
});
