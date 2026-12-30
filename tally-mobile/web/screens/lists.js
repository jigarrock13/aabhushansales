import { html, useState, useMemo, useEffect, useApp, Section, Segments, Row, Icon, Empty, Search, Status, STATUS, cloth, Page } from '../ui.js';
import { figures } from '../figures.js';
import { billParts, loadPdf, makeBillPdf } from '../pdf.js';
import { rs, rs2, qty, count, nearDate, dayMonth, fullDate, matches, when } from '../format.js';

const useShown = () => { const { state } = useApp(); return state.pulse.companies.map((c) => state.data[c.id]).filter((d) => d && (state.selected === 'all' || d.id === state.selected)); };
const KIND = { sale: 'Sales bill', purchase: 'Purchase bill', receipt: 'Receipt', payment: 'Payment', party: 'New party', item: 'New item' };

export function Bills() {
  const { open, entries, state } = useApp(), shown = useShown(), many = shown.length > 1, [kind, setKind] = useState('Sales'), [q, setQ] = useState(''), [limit, setLimit] = useState(80);
  const all = useMemo(() => shown.flatMap((d) => figures(d).vouchers.map((v) => ({ ...v, d }))).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id), [state.data, state.selected]);
  const found = useMemo(() => all.filter((v) => (!kind || v.base === kind) && (!q.trim() || matches(`${v.party} ${v.no} ${v.ref} ${v.narration} ${v.amount / 100}`, q.trim()))), [all, kind, q]);
  const waiting = entries().filter((e) => e.status !== 'posted' && (state.selected === 'all' || e.companyId === state.selected)), days = new Map();
  for (const v of found.slice(0, limit)) days.set(v.date, [...(days.get(v.date) ?? []), v]);
  return html`<div class="tools"><${Search} value=${q} onInput=${(v) => { setQ(v); setLimit(80); }} placeholder="Party, bill number or amount" /><${Segments} label="Kind" value=${kind} onChange=${(v) => { setKind(v); setLimit(80); }} options=${[['Sales', 'Sales'], ['Purchase', 'Purchase'], ['Receipt', 'Received'], ['Payment', 'Paid'], ['', 'All']]} /></div>
    ${waiting.length > 0 && html`<${Section} title="Not in Tally yet" flush>${waiting.map((e) => html`<${EntryRow} e=${e} />`)}<//>`}
    ${[...days].map(([date, list]) => html`<${Section} key=${date} title=${nearDate(date)} end=${kind && html`<span class="leaf-sum">${rs(list.filter((v) => !v.cancelled).reduce((s, v) => s + v.amount, 0))}</span>`} flush>${list.map((v) => html`<${Row} title=${v.party || v.type} sub=${`${kind ? '' : `${v.type}, `}${v.no ? `No. ${v.no}` : 'No number'}${many ? `. ${v.d.name}` : ''}`} end=${rs(v.amount)} endSub=${v.cancelled ? html`<span class="late">Cancelled</span>` : ''} onClick=${() => open('voucher', { companyId: v.d.id, id: v.id })} />`)}<//>`)}
    ${found.length > limit && html`<button class="more" onClick=${() => setLimit(limit + 150)}>Show older</button>`}${!found.length && html`<${Section}><${Empty} title=${q ? 'Nothing matches' : 'Nothing here in the last 12 months'} /><//>`}`;
}

export function EntryRow({ e }) {
  const { open, state } = useApp(), d = state.data[e.companyId];
  return html`<button class="book ${cloth(d)}" onClick=${() => open('entry', { id: e.id })}><i class="book-spine"></i><span class="row-main"><span class="row-title">${e.title}</span><span class="row-sub">${KIND[e.kind]}${d ? `, ${d.name}` : ''}</span><${Status} entry=${e} /></span>${e.total > 0 && html`<span class="row-end"><span class="row-num">${rs(e.total)}</span></span>`}</button>`;
}
export function Outbox() {
  const { entries } = useApp(), all = entries(), stuck = all.filter((e) => e.status !== 'posted'), done = all.filter((e) => e.status === 'posted');
  return html`<${Page} title="Made on this phone">${stuck.length > 0 && html`<${Section} title="Not in Tally yet" flush>${stuck.map((e) => html`<${EntryRow} e=${e} />`)}<//>`}
    <${Section} title="In Tally" flush>${done.slice(0, 100).map((e) => html`<${EntryRow} e=${e} />`)}${!done.length && html`<${Empty} title="Nothing yet"><p>Bills you make here are listed with their Tally number.</p><//>`}<//><//>`;
}

