// The app's state, and the loop that keeps it in step with the Tally computer.
import { entryRef } from './shared/gst.js';

export function createStore(api, db) {
  let state = { ready: false, paired: true, link: 'connecting', pulse: { companies: [], entries: [] }, data: {}, selected: 'all', outbox: [], rates: {}, checkedAt: null };
  const listeners = new Set();
  const set = (patch) => { state = { ...state, ...patch }; for (const l of listeners) l(); };
  let running = null, queued = null, held = null, timer = null, lastFull = 0;

  // Every change starts from the newest list and is made in one step; only the writing to disk takes time, one after another.
  // Otherwise two changes at the same moment could each save their own version and drop the other's bill.
  let writing = Promise.resolve();
  const changeOutbox = (change) => {
    set({ outbox: change(state.outbox) });
    writing = writing.catch(() => {}).then(() => db.set('outbox', state.outbox));
    return writing;
  };
  const patchOutbox = (id, patch) => changeOutbox((list) => list.map((e) => (e.id === id ? { ...e, ...patch } : e)));

  async function load() {
    const [pulse, outbox, selected, rates] = await Promise.all(['pulse', 'outbox', 'selected', 'rates'].map((k) => db.get(k).catch(() => undefined)));
    const data = {};
    for (const c of pulse?.companies ?? []) { const v = await db.get(`company:${c.id}`).catch(() => null); if (v) data[c.id] = v; }
    // Until the computer answers, nothing is known to be open.
    const old = pulse ? { ...pulse, companies: pulse.companies.map((c) => ({ ...c, online: false })) } : state.pulse;
    set({ ready: true, pulse: old, checkedAt: pulse?.now ?? null, data, outbox: outbox ?? [], selected: selected && (selected === 'all' || data[selected]) ? selected : 'all', rates: rates ?? {} });
  }

  /** Bills the computer does not have. Handing one over twice is harmless: the computer knows it by its id. */
  const undelivered = (pulse) => { const there = new Set(pulse.entries.map((e) => e.id)); return state.outbox.filter((e) => !e.error && !there.has(e.id)); };
  async function handOver(pulse) {
    for (const e of undelivered(pulse)) {
      try { await api.addEntry({ id: e.id, companyId: e.companyId, kind: e.kind, data: e.data }); await patchOutbox(e.id, { sent: true }); }
      catch (err) { if (err.status === 422) await patchOutbox(e.id, { error: err.message }); else throw err; }
    }
  }

  /** Waits for news from the computer. Stops at once when the app has something to do. */
  async function holdForNews() {
    const h = held = new AbortController(), late = setTimeout(() => h.abort(new Error('late')), 32e3);
    try { return await api.pulse(state.pulse.rev, h.signal); } catch (err) { if (h.signal.aborted && h.signal.reason?.message !== 'late') return null; throw err; } finally { clearTimeout(late); held = null; }
  }
  async function syncOnce(wait) {
    try {
      let pulse = wait && state.link === 'live' && state.pulse.rev && !undelivered(state.pulse).length ? await holdForNews() : await api.pulse();
      if (!pulse) return;
      set({ paired: true, link: 'live' });
      if (undelivered(pulse).length) { await handOver(pulse); pulse = await api.pulse(); }
      const data = { ...state.data };
      let changed = false;
      for (const c of pulse.companies) if (c.syncedAt && data[c.id]?.version !== c.version) { data[c.id] = await api.company(c.id); changed = true; await db.set(`company:${c.id}`, data[c.id]).catch(() => {}); }
      set({ pulse, checkedAt: pulse.now, ...(changed ? { data } : {}) });
      if (changed || Date.now() - lastFull > 60e3) { lastFull = Date.now(); await db.set('pulse', pulse).catch(() => {}); }
      // Once Tally has a bill, the phone's own copy has done its job.
      const done = new Set(pulse.entries.filter((e) => e.status === 'posted').map((e) => e.id));
      if (state.outbox.some((e) => done.has(e.id))) await changeOutbox((list) => list.filter((e) => !done.has(e.id)));
    } catch (err) {
      if (err.status === 401) set({ paired: false, link: 'offline' });
      else set({ link: 'offline', pulse: { ...state.pulse, companies: state.pulse.companies.map((c) => ({ ...c, online: false })) } });
    }
  }
  const busy = () => entries().some((e) => ['phone', 'waiting', 'sending', 'checking'].includes(e.status));
  const run = (wait) => (running = syncOnce(wait).finally(() => {
    running = null; clearTimeout(timer);
    if (!globalThis.document?.hidden) timer = setTimeout(() => run(true), state.link !== 'live' ? 4000 : state.pulse.rev ? 100 : busy() ? 1500 : 5000);
  }));
  /** A fresh look right now. If one is already under way, another follows it, so nothing just saved is missed. */
  function sync() {
    clearTimeout(timer);
    if (!running) return run(false);
    held?.abort();
    return (queued ??= running.then(() => { queued = null; clearTimeout(timer); return running ?? run(false); }));
  }

  /** Every entry made on this phone, with where it has got to. */
  function entries() {
    const local = new Map(state.outbox.map((e) => [e.id, e])), server = new Map(state.pulse.entries.map((e) => [e.id, e]));
    const all = [...server.values()].map((e) => ({ ...e, data: local.get(e.id)?.data }));
    for (const e of local.values()) if (!server.has(e.id)) all.push({ ...e, status: e.error ? 'failed' : 'phone' });
    return all.sort((a, b) => b.createdAt - a.createdAt);
  }

  return {
    get: () => state, entries, sync, api, db,
    subscribe: (l) => { listeners.add(l); return () => listeners.delete(l); },
    async start() {
      await load();
      navigator.storage?.persist?.().catch(() => {});
      document.addEventListener('visibilitychange', () => (document.hidden ? (clearTimeout(timer), held?.abort()) : sync()));
      window.addEventListener('online', sync);
      sync();
    },
    select(id) { set({ selected: id }); db.set('selected', id).catch(() => {}); },
    async pair(code) { await api.pair(code, /iPhone|iPad/.exec(navigator.userAgent)?.[0] ?? 'Phone'); set({ paired: true, link: 'connecting' }); await sync(); },
    async refresh() { try { await api.refresh(); } catch { /* sync reports it */ } await sync(); },
    /** The bill is safely on the phone before this returns; everything after can fail and be tried again. */
    async addEntry({ companyId, kind, data, total }) {
      const id = crypto.randomUUID(), e = { id, companyId, kind, data, ref: entryRef(id), title: data.party || data.name, total: total ?? 0, date: data.date, createdAt: Date.now(), sent: false };
      try { await changeOutbox((list) => [...list, e]); } catch (err) { changeOutbox((list) => list.filter((x) => x.id !== id)).catch(() => {}); throw err; }
      if (kind === 'sale') { const rates = { ...state.rates }; for (const l of data.lines) if (l.item) rates[`${companyId}|${l.item}`] = { rate: l.rate, disc: l.disc }; set({ rates }); db.set('rates', rates).catch(() => {}); }
      sync();
      return id;
    },
    async retryEntry(e) { if (state.outbox.some((x) => x.id === e.id && !x.sent)) await patchOutbox(e.id, { error: undefined }); else await api.retryEntry(e.id); await sync(); },
    async removeEntry(e) { const local = state.outbox.find((x) => x.id === e.id); if (!local || local.sent || state.pulse.entries.some((x) => x.id === e.id)) await api.removeEntry(e.id); await changeOutbox((list) => list.filter((x) => x.id !== e.id)); set({ pulse: { ...state.pulse, entries: state.pulse.entries.filter((x) => x.id !== e.id) } }); sync(); },
    readOnly: () => state.pulse.allowEntries === false,
    async allowEntries(on) { await api.allowEntries(on); set({ pulse: { ...state.pulse, allowEntries: on } }); await sync(); },
    async saveSettings(id, settings) { const saved = await api.saveSettings(id, settings); const data = { ...state.data, [id]: { ...state.data[id], settings: saved } }; set({ data }); sync(); },
    async voucher(companyId, v) {
      const key = `voucher:${companyId}:${v.id}`;
      try { const d = await api.voucher(companyId, v.id); db.set(key, d).catch(() => {}); return d; } catch (err) { const old = await db.get(key).catch(() => null); if (old) return old; throw err; }
    },
  };
}
