import { html, createContext, useContext, useEffect, useMemo, useRef, useState } from './vendor/preact-htm.js';
import { matches } from './format.js';
export { html, useEffect, useMemo, useRef, useState };

export const App = createContext(null);
export const useApp = () => useContext(App);

const PATHS = {
  home: 'M4 11.5 12 5l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5h-5v5H5a1 1 0 0 1-1-1z', bills: 'M6 3.5h12v17l-3-2-3 2-3-2-3 2zM9 8.5h6M9 12.5h6', people: 'M9 11a3.2 3.2 0 1 0 0-6.4A3.2 3.2 0 0 0 9 11zM3.5 19c.4-3 2.6-4.8 5.5-4.8s5.100 1.800 5.500 4.800M16 5a3 3 0 0 1 0 5.800M17 14.300c2 .5 3.300 2.100 3.600 4.700',
  stock: 'M12 3.500 20 8v8l-8 4.500L4 16V8zM4 8l8 4.500L20 8M12 12.500v8', plus: 'M12 5v14M5 12h14', back: 'M14.500 5 8 12l6.500 7', close: 'M6 6l12 12M18 6 6 18', down: 'm6 9.500 6 6 6-6', next: 'm9.500 6 6 6-6 6', search: 'M10.500 17a6.500 6.500 0 1 0 0-13 6.500 6.500 0 0 0 0 13zM15.500 15.500 20 20',
  check: 'm5 12.500 4.500 4.500L19 7.500', clock: 'M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM12 7.500V12l3 2', alert: 'M12 4 21 19.500H3zM12 10v4.500M12 17v.200', share: 'M12 15V4M8 7.500 12 3.500l4 4M6 11.500v8h12v-8', phone: 'M6 4h3l1.500 4-2 1.500a10 10 0 0 0 5 5l1.500-2 4 1.500v3a1.500 1.500 0 0 1-1.600 1.500C10.500 18 6 13.500 4.500 5.600A1.500 1.500 0 0 1 6 4z', gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 9.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5zM9 19.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z',
  bin: 'M5 7h14M10 7V4.500h4V7M7 7l.8 12.500h8.400L17 7', in: 'M12 4v11M7.500 11 12 15.500 16.500 11M5 20h14', out: 'M12 15.500V4.500M7.500 9 12 4.500 16.500 9M5 20h14', cart: 'M4 5h2l2 10h9l2-7H7M9 19.200v.1M16 19.200v.1', chat: 'M4.500 19.500 6 15.700A7.500 7.500 0 1 1 9 18.300z',
};
export const Icon = ({ name, size = 24 }) => html`<svg class="icon" width=${size} height=${size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d=${PATHS[name]} /></svg>`;

/** Each company is a book with its own cloth. The colour is used only for that company, everywhere. */
export const cloth = (c) => (c ? `cloth-${(c.order ?? 0) % 4}` : 'cloth-all');

export function Page({ title, sub, tone = 'cloth-all', action, foot, children }) {
  const { back } = useApp();
  return html`<div class="page ${tone}"><header class="cover cover-slim"><div class="bar"><button class="bar-btn" onClick=${back} aria-label="Back"><${Icon} name="back" /></button><div class="bar-title"><h1>${title}</h1>${sub && html`<p>${sub}</p>`}</div><div class="bar-end">${action}</div></div><div class="stitch"></div></header>
    <main class="scroll">${children}</main>${foot && html`<footer class="foot">${foot}</footer>`}</div>`;
}

export function Sheet({ title, onClose, children, tall }) {
  const ref = useRef();
  useEffect(() => {
    const before = document.activeElement; ref.current?.focus({ preventScroll: true });
    const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('keydown', key); before?.focus?.({ preventScroll: true }); };
  }, []);
  return html`<div class="shade" onClick=${(e) => e.target === e.currentTarget && onClose()}><div class="sheet ${tall ? 'sheet-tall' : ''}" role="dialog" aria-modal="true" aria-label=${title} tabindex="-1" ref=${ref}>
    <div class="sheet-head"><h2>${title}</h2><button class="icon-btn" onClick=${onClose} aria-label="Close"><${Icon} name="close" /></button></div><div class="sheet-body">${children}</div></div></div>`;
}

export const Section = ({ title, end, children, flush }) => html`<section class="leaf ${flush ? 'leaf-flush' : ''}">${title && html`<div class="leaf-head"><h2>${title}</h2>${end}</div>`}${children}</section>`;
export const Segments = ({ value, options, onChange, label }) => html`<div class="segments" role="group" aria-label=${label}>${options.map(([v, text]) => html`<button class=${v === value ? 'on' : ''} aria-pressed=${v === value} onClick=${() => onChange(v)}>${text}</button>`)}</div>`;
export const Empty = ({ title, children }) => html`<div class="empty"><p class="empty-title">${title}</p>${children}</div>`;
export const Row = ({ onClick, title, sub, end, endSub, lead, tone = '' }) => html`<${onClick ? 'button' : 'div'} class="row ${tone}" onClick=${onClick}>${lead}<span class="row-main"><span class="row-title">${title}</span>${sub && html`<span class="row-sub">${sub}</span>`}</span>${(end || endSub) && html`<span class="row-end"><span class="row-num">${end}</span>${endSub && html`<span class="row-sub">${endSub}</span>`}</span>`}<//>`;

