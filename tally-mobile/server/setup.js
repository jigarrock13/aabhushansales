// Works out how a company bills, by looking at its own ledgers and its last few bills,
// so the owner only has to check the answers instead of filling in a form.
import { checkGstin } from '../shared/gst.js';

export const GST_RATES = [0, 0.25, 1.5, 3, 5, 12, 18, 28, 40];
const norm = (s) => String(s ?? '').trim().toLowerCase();

/** Marks every ledger with what it is for, from Tally's own groups and never from its name. */
export function classify(ledgers, groups) {
  const parents = new Map(groups.map((g) => [norm(g.name), g]));
  const kinds = [['sundry debtors', 'customer'], ['sundry creditors', 'supplier'], ['cash-in-hand', 'cash'], ['bank accounts', 'bank'], ['bank od a/c', 'bank'], ['bank occ a/c', 'bank'],
    ['duties & taxes', 'tax'], ['sales accounts', 'sales'], ['purchase accounts', 'purchase']];
  for (const l of ledgers) {
    l.kind = 'other';
    const seen = new Set();
    for (let g = l.group; g && !seen.has(norm(g)); g = parents.get(norm(g))?.parent) {
      seen.add(norm(g));
      const hit = kinds.find(([name]) => name === norm(g) || name === norm(parents.get(norm(g))?.reserved));
      if (hit) { l.kind = hit[1]; break; }
    }
    if (l.kind === 'tax') l.head = headOf(l);
  }
  return ledgers;
}
function headOf(l) {
  const t = norm(l.dutyHead) + ' ' + (l.dutyHead ? '' : norm(l.name));
  if (/central tax|cgst/.test(t)) return 'cgst';
  if (/state tax|sgst|utgst/.test(t)) return 'sgst';
  if (/integrated tax|igst/.test(t)) return 'igst';
  return '';
}

/** The base type a voucher type stands on: "Tax Invoice" under "Sales" counts as Sales. */
export function baseType(name, types) {
  const seen = new Set();
  let cur = types.find((t) => norm(t.name) === norm(name));
  while (cur && norm(cur.parent) !== norm(cur.name) && !seen.has(cur.name)) {
    seen.add(cur.name);
    const up = types.find((t) => norm(t.name) === norm(cur.parent));
    if (!up) return cur.parent;
    cur = up;
  }
  return cur?.name ?? name;
}