/** One entry's journey into Tally. Also what you see straight after saving. */
export function EntryPage({ id, fresh }) {
  const { state, entries, replace, back, store, toast, ask, readOnly } = useApp(), e = entries().find((x) => x.id === id), [busy, setBusy] = useState(false);
  if (!e) return html`<${Page} title="Entry"><${Section}><${Empty} title="This entry is no longer on the phone" /><//><//>`;
  const d = state.data[e.companyId], posted = e.status === 'posted', [icon, title, text] = STATUS[e.status], act = async (fn) => { setBusy(true); try { await fn(); } catch (err) { toast(err.message); } setBusy(false); };
  const steps = [['Saved on this phone', true], ['Reached the Tally computer', e.status !== 'phone'], [e.number ? `In Tally as no. ${e.number}` : 'In Tally', posted]];
  const isBill = e.kind === 'sale' || e.kind === 'purchase';
  return html`<${Page} title=${KIND[e.kind]} sub=${d?.name} tone=${cloth(d)} foot=${posted ? html`${e.kind === 'sale' && e.voucherId ? html`<button class="btn" onClick=${() => replace('voucher', { companyId: e.companyId, id: e.voucherId, share: true })}><${Icon} name="share" />Open and share bill</button>` : html`<button class="btn" onClick=${back}>Done</button>`}` : e.status === 'failed' && !readOnly ? html`${!e.unsure && (isBill || e.kind === 'receipt' || e.kind === 'payment') ? e.data && html`<button class="btn" disabled=${busy} onClick=${() => replace(isBill ? 'bill' : 'money', { kind: e.kind, companyId: e.companyId, from: e })}>Fix this entry</button>` : null}<button class="btn btn-quiet" disabled=${busy} onClick=${() => act(() => store.retryEntry(e))}>Send again</button>` : html`<button class="btn" onClick=${back}>Done</button>`}>
    <section class="leaf stamp-leaf"><p class="entry-party">${e.title}</p>${e.total > 0 && html`<p class="entry-total">${rs2(e.total)}</p>`}
      ${posted ? html`<p class="stamp ${fresh ? 'stamp-new' : ''}">In Tally${e.number && html`<b>No. ${e.number}</b>`}</p>` : html`<p class="entry-state status-${e.status}"><${Icon} name=${icon} /><span><b>${title}</b>${e.error || text}</span></p>`}
      ${e.warning && html`<p class="entry-state status-failed"><${Icon} name="alert" /><span><b>Check in Tally</b>${e.warning}</span></p>`}</section>
    ${e.status !== 'failed' && html`<${Section}><ol class="steps">${steps.map(([t, ok]) => html`<li class=${ok ? 'done' : ''}><i>${ok && html`<${Icon} name="check" size="16" />`}</i>${t}</li>`)}</ol><//>`}
    <${Section} flush><${Row} title="Phone reference" sub="Written in the narration in Tally" end=${e.ref} /><${Row} title="Made" end=${when(e.createdAt)} />${e.data?.lines?.map((l) => html`<${Row} title=${l.item || l.ledger || 'Amount'} sub=${l.item ? `${qty(l.qty)} ${l.unit} at ₹${l.rate}` : ''} />`)}<//>
    ${!posted && ['phone', 'waiting', 'failed'].includes(e.status) && html`<button class="more more-bad" disabled=${busy} onClick=${() => ask('Delete this entry?', e.unsure ? `Tally may already have it. Look for ${e.ref} in the Day Book first. This only removes it from the phone.` : 'It is not in Tally, so it will be gone for good.', 'Delete entry', () => act(async () => { await store.removeEntry(e); back(); }))}><${Icon} name="bin" size="20" />Delete this entry</button>`}<//>`;
}

