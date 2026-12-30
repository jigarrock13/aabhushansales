import { html, useState, useApp, Section, Segments, Row, Icon, Empty, Page, cloth } from '../ui.js';
import { Columns } from '../charts.js';
import { figures } from '../figures.js';
import { rs, count, nearDate, dayMonth, month, when, weekday } from '../format.js';
import { todayIso, addDays } from '../shared/gst.js';

export function LinkState() {
  const { state, readOnly } = useApp(), all = state.pulse.companies, shown = state.selected === 'all' ? all : all.filter((c) => c.id === state.selected);
  const closed = shown.filter((c) => !c.online), oldest = Math.min(...shown.map((c) => c.syncedAt ?? 0));
  const [tone, text] = state.link === 'connecting' ? ['wait', 'Connecting'] : state.link === 'offline' ? ['off', `Offline. Figures from ${when(oldest)}`]
    : !closed.length ? ['live', readOnly ? 'Live from Tally, read only' : 'Live from Tally'] : closed.length < shown.length ? ['wait', `${closed.map((c) => c.name).join(', ')} not open in Tally`] : ['off', `Not open in Tally. Figures from ${when(oldest)}`];
  return html`<p class="link link-${tone}" role="status"><i></i>${text}</p>`;
}

export function Home() {
  const { state, entries, open, setSheet } = useApp(), [span, setSpan] = useState('days');
  const ids = state.pulse.companies.map((c) => c.id).filter((id) => state.data[id]), shown = (state.selected === 'all' ? ids : ids.filter((id) => id === state.selected)).map((id) => state.data[id]);
  if (!shown.length) return html`<${Section}><${Empty} title="Waiting for the first figures"><p>Open your companies in Tally on the office computer. They appear here by themselves.</p><//><//>`;
  const figs = shown.map(figures), add = (key) => figs.reduce((s, f) => s + f[key], 0), today = todayIso(), many = shown.length > 1, companyOf = (id) => state.data[id];

  const bars = span === 'days'
    ? Array.from({ length: 14 }, (_, i) => addDays(today, i - 13)).map((d, i) => ({ label: d === today ? 'Today' : `${weekday(d)}, ${dayMonth(d)}`, tick: (13 - i) % 3 === 0 ? String(Number(d.slice(8))) : '', parts: figs.map((f) => f.byDay.get(d) ?? 0) }))
    : Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 12 + i, 1)).toISOString().slice(0, 7)).map((m, i) => ({ label: `${month(m + '-01')} ${m.slice(0, 4)}`, tick: (11 - i) % 2 === 0 ? month(m + '-01') : '', parts: figs.map((f) => f.byMonth.get(m) ?? 0) }));
  const overdue = figs.flatMap((f) => f.overdue).sort((a, b) => b.amount - a.amount), top = figs.flatMap((f) => f.top).sort((a, b) => b.amount - a.amount).slice(0, 5);
  const stuck = entries().filter((e) => e.status !== 'posted' && (state.selected === 'all' || e.companyId === state.selected)), failed = stuck.filter((e) => e.status === 'failed');
  const yesterday = add('salesYesterday');

  return html`
    <section class="hero"><p class="hero-label">Sales today</p><p class="hero-num">${rs(add('salesToday'))}</p>
      <p class="hero-sub">${add('billsToday') ? count(add('billsToday'), 'bill') : 'No bills yet'}${yesterday ? `. Yesterday closed at ${rs(yesterday)}.` : '.'}</p></section>
    ${stuck.length > 0 && html`<button class="notice ${failed.length ? 'notice-bad' : ''}" onClick=${() => open('outbox')}><${Icon} name=${failed.length ? 'alert' : 'clock'} /><span>${failed.length ? `${count(failed.length, 'entry', 'entries')} did not go into Tally. Tap to fix.` : `${count(stuck.length, 'entry', 'entries')} on the way to Tally`}</span><${Icon} name="next" size="20" /></button>`}
    <section class="leaf spread"><button onClick=${() => open('due', { side: 'receive' })}><span class="spread-label">To receive</span><span class="spread-num">${rs(add('receive'))}</span><span class="row-sub">${count(figs.reduce((s, f) => s + f.receivable.length, 0), 'pending bill')}</span></button>
      <button onClick=${() => open('due', { side: 'pay' })}><span class="spread-label">To pay</span><span class="spread-num">${rs(add('pay'))}</span><span class="row-sub">${count(figs.reduce((s, f) => s + f.payable.length, 0), 'pending bill')}</span></button></section>
    ${many && html`<${Section} title="Your companies" flush>${shown.map((d, i) => html`<button class="book ${cloth(d)}" onClick=${() => setSheet({ select: d.id })}><i class="book-spine"></i><span class="row-main"><span class="row-title">${d.name}</span><span class="row-sub">${rs(figs[i].salesMonth)} this month</span></span><span class="row-end"><span class="row-num">${rs(figs[i].salesToday)}</span><span class="row-sub">today</span></span></button>`)}<//>`}
    <${Section} title="Sales" end=${html`<${Segments} label="Period" value=${span} onChange=${setSpan} options=${[['days', '14 days'], ['months', '12 months']]} />`}>
      <${Columns} key=${span + state.selected} bars=${bars} caption=${`Sales over the last ${span === 'days' ? '14 days' : '12 months'}, GST included`} series=${shown.map((d) => ({ name: d.name, tone: cloth(d) }))} /><//>
    <${Section} title="Cash and bank" flush>${figs.flatMap((f) => f.money).map((m) => html`<${Row} title=${m.name} sub=${many ? companyOf(m.companyId).name : ''} end=${rs(m.balance)} />`)}<${Row} tone="row-total" title="Total" end=${rs(figs.flatMap((f) => f.money).reduce((s, m) => s + m.balance, 0))} /><//>
    <${Section} title="Overdue" flush end=${overdue.length > 4 && html`<button class="text-btn" onClick=${() => open('due', { side: 'receive', late: true })}>All ${overdue.length}</button>`}>
      ${overdue.slice(0, 4).map((o) => html`<${Row} title=${o.party} sub=${`${count(o.bills, 'bill')}, oldest ${count(o.late, 'day')} late${many ? `. ${companyOf(o.companyId).name}` : ''}`} end=${rs(o.amount)} onClick=${() => open('party', { companyId: o.companyId, name: o.party })} />`)}
      ${!overdue.length && html`<${Empty} title="Nothing is overdue" />`}<//>
    <${Section} title="Best customers this year" flush>${top.map((t) => html`<button class="row rank ${cloth(companyOf(t.companyId))}" onClick=${() => open('party', { companyId: t.companyId, name: t.party })}><span class="row-main"><span class="rank-line"><span class="row-title">${t.party}</span><span class="row-num">${rs(t.amount)}</span></span><span class="rank-bar"><i style=${`width:${(t.amount / top[0].amount) * 100}%`}></i></span>${many && html`<span class="row-sub">${companyOf(t.companyId).name}</span>`}</span></button>`)}${!top.length && html`<${Empty} title="No sales yet this year" />`}<//>
    <${Section} flush><${Row} title="Stock in hand" sub="At Tally’s closing value" end=${rs(add('stock'))} onClick=${() => open('tab', { tab: 'stock' })} /><//>`;
}