const mostUsed = (list) => {
  const count = new Map();
  for (const x of list) if (x) count.set(x, (count.get(x) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
};
const rateIn = (l) => l.rate || Number(l.name.match(/(\d+(?:\.\d+)?)\s*%?/)?.[1]) || 0;

/** details: recent sales and purchase vouchers with their ledger lines */
export function suggestSettings({ ledgers, voucherTypes, godowns, info }, details) {
  const byName = new Map(ledgers.map((l) => [l.name, l]));
  const kindOf = (name) => byName.get(name)?.kind;
  const pickSide = (base) => {
    const used = details.filter((d) => baseType(d.type, voucherTypes) === base);
    const kind = base === 'Sales' ? 'sales' : 'purchase';
    const own = ledgers.filter((l) => l.kind === kind);
    const lineLedgers = (d) => [...d.items.map((i) => i.ledger), ...d.ledgers.map((l) => l.name).filter((n) => kindOf(n) === kind)];
    const isInter = (d) => d.ledgers.some((l) => byName.get(l.name)?.head === 'igst');
    const local = mostUsed(used.filter((d) => !isInter(d)).flatMap(lineLedgers)) ?? own[0]?.name ?? '';
    const inter = mostUsed(used.filter(isInter).flatMap(lineLedgers)) ?? local;
    const sideWord = base === 'Sales' ? /output|sales|payable/i : /input|purchase|credit/i, otherWord = base === 'Sales' ? /input|purchase/i : /output|sales/i;
    const tax = {};
    for (const head of ['cgst', 'sgst', 'igst']) {
      const all = ledgers.filter((l) => l.kind === 'tax' && l.head === head);
      const fits = all.filter((l) => sideWord.test(l.name));
      const pool = fits.length ? fits : all.filter((l) => !otherWord.test(l.name));
      const seen = mostUsed(used.flatMap((d) => d.ledgers.map((l) => l.name)).filter((n) => byName.get(n)?.head === head));
      tax[head] = { '*': seen ?? (pool.find((l) => !rateIn(l)) ?? pool[0])?.name ?? '' };
      // Companies that keep one ledger per rate ("Output CGST 1.5%")
      const rated = pool.filter(rateIn);
      if (new Set(rated.map(rateIn)).size > 1) for (const l of rated) tax[head][rateIn(l)] ??= l.name;
    }
    const type = mostUsed(used.map((d) => d.type)) ?? voucherTypes.find((t) => baseType(t.name, voucherTypes) === base && t.active)?.name ?? base;
    return { type, ledger: local, interLedger: inter, tax, usesItems: used.length ? used.filter((d) => d.items.length).length * 2 >= used.length : null,
      usesGst: used.length ? used.some((d) => d.ledgers.some((l) => byName.get(l.name)?.head)) : null, details: used };
  };
  const sales = pickSide('Sales'), purchase = pickSide('Purchase');
  const type = (base) => voucherTypes.find((t) => baseType(t.name, voucherTypes) === base && t.active)?.name ?? base;
  const roundOff = mostUsed(details.flatMap((d) => d.ledgers.map((l) => l.name)).filter((n) => /round/i.test(n))) ?? ledgers.find((l) => /round/i.test(l.name) && l.kind !== 'tax')?.name ?? '';
  // Bills without items do not name a rate, so it is worked out from the tax they carry.
  const impliedRate = (d) => {
    const sum = (test) => d.ledgers.filter((l) => test(byName.get(l.name))).reduce((s, l) => s + Math.abs(l.amount), 0);
    const taxable = sum((l) => l?.kind === 'sales'), tax = sum((l) => l?.kind === 'tax' && l.head), exact = (tax / taxable) * 100;
    return taxable ? GST_RATES.find((r) => Math.abs(r - exact) < 0.05) ?? null : null;
  };
  const rates = (list) => list.flatMap((d) => (d.items.length ? d.items.map((i) => i.gstRate) : [impliedRate(d)])).filter((r) => r !== null && r !== undefined);
  const seenRates = rates(sales.details);
  const strip = ({ usesItems, usesGst, details: _, ...rest }) => rest;
  const gstin = checkGstin(info.gstin);
  return {
    items: sales.usesItems ?? true, gst: sales.usesGst ?? Boolean(sales.tax.cgst['*'] && sales.tax.sgst['*']),
    sales: strip(sales), purchase: strip(purchase), receiptType: type('Receipt'), paymentType: type('Payment'),
    roundOff, roundToRupee: Boolean(roundOff), godown: mostUsed(details.flatMap((d) => d.items.map((i) => i.godown))) ?? godowns.find((g) => /main location/i.test(g)) ?? godowns[0] ?? '',
    gstRate: seenRates.length ? Number(mostUsed(seenRates.map(String))) : 3, hsn: '', state: info.state || gstin.state || '', gstin: info.gstin || '',
    invoice: { name: '', address: info.address || '', phone: info.phone || '', email: info.email || '', bank: '', terms: '' },
    checked: false,
  };
}

/** What still has to be chosen before this company can take an entry of this kind. */
export function missingSettings(settings, kind) {
  if (kind !== 'sale' && kind !== 'purchase') return [];
  const side = kind === 'sale' ? settings.sales : settings.purchase, word = kind === 'sale' ? 'sales' : 'purchase';
  const out = [];
  if (!side.ledger) out.push(`${word} ledger`);
  if (settings.gst) {
    for (const h of ['cgst', 'sgst', 'igst']) if (!side.tax[h]['*']) out.push(`${h.toUpperCase()} ledger for ${word}`);
    if (!settings.state) out.push("your company's state");
  }
  if (settings.roundToRupee && !settings.roundOff) out.push('round-off ledger');
  return out;
}
export const taxLedger = (side, head, rate) => side.tax[head][String(rate)] || side.tax[head]['*'];