export function Voucher({ companyId, id, share }) {
  const { state, store, toast, open, shareFile } = useApp(), d = state.data[companyId], light = figures(d).vouchers.find((v) => v.id === id), [v, setV] = useState(null), [error, setError] = useState(''), [ready, setReady] = useState(false), [tries, setTries] = useState(0);
  const base = d.voucherTypes.find((t) => t.name === (v ?? light)?.type)?.base;
  useEffect(() => { let on = true; setError(''); store.voucher(companyId, { id }).then((x) => on && setV(x), (e) => on && setError(e.message)); return () => { on = false; }; }, [id, tries]);
  // Loaded ahead, because the iPhone only opens its share sheet straight from a tap.
  useEffect(() => { loadPdf().then(() => setReady(true), (e) => toast(e.message)); }, []);
  const send = async () => { try { await shareFile(makeBillPdf(v, d)); } catch (e) { if (e.name !== 'AbortError') toast(`The PDF could not be shared. ${e.message}`); } };
  const head = v ?? light, bill = base === 'Sales' || base === 'Purchase', parts = v && billParts(v, d);
  return html`<${Page} title=${head?.type ?? 'Bill'} sub=${d.name} tone=${cloth(d)} foot=${base === 'Sales' && html`<button class="btn" disabled=${!v || !ready} onClick=${send}><${Icon} name="share" />Share bill PDF</button>`}>
    ${head && html`<section class="leaf stamp-leaf"><p class="entry-party">${head.party}</p><p class="entry-total">${rs2(head.amount)}</p><p class="entry-meta">${head.no ? `No. ${head.no}, ` : ''}${fullDate(head.date)}</p>${head.cancelled && html`<p class="late">Cancelled in Tally</p>`}</section>`}
    ${error && html`<${Section}><${Empty} title="The details could not be opened"><p>${error}</p><button class="text-btn" onClick=${() => setTries(tries + 1)}>Try again</button><//><//>`}
    ${!v && !error && html`<${Section}><p class="loading">Getting the details from Tally</p><//>`}
    ${v && bill && html`<${Section} flush>${parts.lines.map((l) => html`<${Row} title=${l.name} sub=${l.qty ? `${qty(l.qty)} ${l.unit} at ₹${qty(l.rate)}${l.disc ? `, ${l.disc}% off` : ''}` : ''} end=${rs2(l.amount)} />`)}${parts.charges.length > 0 && html`<${Row} tone="row-quiet" title=${d.settings.gst ? 'Taxable value' : 'Subtotal'} end=${rs2(parts.taxable)} />`}${parts.charges.map((c) => html`<${Row} tone="row-quiet" title=${c.label} end=${rs2(c.amount)} />`)}<${Row} tone="row-total" title="Total" end=${rs2(v.amount)} /><//>`}
    ${v && !bill && html`<${Section} flush>${v.ledgers.map((l) => html`<${Row} title=${l.name} sub=${l.bills.filter((b) => b.ref).map((b) => b.ref).join(', ')} end=${rs2(Math.abs(l.amount))} endSub=${l.amount < 0 ? 'Debit' : 'Credit'} />`)}<//>`}
    ${v?.narration && html`<${Section} title="Narration"><p class="prose">${v.narration}</p><//>`}
    ${head?.party && d.ledgers.some((l) => l.name === head.party && ['customer', 'supplier'].includes(l.kind)) && html`<${Section} flush><${Row} title=${head.party} sub="Balance, pending bills and history" onClick=${() => open('party', { companyId, name: head.party })} end=${html`<${Icon} name="next" size="20" />`} /><//>`}<//>`;
}

export function Parties() {
  const { open, state, setSheet } = useApp(), shown = useShown(), many = shown.length > 1, [kind, setKind] = useState('customer'), [q, setQ] = useState(''), [limit, setLimit] = useState(100);
  const all = useMemo(() => shown.flatMap((d) => d.ledgers.filter((l) => l.kind === kind).map((l) => ({ ...l, d }))).sort((a, b) => (kind === 'customer' ? a.balance - b.balance : b.balance - a.balance) || a.name.localeCompare(b.name)), [state.data, state.selected, kind]), found = q.trim() ? all.filter((l) => matches(`${l.name} ${l.address} ${l.state} ${l.phone}`, q.trim())) : all;
  return html`<div class="tools"><${Search} value=${q} onInput=${setQ} placeholder="Name, city or phone" /><${Segments} label="Kind" value=${kind} onChange=${setKind} options=${[['customer', 'Customers'], ['supplier', 'Suppliers']]} /></div>
    <${Section} flush>${found.slice(0, limit).map((l) => html`<${Row} title=${l.name} sub=${[l.address?.split('\n').at(-1) || l.state, many && l.d.name].filter(Boolean).join('. ')} end=${rs(Math.abs(l.balance))} endSub=${l.balance ? (l.balance < 0 ? 'to receive' : kind === 'customer' ? 'advance' : 'to pay') : 'settled'} onClick=${() => open('party', { companyId: l.d.id, name: l.name })} />`)}${!found.length && html`<${Empty} title="No one found" />`}<//>
    ${found.length > limit && html`<button class="more" onClick=${() => setLimit(limit + 200)}>Show more</button>`}`;
}

