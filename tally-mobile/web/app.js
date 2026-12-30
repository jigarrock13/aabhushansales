import { html, render, useState, useEffect, useMemo, useRef } from './vendor/preact-htm.js';
import { App, Icon, Sheet, cloth, Row } from './ui.js';
import { createStore } from './store.js';
import { Home, Due, LinkState } from './screens/home.js';
import { Bills, Parties, Party, Stock, Voucher, Outbox, EntryPage } from './screens/lists.js';
import { BillForm, MoneyForm, PartyForm, ItemForm } from './screens/entry.js';
import { Settings, Setup, Pair } from './screens/settings.js';

const PAGES = { due: Due, voucher: Voucher, party: Party, outbox: Outbox, entry: EntryPage, bill: BillForm, money: MoneyForm, newParty: PartyForm, newItem: ItemForm, settings: Settings, setup: Setup };
const WRITES = ['bill', 'money', 'newParty', 'newItem'];
const TABS = [['home', 'Home', Home], ['bills', 'Bills', Bills], ['new', 'New', null], ['parties', 'Parties', Parties], ['stock', 'Stock', Stock]];
const NEW = [['bill', { kind: 'sale' }, 'bills', 'Sales bill'], ['money', { kind: 'receipt' }, 'in', 'Money received'], ['money', { kind: 'payment' }, 'out', 'Money paid'], ['bill', { kind: 'purchase' }, 'cart', 'Purchase bill'], ['newParty', {}, 'people', 'New customer or supplier'], ['newItem', {}, 'stock', 'New item']];
let pageKey = 0;
// The iPhone's back swipe needs browser history; a preview frame may not allow it.
const history_ = { push() { try { history.pushState({ page: pageKey }, ''); return true; } catch { return false; } } };

/** Opens the iPhone's share sheet, or saves the file on devices that have none. */
async function shareFromPhone(file) {
  if (navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file], title: file.name });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: file.name });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
}

