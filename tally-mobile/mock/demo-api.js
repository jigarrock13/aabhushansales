// The helper's side of the app, played in the browser with invented books. Used only by the online preview.
import { Books } from './books.js';
import { classify, suggestSettings, baseType, taxLedger } from '../server/setup.js';
import { computeBill, sameState, entryRef, rupeesText, todayIso } from '../shared/gst.js';
import { ApiError } from '../web/api.js';

export function demoApi() {
  let allowed = true;
  const books = new Books(), entries = [], settings = new Map(), views = new Map();
  const find = (id) => books.companies.find((c) => c.guid === id);
  const detail = (v) => ({ ...v, amount: Math.abs(v.amount), placeOfSupply: '', gstin: '', address: '', ref: v.ref ?? '', cancelled: false, ledgers: v.ledgers.map((l) => ({ ...l, bills: l.bills ?? [] })) });

  function view(c) {
    const stamp = `${c.voucherAlter}/${c.masterAlter}/${settings.get(c.guid)?.saved ?? 0}`, old = views.get(c.guid);
    if (old?.stamp === stamp) return old.view;
    const types = c.types.map((t) => ({ ...t, active: true })), info = { state: c.state, gstin: c.gstin, address: c.address.join('\n'), phone: c.phone };
    const ledgers = classify(c.ledgers.map((l) => ({ name: l.name, group: l.group, balance: l.opening, billWise: l.billWise, gstin: l.gstin ?? '', state: l.state ?? '', phone: l.phone ?? '', address: (l.address ?? []).join('\n'), dutyHead: l.dutyHead ?? '', rate: 0 })), c.groups);
    if (!settings.has(c.guid)) { const s = suggestSettings({ ledgers, voucherTypes: types, godowns: c.godowns, info }, c.vouchers.filter((v) => ['Sales', 'Purchase'].includes(baseType(v.type, types))).slice(-30).map(detail)); s.invoice.name = c.name; settings.set(c.guid, { saved: 0, value: s }); }
    const v = { id: c.guid, name: c.name, order: books.companies.indexOf(c), version: Date.now() + Math.random(), syncedAt: Date.now(), info, ledgers, units: c.units, stockGroups: c.stockGroups, godowns: c.godowns, settings: settings.get(c.guid).value,
      items: c.items.map((i) => ({ name: i.name, group: i.group, unit: i.unit, qty: i.qty, value: Math.max(0, Math.round(i.qty * i.price * 62)), gstRate: i.gstRate, hsn: i.hsn })), voucherTypes: types.map((t) => ({ ...t, base: baseType(t.name, types) })),
      vouchers: c.vouchers.map((x) => ({ id: x.id, date: x.date, type: x.type, no: x.no, party: x.party, amount: Math.abs(x.amount), cancelled: false, optional: false, narration: x.narration, ref: x.ref ?? '' })), bills: { receivable: c.pending.filter((b) => b.amount < 0), payable: c.pending.filter((b) => b.amount > 0) } };
    views.set(c.guid, { stamp, view: v });
    return v;
  }

  function post(c, e) {
    const d = e.data, s = settings.get(c.guid).value, note = [d.narration, `[${e.ref}]`].filter(Boolean).join(' ');
    if (e.kind === 'party') { c.ledgers.push({ name: d.name, group: d.supplier ? 'Sundry Creditors' : 'Sundry Debtors', opening: 0, billWise: true, state: d.state, gstin: d.gstin, phone: d.phone, address: (d.address ?? '').split('\n').filter(Boolean) }); c.masterAlter++; return {}; }
    if (e.kind === 'item') { c.items.push({ name: d.name, group: d.group, unit: d.unit, price: 0, qty: 0, gstRate: d.gstRate, hsn: d.hsn }); c.masterAlter++; return {}; }
    if (e.kind === 'receipt' || e.kind === 'payment') return books.money(c, { ...d, receipt: e.kind === 'receipt', narration: note });
    const sale = e.kind === 'sale', side = sale ? s.sales : s.purchase, inter = s.gst && !sameState(d.placeOfSupply, s.state), b = computeBill({ lines: d.lines, gst: s.gst, interState: inter, roundToRupee: s.roundToRupee });
    const income = inter ? side.interLedger : side.ledger, sign = sale ? 1 : -1, no = sale ? books.number(c) : String(c.nextId), ref = sale ? no : d.supplierBillNo || e.ref, items = d.lines[0].item, sums = new Map(), add = (n, a) => a && sums.set(n, (sums.get(n) ?? 0) + sign * a);
    if (!items) for (const l of b.lines) add(l.ledger || income, l.taxable);
    for (const x of b.slabs) for (const h of ['cgst', 'sgst', 'igst']) add(taxLedger(side, h, h === 'igst' ? x.rate : x.rate / 2), x[h]);
    add(s.roundOff, b.roundOff);
    return books.save(c, { type: side.type, date: d.date, no, ref: sale ? '' : ref, party: d.party, amount: -sign * b.total, narration: note, ledgers: [{ name: d.party, amount: -sign * b.total, bills: [{ ref, type: 'New Ref', amount: -sign * b.total }] }, ...[...sums].map(([name, amount]) => ({ name, amount }))],
      items: items ? b.lines.map((l) => ({ name: l.item, qty: l.qty, unit: l.unit, rate: l.rate, disc: l.disc, amount: l.taxable, ledger: income, hsn: l.hsn, gstRate: s.gst ? l.gstRate : null })) : [] });
  }

  // Someone at the office makes a bill now and then, so the live figures can be seen moving.
  let left = 6;
  const office = () => { const c = books.companies[left % 3], v = c.vouchers.filter((x) => baseType(x.type, c.types) === 'Sales').at(-(3 + left)); const party = c.ledgers.find((l) => l.name === v.party); books.bill(c, { party: v.party, date: todayIso(), inter: c.gst && !sameState(party.state, c.state), lines: v.items.length ? v.items.map((i) => ({ item: i.name, qty: i.qty, unit: i.unit, rate: i.rate, gstRate: i.gstRate, hsn: i.hsn })) : [{ amount: 14500, gstRate: 5 }] }); if (--left) setTimeout(office, 45000); };
  setTimeout(office, 20000);

  const need = (id) => { const c = find(id); if (!c) throw new ApiError(404, 'Not found.'); return c; };
  return {
    async pair() {}, async refresh() {}, async allowEntries(on) { allowed = on; },
    async pulse() { return structuredClone({ now: Date.now(), allowEntries: allowed, companies: books.companies.map((c) => { const v = view(c); return { id: v.id, name: v.name, order: v.order, online: true, version: v.version, syncedAt: v.syncedAt }; }), entries: entries.map(({ data, ...e }) => e) }); },
    async company(id) { return structuredClone(view(need(id))); },
    async voucher(id, voucherId) { await new Promise((r) => setTimeout(r, 350)); const v = need(id).vouchers.find((x) => x.id === voucherId); if (!v) throw new ApiError(422, 'This entry is no longer in Tally.'); return structuredClone(detail(v)); },
    async saveSettings(id, value) { const s = settings.get(id); settings.set(id, { saved: s.saved + 1, value: { ...s.value, ...structuredClone(value), checked: true } }); return structuredClone(settings.get(id).value); },
    async addEntry({ id, companyId, kind, data }) {
      if (entries.some((e) => e.id === id)) return {};
      const e = { id, companyId, kind, data, ref: entryRef(id), title: data.party || data.name, total: data.total ?? data.amount ?? 0, date: data.date ?? todayIso(), createdAt: Date.now(), status: 'waiting' };
      entries.push(e);
      setTimeout(() => { try { const v = post(need(companyId), e); Object.assign(e, { status: 'posted', number: v.no ?? '', voucherId: v.id }); if (v.amount && Math.abs(v.amount) !== e.total) e.warning = `Tally shows ${rupeesText(Math.abs(v.amount))}.`; } catch (err) { Object.assign(e, { status: 'failed', error: err.message }); } }, 1100);
      return {};
    },
    async retryEntry() {}, async removeEntry(id) { const i = entries.findIndex((e) => e.id === id); if (i >= 0) entries.splice(i, 1); },
  };
}
