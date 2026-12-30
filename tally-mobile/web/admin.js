const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter((k) => k !== null && k !== undefined)); return n; };
const post = async (url, body = {}) => { const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); $('error').textContent = r.ok ? '' : (await r.json()).error; await load(); };
const row = (title, sub, button, bad) => el('div', { className: 'row' }, el('span', { className: 'row-main' }, el('span', { className: 'row-title', textContent: title }), el('span', { className: `row-sub${bad ? ' late' : ''}`, textContent: sub })), button);
const quiet = (text, onclick) => el('button', { className: 'btn btn-quiet', textContent: text, onclick });
let last = '';

async function load() {
  let s;
  try { s = await (await fetch('/status', { cache: 'no-store' })).json(); } catch { $('summary').textContent = 'The helper has stopped. Start it again from the Start menu.'; last = ''; return; }
  const seen = JSON.stringify(s);
  if (seen === last) return;
  last = seen;
  const open = s.companies.filter((c) => c.online);
  $('summary').textContent = open.length ? `Connected to Tally. Open now: ${open.map((c) => c.name).join(', ')}.` : 'No company is open in Tally yet. Open Tally and your companies.';

  const phone = $('phone'), device = s.devices[0];
  if (device) phone.replaceChildren(row(device.name, `Paired ${new Date(device.pairedAt).toLocaleDateString('en-IN')}. Last seen ${new Date(device.seenAt).toLocaleString('en-IN')}.`, quiet('Remove this phone', () => confirm('Remove this phone? It will lose access straight away.') && post('/unpair', { id: device.id }))));
  else if (!s.address) phone.replaceChildren(el('p', { textContent: 'The private link is not set up yet. Run Install.bat again to finish it.' }));
  else if (!s.code) phone.replaceChildren(el('p', { textContent: 'Only one phone can be paired. Make a code when you have the iPhone in your hand. It works once, for 10 minutes.' }), el('button', { className: 'btn', textContent: 'Make pairing code', onclick: () => post('/code') }));
  else {
    const qr = qrcode(0, 'M'); qr.addData(s.address); qr.make();
    const box = el('div', { className: 'qr' }); box.innerHTML = qr.createSvgTag({ scalable: true, margin: 0 });
    phone.replaceChildren(el('div', { className: 'two' }, box, el('div', {}, el('ol', {}, ...['Scan this with the iPhone camera and open it in Safari.', 'Tap Share, then Add to Home Screen.', 'Open Tally from the new icon and enter this code:'].map((t) => el('li', { textContent: t }))), el('p', { className: 'code', textContent: `${s.code.text.slice(0, 4)} ${s.code.text.slice(4)}` }), el('p', { className: 'row-sub', textContent: `Works until ${new Date(s.code.until).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}` }))));
  }

  const same = (a, b) => a.host === b.host && a.port === b.port;
  $('pcs').replaceChildren(...s.pcs.map((p) => row(`${p.host}, port ${p.port}`, p.status === 'Connected' ? (p.open.length ? `Connected. Open: ${p.open.join(', ')}.` : 'Connected, but no company is open.') : p.status, s.pcs.length > 1 ? quiet('Remove', () => post('/pcs', { pcs: s.pcs.filter((x) => !same(x, p)) })) : null, p.status !== 'Connected')));
  $('addPc').onsubmit = (e) => { e.preventDefault(); const p = { host: $('host').value.trim(), port: Number($('port').value) || 9000 }; if (!s.pcs.some((x) => same(x, p))) post('/pcs', { pcs: [...s.pcs, p] }); $('host').value = ''; };
  $('allow').replaceChildren(row(s.allowEntries ? 'On' : 'Read only', s.allowEntries ? 'Bills and other entries saved on the phone go into Tally.' : 'The phone can only look. Nothing can be written to Tally.', quiet(s.allowEntries ? 'Make it read only' : 'Turn on entries', () => (s.allowEntries || confirm('Entries saved on the phone will go into your real Tally books. Turn them on?')) && post('/allow-entries', { on: !s.allowEntries }))));
  $('link').textContent = !s.address ? 'Not set up yet.' : `${s.address}. ${s.link ?? 'Not running'}`;
  $('waitingBox').hidden = !s.waiting.length;
  $('waiting').replaceChildren(...s.waiting.map((w) => row(`${w.title} (${w.ref})`, w.error ?? 'Waiting for Tally', null, Boolean(w.error))));
}
load(); setInterval(load, 2500);
