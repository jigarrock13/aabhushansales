import { html, useState, useMemo, useEffect, useRef, useApp, Section, Segments, Row, Icon, Field, Input, NumberInput, Picker, Chooser, Toggle, Page, cloth } from '../ui.js';
import { figures } from '../figures.js';
import { rs, rs2, qty, fullDate, count } from '../format.js';
import { computeBill, sameState, todayIso, toPaise, checkGstin, STATE_NAMES } from '../shared/gst.js';

const RATES = [0, 0.25, 1.5, 3, 5, 12, 18, 28, 40];
let lineKey = 0;
const blank = (settings) => ({ key: ++lineKey, amount: '', gstRate: settings.gst ? settings.gstRate : 0 });

/** Parties in Tally, plus any made on this phone that Tally has not confirmed yet. */
function useParties(d, kinds) {
  const { entries } = useApp();
  return useMemo(() => {
    const known = new Set(d.ledgers.map((l) => l.name));
    const fresh = entries().filter((e) => e.kind === 'party' && e.companyId === d.id && e.status !== 'failed' && e.data && !known.has(e.data.name)).map((e) => ({ ...e.data, kind: e.data.supplier ? 'supplier' : 'customer', balance: 0, billWise: true, fresh: true }));
    return [...fresh, ...d.ledgers].filter((l) => kinds.includes(l.kind)).sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind) || a.name.localeCompare(b.name));
  }, [d, entries().length]);
}
const partyOption = (l) => ({ value: l.name, title: l.name, sub: l.fresh ? 'New' : [l.address?.split('\n').at(-1), l.state].filter((x, i, a) => x && a.indexOf(x) === i).join(', '), end: l.balance ? rs(Math.abs(l.balance)) + (l.balance > 0 && l.kind === 'customer' ? ' Cr' : l.balance < 0 && l.kind === 'supplier' ? ' Dr' : '') : '' });