export function Party({ companyId, name }) {
  const { state, open, readOnly } = useApp(), d = state.data[companyId], l = d.ledgers.find((x) => x.name === name), f = figures(d);
  if (!l) return html`<${Page} title=${name} sub=${d.name} tone=${cloth(d)}><${Section}><${Empty} title="Not in Tally yet"><p>This party shows its balance once Tally has it.</p><//><//><//>`;
  const customer = l.kind !== 'supplier', bills = (customer ? f.receivable : f.payable).filter((b) => b.party === name).sort((a, b) => a.date.localeCompare(b.date)), past = f.vouchers.filter((v) => v.party === name).slice(0, 40), phone = l.phone?.replace(/[^\d+]/g, '');
  return html`<${Page} title=${name} sub=${d.name} tone=${cloth(d)} foot=${readOnly ? null : customer ? html`<button class="btn" onClick=${() => open('bill', { kind: 'sale', companyId, party: name })}>New bill</button><button class="btn btn-quiet" onClick=${() => open('money', { kind: 'receipt', companyId, party: name })}>Money received</button>` : html`<button class="btn" onClick=${() => open('money', { kind: 'payment', companyId, party: name })}>Money paid</button><button class="btn btn-quiet" onClick=${() => open('bill', { kind: 'purchase', companyId, party: name })}>Purchase bill</button>`}>
    <section class="leaf stamp-leaf"><p class="entry-meta">${l.balance < 0 ? 'To receive' : l.balance > 0 ? (customer ? 'Advance held' : 'To pay') : 'Settled'}</p><p class="entry-total">${rs2(Math.abs(l.balance))}</p>
      ${phone && html`<div class="actions"><a class="chip" href=${`tel:${phone}`}><${Icon} name="phone" size="20" />Call</a><a class="chip" target="_blank" rel="noopener" href=${`https://wa.me/${phone.replace(/^\+/, '').replace(/^0?(\d{10})$/, '91$1')}`}><${Icon} name="chat" size="20" />WhatsApp</a></div>`}</section>
    ${bills.length > 0 && html`<${Section} title="Pending bills" flush>${bills.map((b) => html`<${Row} title=${b.ref} sub=${fullDate(b.date)} end=${rs(b.amount)} endSub=${b.late ? html`<span class="late">${count(b.late, 'day')} late</span>` : b.due ? `due ${dayMonth(b.due)}` : ''} />`)}<//>`}
    <${Section} title="Last 12 months" flush>${past.map((v) => html`<${Row} title=${v.type} sub=${`${v.no ? `No. ${v.no}, ` : ''}${nearDate(v.date)}`} end=${rs(v.amount)} endSub=${v.cancelled ? html`<span class="late">Cancelled</span>` : ''} onClick=${() => open('voucher', { companyId, id: v.id })} />`)}${!past.length && html`<${Empty} title="No entries" />`}<//>
    ${(l.address || l.gstin || l.phone) && html`<${Section} title="Details" flush>${l.address && html`<${Row} title=${l.address.replaceAll('\n', ', ')} sub=${l.state} />`}${l.gstin && html`<${Row} title=${l.gstin} sub="GSTIN" />`}${l.phone && html`<${Row} title=${l.phone} sub="Phone" />`}<//>`}<//>`;
}

export function Stock() {
  const { state } = useApp(), shown = useShown(), many = shown.length > 1, [q, setQ] = useState(''), [sort, setSort] = useState('name'), [limit, setLimit] = useState(100);
  const all = useMemo(() => shown.flatMap((d) => d.items.map((i) => ({ ...i, d }))).sort((a, b) => (sort === 'value' ? b.value - a.value : sort === 'low' ? a.qty - b.qty : a.name.localeCompare(b.name))), [state.data, state.selected, sort]), found = q.trim() ? all.filter((i) => matches(`${i.name} ${i.group}`, q.trim())) : all;
  return html`<div class="tools"><${Search} value=${q} onInput=${setQ} placeholder="Item or group" /><${Segments} label="Order" value=${sort} onChange=${setSort} options=${[['name', 'A to Z'], ['value', 'Highest value'], ['low', 'Lowest stock']]} /></div>
    <${Section} title=${count(found.length, 'item')} end=${html`<span class="leaf-sum">${rs(found.reduce((s, i) => s + (i.qty > 0 ? i.value : 0), 0))}</span>`} flush>${found.slice(0, limit).map((i) => html`<${Row} title=${i.name} sub=${[i.group, many && i.d.name].filter(Boolean).join('. ')} end=${html`<span class=${i.qty <= 0 ? 'late' : ''}>${qty(i.qty)} ${i.unit}</span>`} endSub=${i.qty < 0 ? 'negative stock' : i.qty === 0 ? 'out of stock' : rs(i.value)} />`)}${!found.length && html`<${Empty} title=${q ? 'Nothing matches' : 'No stock items in this company'} />`}<//>
    ${found.length > limit && html`<button class="more" onClick=${() => setLimit(limit + 200)}>Show more</button>`}`;
}
