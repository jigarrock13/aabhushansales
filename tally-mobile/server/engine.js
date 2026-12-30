// Keeps a fresh copy of every open company, and delivers entries from the phone into Tally exactly once.
import { createHash, randomBytes } from 'node:crypto';
import { Tally, TallyError } from './tally.js';
import { buildEntry, EntryError } from './build.js';
import { classify, suggestSettings, baseType } from './setup.js';
import { todayIso, addDays, entryRef } from '../shared/gst.js';

// While the phone is open Tally is asked every few seconds whether anything changed; otherwise now and then.
const WATCHED_MS = 2500, UNWATCHED_MS = 15000, FULL_REFRESH_MS = 10 * 60e3, ALL_MONTHS_MS = 6 * 3600e3;
const KINDS = ['sale', 'purchase', 'receipt', 'payment', 'party', 'item'];

export class Engine {
  constructor({ store, idleMs = null, timeout, log = () => {} }) {
    Object.assign(this, { store, idleMs, timeout, log, companies: new Map(), pcs: [], loops: new Map(), stopped: false, run: randomBytes(4).toString('hex'), count: 0, listeners: new Set(), watchedAt: 0 });
    for (const file of store.list('companies')) {
      const c = store.read(file, null);
      if (c?.id) this.companies.set(c.id, { ...c, online: false, pc: null });
    }
    this.entries = store.read('entries.json', []);
    // Anything that was on its way when the program stopped must be looked up in Tally, not sent again.
    for (const e of this.entries) if (e.status === 'sending') e.status = 'checking';
    // Until the owner turns entries on, this program only reads. Nothing is ever written to Tally.
    this.allowEntries = store.read('config.json', {}).allowEntries === true;
    this.setPcs(store.read('config.json', {}).pcs ?? [{ host: 'localhost', port: 9000 }], false);
  }

  setPcs(list, save = true) {
    const old = new Map(this.pcs.map((p) => [p.key, p]));
    this.pcs = list.map(({ host, port }) => {
      const t = new Tally({ host, port, ...(this.timeout ? { timeout: this.timeout } : {}) });
      return old.get(t.key) ?? Object.assign(t, { status: 'Connecting', open: [] });
    });
    for (const p of old.values()) if (!this.pcs.includes(p)) for (const c of this.companies.values()) if (c.pc === p) this.#setOpen(c, null);
    if (save) this.store.write('config.json', { ...this.store.read('config.json', {}), pcs: this.pcs.map(({ host, port }) => ({ host, port })) });
    if (this.started) this.start();
  }

  start() {
    this.started = true;
    for (const pc of this.pcs) if (!this.loops.has(pc)) this.loops.set(pc, this.#loop(pc));
  }
  async stop() { this.stopped = true; this.wake(); await Promise.allSettled(this.loops.values()); }
  wake() { for (const pc of this.pcs) pc.wake?.(); }

  /** Changes whenever anything the phone shows has changed. */
  get rev() { return `${this.run}.${this.count}`; }
  #touch() { this.count++; for (const l of this.listeners) l(); }
  #setOpen(c, pc) { const online = Boolean(pc), moved = c.online !== online; c.online = online; c.pc = pc; if (moved) this.#touch(); }
  /** Waits until something changes, or the time is up. */
  waitForChange(seen, ms) {
    if (seen !== this.rev) return Promise.resolve();
    return new Promise((resolve) => { const done = () => { clearTimeout(t); this.listeners.delete(done); resolve(); }, t = setTimeout(done, ms); this.listeners.add(done); });
  }
  /** The phone is looking: check Tally now if it has been a while, and often from here on. */
  watched() { const away = Date.now() - this.watchedAt > 40e3; this.watchedAt = Date.now(); if (away) this.wake(); }

  async #loop(pc) {
    while (!this.stopped && this.pcs.includes(pc)) {
      pc.again = false;
      try { await this.#visit(pc); } catch (e) {
        pc.status = e.message; pc.open = [];
        for (const c of this.companies.values()) if (c.pc === pc) this.#setOpen(c, null);
        if (!(e instanceof TallyError)) this.log(e);
      }
      if (pc.again || this.stopped) continue;
      await new Promise((resolve) => { const t = setTimeout(resolve, this.idleMs ?? (Date.now() - this.watchedAt < 40e3 ? WATCHED_MS : UNWATCHED_MS)); pc.wake = () => { pc.again = true; clearTimeout(t); resolve(); }; });
    }
    this.loops.delete(pc);
  }