export function BillForm({ kind, companyId, party: startParty, from }) {
  const { state, store, open, replace, toast } = useApp(), d = state.data[companyId], s = d.settings, sale = kind === 'sale', side = sale ? s.sales : s.purchase, draftKey = `draft:${kind}:${companyId}`;
  const first = from?.data, [f, setF] = useState(() => (first ? { ...first, number: first.number ?? '', supplierBillNo: first.supplierBillNo ?? '', supplierBillDate: first.supplierBillDate ?? '', narration: first.narration ?? '', place: first.placeOfSupply ?? '', withItems: Boolean(first.lines[0]?.item), lines: first.lines.map((l) => ({ ...l, key: ++lineKey, qty: l.qty !== undefined ? String(l.qty) : undefined, rate: l.rate !== undefined ? String(l.rate) : undefined, disc: l.disc ? String(l.disc) : '', amount: l.amount !== undefined ? String(l.amount) : undefined })) }
    : { date: todayIso(), party: startParty ?? '', number: '', supplierBillNo: '', supplierBillDate: '', narration: '', place: '', withItems: s.items && d.items.length > 0, lines: [] }));
  const [picking, setPicking] = useState(false), [tried, setTried] = useState(false), [saving, setSaving] = useState(false), [restored, setRestored] = useState(false), touched = useRef(false), focusKey = useRef(null);
  const parties = useParties(d, sale ? ['customer', 'supplier', 'cash'] : ['supplier', 'customer', 'cash']), party = parties.find((l) => l.name === f.party);
  const patch = (x) => { touched.current = true; setF((old) => ({ ...old, ...x })); }, patchLine = (key, x) => { touched.current = true; setF((old) => ({ ...old, lines: old.lines.map((l) => (l.key === key ? { ...l, ...x } : l)) })); };

  useEffect(() => { if (!from && !startParty) store.db.get(draftKey).then((x) => { if (x && !touched.current) { setF({ ...x, date: todayIso(), lines: x.lines.map((l) => ({ ...l, key: ++lineKey })) }); setRestored(true); } }).catch(() => {}); }, []);
  useEffect(() => { if (!touched.current || from) return; const t = setTimeout(() => store.db.set(draftKey, f).catch(() => {}), 400); return () => clearTimeout(t); }, [f]);
  useEffect(() => { if (!f.withItems && !f.lines.length) setF((old) => ({ ...old, lines: [blank(s)] })); }, [f.withItems]);

  const place = f.place || party?.state || s.state, interState = s.gst && !sameState(place, s.state);
  const lines = f.lines.map((l) => (f.withItems ? { item: l.item, unit: l.unit, hsn: l.hsn, qty: Number(l.qty) || 0, rate: Number(l.rate) || 0, disc: Number(l.disc) || 0, gstRate: s.gst ? Number(l.gstRate) : 0 } : { amount: Number(l.amount) || 0, ledger: l.ledger || undefined, gstRate: s.gst ? Number(l.gstRate) : 0 }));
  const bill = computeBill({ lines, gst: s.gst, interState, roundToRupee: s.roundToRupee });
  const numbering = d.voucherTypes.find((t) => t.name === side.type)?.numbering ?? '', typed = sale && /manual/i.test(numbering) && !/auto/i.test(numbering);
  const bad = { party: !f.party && 'Choose the party', number: typed && !f.number.trim() && 'This bill needs a number', lines: !lines.length || lines.some((l) => (f.withItems ? !l.qty || !(l.rate > 0) || l.disc > 100 : !l.amount)) };
  const stockOf = (name) => d.items.find((i) => i.name === name);

  const addItem = (name) => {
    const i = stockOf(name), last = state.rates[`${companyId}|${name}`], key = ++lineKey;
    focusKey.current = key; setPicking(false);
    patch({ lines: [...f.lines, { key, item: name, unit: i.unit, hsn: i.hsn, qty: '', rate: last ? String(last.rate) : '', disc: last?.disc ? String(last.disc) : '', gstRate: s.gst ? i.gstRate ?? s.gstRate : 0 }] });
  };
  useEffect(() => { if (focusKey.current) { document.getElementById(`qty-${focusKey.current}`)?.focus(); focusKey.current = null; } }, [f.lines.length]);

  const save = async () => {
    setTried(true);
    if (Object.values(bad).some(Boolean) || bill.total <= 0) return toast(bad.party || bad.number || (f.lines.length ? 'Fill in every line' : 'Add at least one item'));
    setSaving(true);
    try {
      const data = { date: f.date, party: f.party, lines, total: bill.total, narration: f.narration.trim(), ...(s.gst ? { placeOfSupply: place } : {}), ...(typed || f.number.trim() ? { number: f.number.trim() } : {}), ...(sale ? {} : { supplierBillNo: f.supplierBillNo.trim(), supplierBillDate: f.supplierBillDate }) };
      const id = await store.addEntry({ companyId, kind, data, total: bill.total });
      touched.current = false; store.db.set(draftKey, undefined).catch(() => {});
      if (from) store.removeEntry(from).catch((e) => toast(e.message));
      replace('entry', { id, fresh: true });
    } catch (e) { toast(`Not saved. ${e.message}`); setSaving(false); }
  };

  return html`<${Page} title=${sale ? 'New sales bill' : 'Purchase bill'} sub=${`in ${d.name}`} tone=${cloth(d)} foot=${html`<div class="foot-total"><span>Total</span><b>${rs2(bill.total)}</b></div><button class="btn" disabled=${saving} onClick=${save}>Save bill</button>`}>
    ${restored && html`<div class="notice"><${Icon} name="clock" /><span>Your unfinished bill is back.</span><button class="text-btn" onClick=${() => { setRestored(false); touched.current = false; store.db.set(draftKey, undefined).catch(() => {}); setF({ date: todayIso(), party: '', number: '', supplierBillNo: '', supplierBillDate: '', narration: '', place: '', withItems: s.items && d.items.length > 0, lines: s.items && d.items.length ? [] : [blank(s)] }); }}>Start fresh</button></div>`}
    <${Section}><${Picker} label=${sale ? 'Customer' : 'Supplier'} value=${f.party} placeholder=${sale ? 'Choose customer' : 'Choose supplier'} options=${parties.map(partyOption)} error=${tried && bad.party} newLabel=${sale ? 'New customer' : 'New supplier'}
        onChange=${(v) => patch({ party: v, place: '' })} onNew=${(q) => open('newParty', { companyId, name: q, supplier: !sale, onDone: (name) => patch({ party: name, place: '' }) })} hint=${party?.balance ? `${party.balance < 0 ? 'Owes you' : 'Balance in their favour'} ${rs(Math.abs(party.balance))}` : ''} />
      <div class="pair"><${Input} label="Bill date" type="date" value=${f.date} onInput=${(v) => v && patch({ date: v })} />${sale && typed && html`<${Input} label="Bill number" value=${f.number} error=${tried && bad.number} onInput=${(v) => patch({ number: v })} />`}${s.gst && html`<${Picker} label="Place of supply" value=${place} options=${STATE_NAMES.map((x) => ({ value: x, title: x }))} onChange=${(v) => patch({ place: v })} />`}</div>
      ${!sale && html`<div class="pair"><${Input} label="Supplier’s bill no." value=${f.supplierBillNo} onInput=${(v) => patch({ supplierBillNo: v })} /><${Input} label="Supplier’s bill date" type="date" value=${f.supplierBillDate} onInput=${(v) => patch({ supplierBillDate: v })} /></div>`}<//>
    <${Section} title=${f.withItems ? 'Items' : 'Amounts'} end=${d.items.length > 0 && html`<${Segments} label="Bill by" value=${f.withItems} onChange=${(v) => patch({ withItems: v, lines: v ? [] : [blank(s)] })} options=${[[true, 'Items'], [false, 'Amount']]} />`} flush>
      ${f.lines.map((l, i) => { const st = l.item && stockOf(l.item); return html`<div class="line" key=${l.key}>
        ${f.withItems ? html`<div class="line-head"><span class="row-title">${l.item}</span><button class="icon-btn" aria-label=${`Remove ${l.item}`} onClick=${() => patch({ lines: f.lines.filter((x) => x.key !== l.key) })}><${Icon} name="close" size="20" /></button></div>
          <div class="line-grid"><label><span>Quantity${l.unit ? `, ${l.unit}` : ''}</span><input id=${`qty-${l.key}`} class=${tried && !(Number(l.qty) > 0) ? 'bad' : ''} inputmode="decimal" autocomplete="off" value=${l.qty} onInput=${(e) => patchLine(l.key, { qty: clean(e) })} /></label><label><span>Rate</span><input class=${tried && !(Number(l.rate) > 0) ? 'bad' : ''} inputmode="decimal" autocomplete="off" value=${l.rate} onInput=${(e) => patchLine(l.key, { rate: clean(e) })} /></label><label class="narrow"><span>Off %</span><input inputmode="decimal" autocomplete="off" value=${l.disc} onInput=${(e) => patchLine(l.key, { disc: clean(e) })} /></label></div>
          <div class="line-foot"><span class="row-sub">${sale && st ? html`<span class=${Number(l.qty) > st.qty ? 'late' : ''}>${qty(st.qty)} in stock</span>` : ''}</span>${s.gst && html`<${GstRate} value=${l.gstRate} onChange=${(v) => patchLine(l.key, { gstRate: v })} />`}<b class="row-num">${rs2(bill.lines[i].taxable)}</b></div>`
        : html`<div class="line-grid"><label><span>${s.gst ? 'Amount before GST' : 'Amount'}</span><input class=${tried && !(Number(l.amount) > 0) ? 'bad' : ''} inputmode="decimal" autocomplete="off" value=${l.amount} onInput=${(e) => patchLine(l.key, { amount: clean(e) })} /></label>${f.lines.length > 1 && html`<button class="icon-btn" aria-label="Remove this amount" onClick=${() => patch({ lines: f.lines.filter((x) => x.key !== l.key) })}><${Icon} name="close" size="20" /></button>`}</div>
          <div class="line-foot"><${LedgerPick} d=${d} sale=${sale} value=${l.ledger || (interState ? side.interLedger : side.ledger)} onChange=${(v) => patchLine(l.key, { ledger: v })} />${s.gst && html`<${GstRate} value=${l.gstRate} onChange=${(v) => patchLine(l.key, { gstRate: v })} />`}</div>`}</div>`; })}
      <button class="row row-new" onClick=${() => (f.withItems ? setPicking(true) : patch({ lines: [...f.lines, blank(s)] }))}><${Icon} name="plus" /><span class="row-main"><span class="row-title">${f.withItems ? 'Add item' : 'Add another amount'}</span></span></button><//>
    <${Section} flush>${s.gst && html`<${Row} tone="row-quiet" title="Taxable value" end=${rs2(bill.taxable)} />${interState ? html`<${Row} tone="row-quiet" title="IGST" end=${rs2(bill.igst)} />` : html`<${Row} tone="row-quiet" title="CGST" end=${rs2(bill.cgst)} /><${Row} tone="row-quiet" title="SGST" end=${rs2(bill.sgst)} />`}`}${bill.roundOff !== 0 && html`<${Row} tone="row-quiet" title="Round off" end=${rs2(bill.roundOff)} />`}<${Row} tone="row-total" title="Total" end=${rs2(bill.total)} /><//>
    <${Section}><${Input} label="Narration" rows="2" value=${f.narration} onInput=${(v) => patch({ narration: v })} placeholder="Transport, order number or a note" /><//>
    ${picking && html`<${Chooser} title="Add item" options=${d.items.map((i) => ({ value: i.name, title: i.name, sub: i.group, end: `${qty(i.qty)} ${i.unit}` }))} onChoose=${addItem} onClose=${() => setPicking(false)} newLabel="New item" onNew=${(q) => open('newItem', { companyId, name: q })} />`}<//>`;
}
const clean = (e) => { const [a, ...b] = e.target.value.replace(/,/g, '.').replace(/[^\d.]/g, '').split('.'); const v = b.length ? `${a}.${b.join('')}` : a; if (e.target.value !== v) e.target.value = v; return v; };
const GstRate = ({ value, onChange }) => html`<label class="mini-pick"><span>GST</span><select value=${String(value)} onChange=${(e) => onChange(Number(e.target.value))}>${[...new Set([...RATES, Number(value)])].sort((a, b) => a - b).map((r) => html`<option value=${String(r)} selected=${r === Number(value)}>${r}%</option>`)}</select></label>`;
const LedgerPick = ({ d, sale, value, onChange }) => html`<label class="mini-pick mini-wide"><span class="sr">Ledger</span><select value=${value} onChange=${(e) => onChange(e.target.value)}>${d.ledgers.filter((l) => l.kind === (sale ? 'sales' : 'purchase') || (!sale && l.kind === 'other') || l.name === value).map((l) => html`<option value=${l.name} selected=${l.name === value}>${l.name}</option>`)}</select></label>`;