function Root({ store, banner, shareFile }) {
  const [, redraw] = useState(0), [tab, setTab] = useState('home'), [stack, setStack] = useState([]), [sheet, setSheet] = useState(null), [message, setMessage] = useState(null), native = useRef(true);
  useEffect(() => store.subscribe(() => redraw((n) => n + 1)), []);
  useEffect(() => { const pop = () => setStack((s) => s.slice(0, -1)); addEventListener('popstate', pop); return () => removeEventListener('popstate', pop); }, []);
  useEffect(() => { if (!message) return; const t = setTimeout(() => setMessage(null), 3500); return () => clearTimeout(t); }, [message]);
  const state = store.get();
  const nav = useMemo(() => ({
    store, entries: store.entries, setSheet, ask: (title, text, yes, go, no) => setSheet({ ask: { title, text, yes, go, no } }), toast: (text) => setMessage({ text }),
    open(name, props = {}) {
      if (name === 'tab') return setTab(props.tab);
      if (WRITES.includes(name) && store.readOnly()) return nav.toast('Read only is on. Turn on entries in Settings.');
      // The first bill of a company starts with a look at which ledgers it will use.
      if (name === 'bill' && !store.get().data[props.companyId].settings.checked) return nav.open('setup', { companyId: props.companyId, next: props });
      setMessage(null); native.current = history_.push(); setStack((s) => [...s, { key: ++pageKey, name, props }]);
    },
    replace(name, props = {}) { setMessage(null); setStack((s) => [...s.slice(0, -1), { key: ++pageKey, name, props }]); },
    back() { if (native.current) history.back(); else setStack((s) => s.slice(0, -1)); },
  }), []);
  const readOnly = store.readOnly(), value = { ...nav, state, shareFile, readOnly };
  if (!state.ready) return html`<div class="page cloth-all"><header class="cover"></header></div>`;
  if (!state.paired) return html`<${App.Provider} value=${value}><${Pair} /><//>`;

  const companies = state.pulse.companies, current = companies.find((c) => c.id === state.selected), Tab = TABS.find((t) => t[0] === tab)[2];
  const start = ([name, props], companyId) => { setSheet(null); nav.open(name, { ...props, companyId }); };
  const ready = companies.filter((c) => state.data[c.id]);
  return html`<${App.Provider} value=${value}>
    <div class="page root ${cloth(current)} ${stack.length ? 'under' : ''}">
      <header class="cover ${tab === 'home' ? '' : 'cover-slim'}">${banner && html`<p class="banner">${banner}</p>`}<div class="bar"><button class="switcher" onClick=${() => setSheet({ switch: true })}><h1>${current?.name ?? 'All companies'}</h1><${Icon} name="down" size="22" /></button><button class="bar-btn" aria-label="Settings" onClick=${() => nav.open('settings')}><${Icon} name="gear" /></button></div><${LinkState} /><div class="stitch"></div></header>
      <main class="scroll" key=${tab + state.selected}><${Tab} /></main>
      <nav class=${`tabs ${readOnly ? 'tabs-four' : ''}`} aria-label="Main">${TABS.filter(([id]) => id !== 'new' || !readOnly).map(([id, label]) => (id === 'new' ? html`<button class="tab-new" aria-label="Make a new entry" disabled=${!ready.length} onClick=${() => setSheet({ make: true, companyId: current?.id })}><i><${Icon} name="plus" size="28" /></i></button>` : html`<button class=${tab === id ? 'on' : ''} aria-current=${tab === id ? 'page' : undefined} onClick=${() => setTab(id)}><${Icon} name=${{ home: 'home', bills: 'bills', parties: 'people', stock: 'stock' }[id]} /><span>${label}</span></button>`))}</nav></div>
    ${stack.map((p, i) => { const P = PAGES[p.name]; return html`<div key=${p.key} class=${`layer ${i < stack.length - 1 ? 'under' : ''}`}><${P} ...${p.props} /></div>`; })}
    ${sheet?.switch && html`<${Sheet} title="Choose company" onClose=${() => setSheet(null)}>${[...(companies.length > 1 ? [{ id: 'all', name: 'All companies' }] : []), ...companies].map((c) => html`<button class="book ${c.id === 'all' ? 'cloth-all' : cloth(c)}" aria-pressed=${state.selected === c.id} onClick=${() => { store.select(c.id); setSheet(null); }}><i class="book-spine"></i><span class="row-main"><span class="row-title">${c.name}</span><span class="row-sub">${c.id === 'all' ? 'Added together' : c.online ? 'Open in Tally' : 'Not open in Tally'}</span></span>${state.selected === c.id && html`<${Icon} name="check" />`}</button>`)}<//>`}
    ${sheet?.make && (() => { const c = ready.find((x) => x.id === sheet.companyId) ?? (ready.length === 1 ? ready[0] : null); return html`<${Sheet} title=${c ? `New in ${c.name}` : 'Which company?'} onClose=${() => setSheet(null)}>${c ? NEW.filter((n) => n[0] !== 'newItem' || state.data[c.id].units.length).map((n) => html`<${Row} lead=${html`<span class="new-icon ${cloth(c)}"><${Icon} name=${n[2]} /></span>`} title=${n[3]} onClick=${() => start(n, c.id)} />`) : ready.map((x) => html`<button class="book ${cloth(x)}" onClick=${() => setSheet({ make: true, companyId: x.id })}><i class="book-spine"></i><span class="row-main"><span class="row-title">${x.name}</span></span><${Icon} name="next" size="20" /></button>`)}<//>`; })()}
    ${sheet?.ask && html`<${Sheet} title=${sheet.ask.title} onClose=${() => setSheet(null)}><div class="ask"><p class="prose">${sheet.ask.text}</p><button class=${`btn ${sheet.ask.no ? '' : 'btn-bad'}`} onClick=${() => { setSheet(null); sheet.ask.go(); }}>${sheet.ask.yes}</button><button class="btn btn-quiet" onClick=${() => setSheet(null)}>${sheet.ask.no ?? 'Keep it'}</button></div><//>`}
    ${message && html`<div class="toast" role="status">${message.text}</div>`}<//>`;
}

export function start(api, db, { banner, nativeBack = true, shareFile = shareFromPhone } = {}) {
  if (!nativeBack) history_.push = () => false;
  const store = createStore(api, db);
  render(html`<${Root} store=${store} banner=${banner} shareFile=${shareFile} />`, document.getElementById('app'));
  store.start();
  return store;
}