export const Search = ({ value, onInput, placeholder }) => html`<label class="search"><${Icon} name="search" size="20" /><input type="search" enterkeyhint="search" autocomplete="off" autocorrect="off" placeholder=${placeholder} aria-label=${placeholder} value=${value} onInput=${(e) => onInput(e.target.value)} /></label>`;

let fieldId = 0;
export function Field({ label, hint, error, children }) {
  const id = useMemo(() => `f${++fieldId}`, []);
  return html`<div class="field ${error ? 'field-bad' : ''}"><label for=${id}>${label}</label>${children(id)}${(error || hint) && html`<p class="field-note">${error || hint}</p>`}</div>`;
}
export const Input = ({ label, hint, error, value, onInput, type = 'text', ...rest }) => html`<${Field} label=${label} hint=${hint} error=${error}>${(id) => (rest.rows ? html`<textarea id=${id} rows=${rest.rows} value=${value} onInput=${(e) => onInput(e.target.value)} placeholder=${rest.placeholder} />` : html`<input id=${id} type=${type} value=${value} onInput=${(e) => onInput(e.target.value)} autocomplete="off" ...${rest} />`)}<//>`;
/** A number box that brings up the iPhone number pad and keeps only digits and one point. */
export const cleanNumber = (s) => { const [a, ...b] = s.replace(/,/g, '.').replace(/[^\d.]/g, '').split('.'); return b.length ? `${a}.${b.join('')}` : a; };
export const NumberInput = ({ onInput, ...p }) => html`<${Input} ...${p} inputmode="decimal" onInput=${(v) => onInput(cleanNumber(v))} />`;
export const Toggle = ({ label, hint, value, onChange }) => html`<label class="toggle"><span><span>${label}</span>${hint && html`<span class="row-sub">${hint}</span>`}</span><input type="checkbox" role="switch" checked=${value} onChange=${(e) => { const on = e.target.checked; e.target.checked = value; onChange(on); }} /><i aria-hidden="true"></i></label>`;

/** A box that opens a searchable list. options: [{ value, title, sub, end }] */
export function Picker({ label, value, options, onChange, placeholder = 'Choose', error, hint, search = true, onNew, newLabel, allowNone }) {
  const [open, setOpen] = useState(false);
  const chosen = options.find((o) => o.value === value);
  return html`<${Field} label=${label} error=${error} hint=${hint}>${(id) => html`<button type="button" id=${id} class="pick ${value ? '' : 'pick-empty'}" onClick=${() => setOpen(true)}><span>${chosen?.title ?? (value || placeholder)}</span><${Icon} name="down" size="20" /></button>`}<//>
    ${open && html`<${Chooser} title=${label} options=${allowNone ? [{ value: '', title: allowNone }, ...options] : options} value=${value} search=${search} onNew=${onNew} newLabel=${newLabel} onClose=${() => setOpen(false)} onChoose=${(v) => { setOpen(false); onChange(v); }} />`}`;
}
export function Chooser({ title, options, value, search = true, onChoose, onClose, onNew, newLabel }) {
  const [q, setQ] = useState(''), [limit, setLimit] = useState(60);
  const found = useMemo(() => options.filter((o) => !q.trim() || matches(`${o.title} ${o.sub ?? ''}`, q.trim())), [q, options]);
  return html`<${Sheet} title=${title} tall=${search} onClose=${onClose}>${search && options.length > 7 && html`<${Search} value=${q} onInput=${setQ} placeholder="Search" />`}
    ${onNew && html`<button class="row row-new" onClick=${() => { onClose(); onNew(q.trim()); }}><${Icon} name="plus" /><span class="row-main"><span class="row-title">${q.trim() ? `Add “${q.trim()}”` : newLabel}</span></span></button>`}
    ${found.slice(0, limit).map((o) => html`<button class="row" key=${o.value} aria-pressed=${o.value === value} onClick=${() => onChoose(o.value)}><span class="row-main"><span class="row-title">${o.title}</span>${o.sub && html`<span class="row-sub">${o.sub}</span>`}</span>${o.end && html`<span class="row-end"><span class="row-num">${o.end}</span></span>`}${o.value === value && html`<${Icon} name="check" size="20" />`}</button>`)}
    ${found.length > limit && html`<button class="more" onClick=${() => setLimit(limit + 100)}>Show more</button>`}${!found.length && html`<${Empty} title="Nothing found"><p>Try fewer letters.</p><//>`}<//>`;
}

export const STATUS = {
  phone: ['clock', 'Saved on this phone', 'It goes to Tally when the Tally computer is on.'], waiting: ['clock', 'Waiting for Tally', 'It goes in as soon as this company is open in Tally.'], sending: ['clock', 'Going into Tally', ''], checking: ['clock', 'Checking with Tally', 'Tally did not answer clearly. Looking for this entry before trying again, so it is never saved twice.'],
  posted: ['check', 'In Tally', ''], failed: ['alert', 'Not in Tally', ''],
};
export const Status = ({ entry }) => { const [icon, text] = STATUS[entry.status]; return html`<span class="status status-${entry.status}"><${Icon} name=${entry.warning ? 'alert' : icon} size="16" />${entry.warning ? 'Check in Tally' : text}</span>`; };