export function MoneyForm({ kind, companyId, party: startParty, from }) {
  const { state, store, open, replace, toast } = useApp(), d = state.data[companyId], got = kind === 'receipt', first = from?.data, accounts = d.ledgers.filter((l) => l.kind === 'cash' || l.kind === 'bank');
  const [f, setF] = useState(() => ({ date: first?.date ?? todayIso(), party: first?.party ?? startParty ?? '', account: first?.account ?? (accounts.find((a) => a.kind === 'bank') ?? accounts[0])?.name ?? '', amount: first ? String(first.amount / 100) : '', typed: Boolean(first), picked: first?.against?.map((b) => b.ref) ?? [], narration: first?.narration ?? '' })), [tried, setTried] = useState(false), [saving, setSaving] = useState(false);
  const patch = (x) => setF((old) => ({ ...old, ...x })), parties = useParties(d, got ? ['customer', 'supplier', 'other'] : ['supplier', 'customer', 'other']), party = parties.find((l) => l.name === f.party);
  const bills = useMemo(() => figures(d)[got ? 'receivable' : 'payable'].filter((b) => b.party === f.party).sort((a, b) => a.date.localeCompare(b.date)), [d, f.party]);
  const amount = toPaise(f.amount);
  // The amount settles the ticked bills oldest first; anything left stays on account.
  let left = amount; const against = bills.filter((b) => f.picked.includes(b.ref)).map((b) => { const use = Math.min(left, b.amount); left -= use; return { ref: b.ref, amount: use }; }).filter((b) => b.amount > 0);
  const tick = (b) => { const picked = f.picked.includes(b.ref) ? f.picked.filter((r) => r !== b.ref) : [...f.picked, b.ref]; patch({ picked, ...(f.typed ? {} : { amount: picked.length ? String(bills.filter((x) => picked.includes(x.ref)).reduce((s, x) => s + x.amount, 0) / 100) : '' }) }); };
  const save = async () => {
    setTried(true); if (!f.party || !f.account || amount <= 0) return toast(!f.party ? 'Choose the party' : !f.account ? 'Choose the account' : 'Enter the amount');
    setSaving(true);
    try { const id = await store.addEntry({ companyId, kind, total: amount, data: { date: f.date, party: f.party, account: f.account, amount, against, narration: f.narration.trim() } }); if (from) store.removeEntry(from).catch((e) => toast(e.message)); replace('entry', { id, fresh: true }); } catch (e) { toast(`Not saved. ${e.message}`); setSaving(false); }
  };
  return html`<${Page} title=${got ? 'Money received' : 'Money paid'} sub=${`in ${d.name}`} tone=${cloth(d)} foot=${html`<div class="foot-total"><span>${got ? 'Received' : 'Paid'}</span><b>${rs2(amount)}</b></div><button class="btn" disabled=${saving} onClick=${save}>${got ? 'Save receipt' : 'Save payment'}</button>`}>
    <${Section}><${Picker} label=${got ? 'From' : 'To'} value=${f.party} placeholder="Choose party" options=${parties.map(partyOption)} error=${tried && !f.party && 'Choose the party'} onChange=${(v) => patch({ party: v, picked: [], ...(f.typed ? {} : { amount: '' }) })} hint=${party?.balance ? `${party.balance < 0 ? 'Owes you' : got ? 'Balance in their favour' : 'You owe'} ${rs(Math.abs(party.balance))}` : ''} />
      <${NumberInput} label="Amount" value=${f.amount} error=${tried && amount <= 0 && 'Enter the amount'} onInput=${(v) => patch({ amount: v, typed: v !== '' })} />
      <div class="pair"><${Picker} label=${got ? 'Into' : 'From account'} value=${f.account} options=${accounts.map((a) => ({ value: a.name, title: a.name, end: rs(-a.balance) }))} search=${false} onChange=${(v) => patch({ account: v })} /><${Input} label="Date" type="date" value=${f.date} onInput=${(v) => v && patch({ date: v })} /></div><//>
    ${bills.length > 0 && html`<${Section} title=${got ? 'Which bills is this for?' : 'Which bills are you paying?'} flush>${bills.map((b) => { const use = against.find((x) => x.ref === b.ref); return html`<label class="row check"><input type="checkbox" checked=${f.picked.includes(b.ref)} onChange=${() => tick(b)} /><i aria-hidden="true"><${Icon} name="check" size="16" /></i><span class="row-main"><span class="row-title">${b.ref}</span><span class="row-sub">${fullDate(b.date)}${b.late ? html`, <span class="late">${count(b.late, 'day')} late</span>` : ''}</span></span><span class="row-end"><span class="row-num">${rs2(b.amount)}</span>${f.picked.includes(b.ref) && amount > 0 && (use?.amount ?? 0) < b.amount && html`<span class="row-sub">${use ? `${rs2(use.amount)} of it` : 'not covered'}</span>`}</span></label>`; })}${left > 0 && html`<${Row} tone="row-quiet" title="On account" sub="Not matched to a bill" end=${rs2(left)} />`}<//>`}
    <${Section}><${Input} label="Narration" rows="2" value=${f.narration} onInput=${(v) => patch({ narration: v })} placeholder="Cheque or UPI reference" /><//><//>`;
}

