// The customer's copy of a bill, drawn on the phone from what Tally holds.
import { Regular, Bold } from './fonts/pdf-fonts.js';
import { amountInWords, computeBill } from './shared/gst.js';
import { num2 as screenNumber, qty, fullDate } from './format.js';

// The bill's typeface has a plain hyphen but not the typographic minus used on screen.
const num2 = (p) => screenNumber(p).replace('−', '-');

let loading;
export const loadPdf = () => (globalThis.jspdf ? Promise.resolve() : (loading ??= new Promise((resolve, reject) => { const s = document.createElement('script'); s.src = new URL('./vendor/jspdf.js', import.meta.url).href; s.onload = resolve; s.onerror = () => { loading = null; reject(new Error('The PDF maker could not be loaded.')); }; document.head.append(s); })));

const CLOTH = [[158, 31, 50], [45, 74, 174], [138, 85, 0], [11, 107, 83]];

/** What the bill says, worked out from the voucher's own ledger lines. */
export function billParts(v, company) {
  const kind = new Map(company.ledgers.map((l) => [l.name, l])), item = new Map(company.items.map((i) => [i.name, i]));
  const others = v.ledgers.filter((l) => l.name !== v.party);
  const lines = v.items.length ? v.items.map((i) => ({ ...i, gstRate: i.gstRate ?? item.get(i.name)?.gstRate ?? null, hsn: i.hsn || item.get(i.name)?.hsn || '' }))
    : others.filter((l) => ['sales', 'purchase'].includes(kind.get(l.name)?.kind)).map((l) => ({ name: l.name, amount: Math.abs(l.amount), hsn: '', gstRate: null }));
  const charges = others.filter((l) => !['sales', 'purchase'].includes(kind.get(l.name)?.kind)).map((l) => ({ name: l.name, head: kind.get(l.name)?.head, amount: v.ledgers.find((x) => x.name === v.party)?.amount < 0 ? l.amount : -l.amount }));
  const words = { cgst: 'CGST', sgst: 'SGST', igst: 'IGST' };
  return { lines, taxable: lines.reduce((s, l) => s + l.amount, 0), charges: charges.map((c) => ({ ...c, label: words[c.head] ?? c.name })) };
}

/** Tax per HSN and rate. Left out if it does not add up exactly to the tax Tally holds. */
export function gstSummary(v, parts) {
  const tax = (head) => parts.charges.filter((c) => c.head === head).reduce((s, c) => s + c.amount, 0), inter = tax('igst') !== 0;
  if (!parts.lines.length || parts.lines.some((l) => l.gstRate === null) || !parts.charges.some((c) => c.head)) return null;
  const rows = new Map();
  for (const l of parts.lines) { const k = `${l.hsn}|${l.gstRate}`, r = rows.get(k) ?? { hsn: l.hsn, rate: l.gstRate, taxable: 0 }; r.taxable += l.amount; rows.set(k, r); }
  const list = [...rows.values()].map((r) => { const { cgst, sgst, igst } = computeBill({ lines: [{ amount: r.taxable / 100, gstRate: r.rate }], interState: inter, roundToRupee: false }); return { ...r, cgst, sgst, igst }; });
  return ['cgst', 'sgst', 'igst'].every((h) => list.reduce((s, r) => s + r[h], 0) === tax(h)) ? { inter, list } : null;
}