export function Due({ side: start, late: onlyLate }) {
  const { state, open } = useApp(), [side, setSide] = useState(start), [late, setLate] = useState(Boolean(onlyLate));
  const shown = state.pulse.companies.map((c) => state.data[c.id]).filter((d) => d && (state.selected === 'all' || d.id === state.selected)), many = shown.length > 1;
  const bills = shown.flatMap((d) => figures(d)[side === 'receive' ? 'receivable' : 'payable'].map((b) => ({ ...b, d }))).filter((b) => !late || b.late).sort((a, b) => b.late - a.late || a.date.localeCompare(b.date));
  return html`<${Page} title=${side === 'receive' ? 'To receive' : 'To pay'} sub=${`${count(bills.length, 'pending bill')}, ${rs(bills.reduce((s, b) => s + b.amount, 0))}`} tone=${shown.length === 1 ? cloth(shown[0]) : 'cloth-all'}>
    <div class="tools"><${Segments} label="Side" value=${side} onChange=${setSide} options=${[['receive', 'To receive'], ['pay', 'To pay']]} /><${Segments} label="Filter" value=${late} onChange=${setLate} options=${[[false, 'All'], [true, 'Overdue']]} /></div>
    <${Section} flush>${bills.slice(0, 300).map((b) => html`<${Row} title=${b.party} sub=${`${b.ref}, ${nearDate(b.date)}${many ? `. ${b.d.name}` : ''}`} end=${rs(b.amount)} endSub=${b.late ? html`<span class="late">${count(b.late, 'day')} late</span>` : b.due ? `due ${dayMonth(b.due)}` : ''} onClick=${() => open('party', { companyId: b.d.id, name: b.party })} />`)}${!bills.length && html`<${Empty} title=${late ? 'Nothing is overdue' : 'No pending bills'} />`}<//><//>`;
}