export function PartyForm({ companyId, name: start = '', supplier: startSupplier = false, onDone }) {
  const { state, store, back, replace, toast } = useApp(), d = state.data[companyId], [f, setF] = useState({ name: start, gstin: '', phone: '', address: '', state: d.settings.state, supplier: startSupplier }), [tried, setTried] = useState(false), patch = (x) => setF((o) => ({ ...o, ...x }));
  const tax = checkGstin(f.gstin), exists = d.ledgers.some((l) => l.name.toLowerCase() === f.name.trim().toLowerCase()), bad = { name: !f.name.trim() ? 'Enter the name' : exists && 'This name is already in Tally', gstin: f.gstin.trim() && !tax.valid && 'Not a valid GSTIN. Check it for a typing mistake.' };
  const save = async () => {
    setTried(true); if (bad.name || bad.gstin) return toast(bad.name || 'Check the GSTIN');
    try { const data = { name: f.name.trim(), gstin: tax.valid ? tax.gstin : '', phone: f.phone.trim(), address: f.address.trim(), state: f.state, supplier: f.supplier }; const id = await store.addEntry({ companyId, kind: 'party', data }); if (onDone) { onDone(data.name); back(); } else replace('entry', { id, fresh: true }); } catch (e) { toast(`Not saved. ${e.message}`); }
  };
  return html`<${Page} title=${f.supplier ? 'New supplier' : 'New customer'} sub=${`in ${d.name}`} tone=${cloth(d)} foot=${html`<button class="btn" onClick=${save}>${f.supplier ? 'Save supplier' : 'Save customer'}</button>`}>
    <${Section}><${Segments} label="Kind" value=${f.supplier} onChange=${(v) => patch({ supplier: v })} options=${[[false, 'Customer'], [true, 'Supplier']]} /><${Input} label="Name" value=${f.name} error=${tried && bad.name} autocapitalize="words" onInput=${(v) => patch({ name: v })} />
      ${d.settings.gst && html`<${Input} label="GSTIN" hint=${tax.valid ? tax.state : 'Leave empty if they are not registered'} error=${(tried || f.gstin.length >= 15) && bad.gstin} value=${f.gstin} maxlength="15" autocapitalize="characters" onInput=${(v) => { const t = checkGstin(v); patch({ gstin: v.toUpperCase(), ...(t.valid ? { state: t.state } : {}) }); }} />`}
      <${Picker} label="State" value=${f.state} options=${STATE_NAMES.map((x) => ({ value: x, title: x }))} onChange=${(v) => patch({ state: v })} /><${Input} label="Phone" type="tel" value=${f.phone} onInput=${(v) => patch({ phone: v })} /><${Input} label="Address" rows="3" value=${f.address} onInput=${(v) => patch({ address: v })} /><//><//>`;
}