export function makeBillPdf(v, company) {
  const { jsPDF } = globalThis.jspdf, doc = new jsPDF({ unit: 'mm', format: 'a4' });
  doc.addFileToVFS('r.ttf', Regular); doc.addFont('r.ttf', 'Anek', 'normal'); doc.addFileToVFS('b.ttf', Bold); doc.addFont('b.ttf', 'Anek', 'bold');
  const s = company.settings, inv = s.invoice, buyer = company.ledgers.find((l) => l.name === v.party) ?? {}, parts = billParts(v, company), color = CLOTH[(company.order ?? 0) % 4], ink = [29, 27, 34], soft = [95, 91, 105];
  const L = 14, R = 196, foot = 283;
  const text = (t, x, y, { size = 9, bold = false, align = 'left', c = ink } = {}) => { doc.setFont('Anek', bold ? 'bold' : 'normal').setFontSize(size).setTextColor(...c); doc.text(String(t), x, y, { align }); };
  const wrap = (t, w, size = 9, bold = false) => { doc.setFont('Anek', bold ? 'bold' : 'normal').setFontSize(size); return doc.splitTextToSize(String(t), w); };
  const rule = (y, c = [210, 207, 216], w = 0.2) => { doc.setDrawColor(...c).setLineWidth(w).line(L, y, R, y); };
  const safe = (t) => String(t ?? '').replace(/[^\x20-\x7e\u00a0₹×–’\n]/g, '?');

  let y = 20;
  const name = wrap(safe(inv.name || company.name), 110, 17, true);
  text(name.join('\n'), L, y, { size: 17, bold: true, c: color });
  text(s.gst ? 'Tax invoice' : 'Invoice', R, y, { size: 13, bold: true, align: 'right' });
  let ly = y + 6 + (name.length - 1) * 6.5, ry = y + 7;
  for (const line of [...safe(inv.address).split('\n').flatMap((a) => wrap(a, 105)), [inv.phone, inv.email].filter(Boolean).join('   '), s.gst && s.gstin && `GSTIN ${s.gstin}`].filter(Boolean)) { text(line, L, ly, { c: soft }); ly += 4.4; }
  for (const [k, val] of [['Bill no.', v.no || 'Not numbered'], ['Date', fullDate(v.date)]]) { text(k, R - 38, ry, { c: soft }); text(safe(val), R, ry, { align: 'right', bold: true }); ry += 5; }
  y = Math.max(ly, ry) + 1;
  rule(y, color, 0.7); y += 7;
  text('Bill to', L, y, { c: soft }); y += 5;
  text(safe(v.party), L, y, { size: 11, bold: true }); y += 4.8;
  const place = v.placeOfSupply || buyer.state;
  for (const line of [...safe(v.address || buyer.address).split('\n').flatMap((a) => wrap(a, 110)), [buyer.state, buyer.phone].filter(Boolean).join('   '), s.gst && (v.gstin || buyer.gstin) && `GSTIN ${v.gstin || buyer.gstin}`, s.gst && place && `Place of supply: ${place}`].filter(Boolean)) { text(line, L, y, { c: soft }); y += 4.4; }
  y += 3;

  const items = v.items.length > 0, disc = parts.lines.some((l) => l.disc);
  const cols = [['#', L + 1, 'left'], ['Description', L + 8, 'left'], ...(s.gst ? [['HSN', items ? 92 : 130, 'left']] : []), ...(items ? [['Qty', 124, 'right'], ['Rate', 144, 'right'], ...(disc ? [['Disc %', 156, 'right']] : [])] : []), ...(s.gst ? [['GST %', 168, 'right']] : []), ['Amount', R - 1, 'right']];
  const head = () => { doc.setFillColor(243, 242, 246).rect(L, y - 4.6, R - L, 7, 'F'); for (const [t, x, align] of cols) text(t, x, y, { size: 8.5, bold: true, align }); y += 7.5; };
  const newPage = (need, table) => { if (y + need < foot) return; doc.addPage(); y = 20; if (table) head(); };
  head();
  const nameWidth = (items ? (s.gst ? 88 : 108) : 126) - (L + 8);
  parts.lines.forEach((l, i) => {
    const title = wrap(safe(l.name), nameWidth); newPage(title.length * 4.4 + 4, true);
    const cell = { '#': i + 1, HSN: l.hsn, Qty: `${qty(l.qty)} ${l.unit ?? ''}`, Rate: l.rate !== undefined ? num2(Math.round(l.rate * 100)) : '', 'Disc %': l.disc || '', 'GST %': l.gstRate ?? '', Amount: num2(l.amount) };
    for (const [t, x, align] of cols) if (t !== 'Description') text(safe(cell[t]), x, y, { align });
    text(title.join('\n'), L + 8, y); y += title.length * 4.4 + 1.2; rule(y - 1.6); y += 2.4;
  });

  newPage(34 + parts.charges.length * 5); y += 2;
  const top = y, line = (k, val, big) => { text(safe(k), 140, y, { size: big ? 11 : 9, bold: big, c: big ? ink : soft }); text(val, R - 1, y, { size: big ? 11 : 9, bold: big, align: 'right' }); y += big ? 7 : 5; };
  if (parts.charges.length) line(s.gst ? 'Taxable value' : 'Subtotal', num2(parts.taxable));
  for (const c of parts.charges) line(c.label, num2(c.amount));
  rule(y - 2.6, color, 0.4); y += 2.2; line('Total', `₹${num2(v.amount)}`, true);
  let by = top;
  text('Amount in words', L, by, { c: soft }); by += 4.8;
  for (const w of wrap(amountInWords(v.amount), 108)) { text(w, L, by); by += 4.4; }
  y = Math.max(y, by) + 5;
  const sum = s.gst && gstSummary(v, parts);
  if (sum) {
    newPage(14 + sum.list.length * 5);
    const at = sum.inter ? [['HSN', L + 1, 'left', 'hsn'], ['GST %', 62, 'right', 'rate'], ['Taxable value', 100, 'right', 'taxable'], ['IGST', 130, 'right', 'igst']] : [['HSN', L + 1, 'left', 'hsn'], ['GST %', 62, 'right', 'rate'], ['Taxable value', 100, 'right', 'taxable'], ['CGST', 130, 'right', 'cgst'], ['SGST', 160, 'right', 'sgst']];
    for (const [t, x, align] of at) text(t, x, y, { size: 8.5, bold: true, align }); y += 1.8; rule(y); y += 4;
    for (const r of sum.list) { for (const [, x, align, k] of at) text(['hsn', 'rate'].includes(k) ? safe(r[k]) : num2(r[k]), x, y, { size: 8.5, align, c: soft }); y += 4.6; }
    y += 4;
  }
  for (const [t, body] of [['Bank details', inv.bank], ['Terms', inv.terms]]) if (body?.trim()) {
    const ls = safe(body).split('\n').flatMap((a) => wrap(a, 108)); newPage(ls.length * 4.4 + 10); text(t, L, y, { bold: true }); y += 4.8; for (const x of ls) { text(x, L, y, { c: soft }); y += 4.4; } y += 3;
  }
  newPage(26); y = Math.max(y + 4, y);
  text(`For ${safe(inv.name || company.name)}`, R - 1, y, { align: 'right', bold: true }); text('Authorised signatory', R - 1, y + 18, { align: 'right', c: soft });
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) { doc.setPage(p); if (v.cancelled) text('Cancelled', 105, 150, { size: 60, bold: true, align: 'center', c: [235, 190, 195] }); if (pages > 1) text(`Page ${p} of ${pages}`, R, 290, { size: 8, align: 'right', c: soft }); }
  const file = `${company.name} ${v.no || v.date}.pdf`.replace(/[\\/:*?"<>|]+/g, '-');
  return new File([doc.output('blob')], file, { type: 'application/pdf' });
}