  async #visit(pc) {
    const open = await pc.companies();
    pc.status = 'Connected'; pc.open = open.map((c) => c.name); pc.seenAt = Date.now();
    const here = new Set();
    for (const row of open) {
      const id = createHash('sha256').update(`${row.guid}|${row.name}`).digest('hex').slice(0, 12);
      let c = this.companies.get(id);
      if (!c) this.companies.set(id, c = { id, name: row.name, version: 0, order: this.companies.size });
      // The same company can be open on several PCs that share one data folder: the first one found serves it.
      if (c.pc && c.pc !== pc && c.online && this.pcs.includes(c.pc)) continue;
      here.add(c); this.#setOpen(c, pc);
      await this.#refreshIfNeeded(c, row);
      await this.#deliver(c);
    }
    for (const c of this.companies.values()) if (c.pc === pc && !here.has(c)) this.#setOpen(c, null);
  }

  async #refreshIfNeeded(c, row) {
    const tracked = /\d/.test(row.stamp);
    const age = Date.now() - (c.syncedAt ?? 0);
    if (c.syncedAt && !c.force && c.stamp === row.stamp && age < (tracked ? FULL_REFRESH_MS : 60e3)) return;
    // On a large company one refresh takes Tally a while. Leave it free at least four times as long.
    if (c.syncedAt && !c.force && age < (c.tookMs ?? 0) * 4) return;
    await this.refresh(c, row);
  }

  async refresh(c, row) {
    const t0 = Date.now(), pc = c.pc, name = c.name, today = todayIso();
    const mastersChanged = !c.info || c.masters !== row.masters || !row.masters || c.force;
    c.force = false;
    if (mastersChanged) {
      c.info = await pc.companyDetails(name);
      c.groups = await pc.groups(name);
      c.voucherTypes = await pc.voucherTypes(name);
      c.godowns = await pc.names('Godown', name);
      c.units = await pc.names('Unit', name);
      c.stockGroups = await pc.names('StockGroup', name);
    }
    const ledgers = classify(await pc.ledgers(name), c.groups);
    const items = await pc.stockItems(name);

    // Twelve months of vouchers. Old months rarely change, so usually only the last two are read again.
    const months = [];
    for (let i = 11, [y, m] = today.split('-').map(Number); i >= 0; i--) months.push(new Date(Date.UTC(y, m - 1 - i, 1)).toISOString().slice(0, 7));
    const allMonths = !c.byMonth || Date.now() - (c.allMonthsAt ?? 0) > ALL_MONTHS_MS || c.forceMonths;
    const byMonth = {};
    for (const month of months) {
      const recent = months.indexOf(month) >= 10;
      const from = `${month}-01`, to = addDays(addDays(from, 31).slice(0, 8) + '01', -1);
      byMonth[month] = !allMonths && !recent && c.byMonth[month] ? c.byMonth[month] : await pc.vouchers(name, from, to);
    }
    if (allMonths) { c.allMonthsAt = Date.now(); c.forceMonths = false; }

    const bills = {};
    for (const side of ['receivable', 'payable']) {
      try { bills[side] = await pc.pendingBills(name, side, today); } catch (e) { if (e.kind !== 'refused') throw e; bills[side] = []; }
    }
    Object.assign(c, { ledgers, items, byMonth, bills });
    if (!c.settings) {
      const recentIds = (base, n) => Object.values(byMonth).flat().filter((v) => !v.cancelled && v.id && baseType(v.type, c.voucherTypes) === base).slice(-n).map((v) => v.id);
      const ids = [...recentIds('Sales', 12), ...recentIds('Purchase', 6)];
      const details = ids.length ? await pc.voucherDetails(name, ids) : [];
      c.settings = suggestSettings(c, details);
      c.settings.invoice.name = name;
    }
    Object.assign(c, { stamp: row.stamp, masters: row.masters, syncedAt: Date.now(), tookMs: Date.now() - t0 });
    this.#changed(c);
  }

  #changed(c) {
    c.version = Math.max(Date.now(), (c.version ?? 0) + 1);
    const { pc, online, force, ...rest } = c;
    this.store.write(`companies/${c.id}.json`, rest);
    this.#touch();
  }

  /** What the phone sees of a company. */
  view(id) {
    const c = this.companies.get(id);
    if (!c?.syncedAt) return null;
    return { id, name: c.name, order: c.order, version: c.version, syncedAt: c.syncedAt, info: c.info, ledgers: c.ledgers, items: c.items, units: c.units, stockGroups: c.stockGroups, godowns: c.godowns,
      voucherTypes: c.voucherTypes.map((t) => ({ ...t, base: baseType(t.name, c.voucherTypes) })), vouchers: Object.values(c.byMonth).flat(), bills: c.bills, settings: c.settings };
  }
  pulse() {
    return { now: Date.now(), rev: this.rev, allowEntries: this.allowEntries, companies: [...this.companies.values()].sort((a, b) => a.order - b.order).map((c) => ({ id: c.id, name: c.name, order: c.order, online: Boolean(c.online), version: c.version, syncedAt: c.syncedAt ?? null })),
      entries: this.entries.slice(-300).map(({ data, ...e }) => e) };
  }
  setAllowEntries(on) {
    this.allowEntries = on === true;
    this.store.write('config.json', { ...this.store.read('config.json', {}), allowEntries: this.allowEntries });
    this.#touch(); this.wake();
  }
  requestRefresh() { for (const c of this.companies.values()) { c.force = true; c.forceMonths = true; } this.wake(); }

  saveSettings(id, settings) {
    const c = this.companies.get(id);
    if (!c?.settings) throw new EntryError('This company has not been read from Tally yet.');
    const known = Object.fromEntries(Object.entries(settings ?? {}).filter(([k, v]) => k in c.settings && typeof v === typeof c.settings[k]));
    c.settings = { ...c.settings, ...known, checked: true };
    this.#changed(c);
    return c.settings;
  }

  async voucher(id, voucherId) {
    const c = this.companies.get(id);
    if (!c?.online) throw new TallyError('offline', `${c?.name ?? 'This company'} is not open in Tally right now.`);
    const [v] = await c.pc.voucherDetails(c.name, [Number(voucherId)]);
    if (!v) throw new EntryError('This entry is no longer in Tally.');
    return v;
  }

  // ---- entries from the phone ----

  add({ id, companyId, kind, data }) {
    if (!/^[0-9a-f-]{36}$/i.test(id ?? '') || !KINDS.includes(kind) || typeof data !== 'object' || !data) throw new EntryError('This entry is not complete.');
    const known = this.entries.find((e) => e.id === id);
    if (!known && !this.allowEntries) throw new EntryError('Read only is on, so nothing was sent to Tally. Turn on entries in Settings first.');
    if (known) return known; // the phone asked twice; it is the same entry
    const c = this.companies.get(companyId);
    if (!c?.settings) throw new EntryError('This company has not been read from Tally yet.');
    const built = buildEntry({ id, kind, data }, this.#forBuild(c), c.settings);
    const entry = { id, companyId, kind, data, ref: entryRef(id), title: data.party || data.name, total: built.total ?? 0, date: data.date ?? todayIso(), createdAt: Date.now(), status: 'waiting', attempts: 0 };
    this.entries.push(entry);
    this.#saveEntries();
    this.wake();
    return entry;
  }
  #forBuild(c) {
    const newParties = this.entries.filter((e) => e.companyId === c.id && e.kind === 'party' && e.status !== 'failed')
      .map((e) => ({ name: e.data.name, billWise: true, gstin: e.data.gstin, state: e.data.state, address: e.data.address, regType: e.data.gstin ? 'Regular' : 'Unregistered' }));
    return { ...c, newParties };
  }
  #saveEntries() {
    const old = Date.now() - 120 * 864e5;
    this.entries = this.entries.filter((e) => e.status !== 'posted' || e.createdAt > old);
    this.store.write('entries.json', this.entries);
    this.#touch();
  }
  retry(id) {
    const e = this.entries.find((x) => x.id === id);
    if (e?.status === 'failed') { e.status = e.attempts ? 'checking' : 'waiting'; e.attempts = Math.min(e.attempts, 1); delete e.error; delete e.unsure; this.#saveEntries(); this.wake(); }
    return e;
  }
  /** Only an entry that is certainly not in Tally can be taken back. */
  remove(id) {
    const e = this.entries.find((x) => x.id === id);
    if (!e) return true;
    if (e.status !== 'failed' && !(e.status === 'waiting' && !e.attempts)) return false;
    this.entries = this.entries.filter((x) => x !== e);
    this.#saveEntries();
    return true;
  }

  async #deliver(c) {
    const due = () => this.allowEntries && this.entries.find((e) => e.companyId === c.id && ['waiting', 'checking'].includes(e.status));
    let posted = 0;
    for (let e = due(); e && !this.stopped; e = due()) {
      try { await this.#deliverOne(c, e); } catch (err) {
        if (err instanceof EntryError || err.kind === 'refused') { e.status = 'failed'; e.error = err.message; }
        else {
          // Not reached: still waiting. Reached but no clear answer: must be looked up before anything else.
          e.status = err.kind === 'offline' && e.status !== 'checking' && e.status !== 'sending' ? 'waiting' : 'checking';
          e.note = err.message;
          this.#saveEntries();
          throw err;
        }
      }
      delete e.note;
      this.#saveEntries();
      if (e.status === 'posted') posted++;
    }
    if (posted) c.pc.again = true; // read the new balances straight away
  }

  async #deliverOne(c, e) {
    const pc = c.pc, built = buildEntry(e, this.#forBuild(c), c.settings);
    if (built.master) {
      const exists = (await pc.names(built.master, c.name)).some((n) => n.toLowerCase() === built.name.toLowerCase());
      // Tally silently overwrites a party or item that already exists, so a first attempt stops here.
      if (exists && !e.attempts) throw new EntryError(`"${built.name}" is already in Tally. Choose it from the list instead.`);
      if (exists) { e.status = 'posted'; e.postedAt = Date.now(); return; }
    } else {
      const found = await this.#find(pc, c, e, built);
      if (found) return this.#markPosted(e, found, built);
      if (e.attempts >= 3) { e.unsure = true; throw new EntryError(`Tally did not confirm this entry after ${e.attempts} tries. Look for "${e.ref}" in the Day Book in Tally. If it is not there, send this again.`); }
    }
    // Checked at the last moment: Tally can post into whichever company is open if the named one has just been closed.
    if (!(await pc.companies()).some((x) => x.name === c.name)) throw new TallyError('offline', `${c.name} was closed in Tally.`);
    if (!this.allowEntries) return; // turned off while this entry was being checked
    e.attempts++; e.status = 'sending';
    this.#saveEntries();
    let result;
    try { result = await pc.import(built.kind, c.name, built.xml); } catch (err) {
      if (err.kind === 'offline') { e.attempts--; e.status = 'waiting'; }
      throw err;
    }
    if (built.master) { e.status = 'posted'; e.postedAt = Date.now(); return; }
    // Read it back, so "saved" on the phone means it is really there with this number.
    // From here on Tally has said yes, so whatever the read-back does, this entry is never sent again.
    let found;
    try { found = await this.#find(pc, c, e, built) ?? (result.voucherId ? (await pc.voucherDetails(c.name, [result.voucherId]))[0] : null); } catch { /* reported below */ }
    if (found) return this.#markPosted(e, { ...found, id: found.id || result.voucherId }, built);
    Object.assign(e, { status: 'posted', postedAt: Date.now(), voucherId: result.voucherId, number: '', warning: 'Tally accepted this entry, but it could not be read back. Check it in the Day Book in Tally.' });
  }

  async #find(pc, c, e, built) {
    return (await pc.vouchers(c.name, built.date, built.date)).find((v) => v.narration.includes(`[${e.ref}]`));
  }
  #markPosted(e, v, built) {
    Object.assign(e, { status: 'posted', postedAt: Date.now(), voucherId: v.id, number: v.no });
    if (v.amount && built.total && v.amount !== built.total) e.warning = `Tally shows ${(v.amount / 100).toFixed(2)} for this entry, not ${(built.total / 100).toFixed(2)}. Check it in Tally.`;
  }
}