export function ItemForm({ companyId, name: start = '' }) {
  const { state, store, replace, toast } = useApp(), d = state.data[companyId], s = d.settings, [f, setF] = useState({ name: start, unit: d.items[0]?.unit ?? d.units[0] ?? '', group: '', hsn: d.items.find((i) => i.hsn)?.hsn ?? '', gstRate: s.gstRate }), [tried, setTried] = useState(false), patch = (x) => setF((o) => ({ ...o, ...x }));
  const bad = !f.name.trim() ? 'Enter the name' : d.items.some((i) => i.name.toLowerCase() === f.name.trim().toLowerCase()) && 'This item is already in Tally';
  const save = async () => { setTried(true); if (bad || !f.unit) return toast(bad || 'Choose the unit'); try { const id = await store.addEntry({ companyId, kind: 'item', data: { ...f, name: f.name.trim(), hsn: f.hsn.trim(), gstRate: Number(f.gstRate) } }); replace('entry', { id, fresh: true }); } catch (e) { toast(`Not saved. ${e.message}`); } };
  return html`<${Page} title="New item" sub=${`in ${d.name}`} tone=${cloth(d)} foot=${html`<button class="btn" onClick=${save}>Save item</button>`}><${Section}><${Input} label="Item name" value=${f.name} error=${tried && bad} onInput=${(v) => patch({ name: v })} hint="You can bill it as soon as Tally has it, usually a few seconds." />
    <div class="pair"><${Picker} label="Unit" value=${f.unit} options=${d.units.map((u) => ({ value: u, title: u }))} onChange=${(v) => patch({ unit: v })} /><${Picker} label="Group" value=${f.group} allowNone="No group" placeholder="No group" options=${d.stockGroups.map((g) => ({ value: g, title: g }))} onChange=${(v) => patch({ group: v })} /></div>
    ${s.gst && html`<div class="pair"><${Input} label="HSN code" inputmode="numeric" value=${f.hsn} onInput=${(v) => patch({ hsn: v })} /><${Picker} label="GST rate" search=${false} value=${String(f.gstRate)} options=${RATES.map((r) => ({ value: String(r), title: `${r}%` }))} onChange=${(v) => patch({ gstRate: Number(v) })} /></div>`}<//><//>`;
}
