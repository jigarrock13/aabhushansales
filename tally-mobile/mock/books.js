// Invented books for three invented companies, each billing in a different way.
// Used by the practice Tally, the tests and the online preview. No real business data.
import { computeBill, addDays, todayIso, sameState } from '../shared/gst.js';

function random(seed) { let s = seed; return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const GROUPS = [['Sundry Debtors', 'Current Assets'], ['Sundry Creditors', 'Current Liabilities'], ['Cash-in-Hand', 'Current Assets'], ['Bank Accounts', 'Current Assets'], ['Duties & Taxes', 'Current Liabilities'],
  ['Sales Accounts', ''], ['Purchase Accounts', ''], ['Indirect Expenses', ''], ['Current Assets', ''], ['Current Liabilities', '']];
const BASE_TYPES = ['Sales', 'Purchase', 'Receipt', 'Payment', 'Journal', 'Contra', 'Credit Note', 'Debit Note'];

const CUSTOMERS = [['Meera Bangles', 'Gujarat', '24', 'Ring Road, Surat'], ['Shringar Point', 'Maharashtra', '27', 'Zaveri Bazaar, Mumbai'], ['Kalyani Fancy Store', 'Gujarat', '24', 'Manek Chowk, Ahmedabad'], ['Rajwadi Collection', 'Rajasthan', '08', 'Johari Bazaar, Jaipur'],
  ['Nakshatra Imitation', 'Gujarat', '24', 'Varachha Road, Surat'], ['Devi Novelty', 'Uttar Pradesh', '09', 'Aminabad, Lucknow'], ['Payal Jewels', 'Gujarat', '24', 'Mandvi, Vadodara'], ['Sakhi Creation', 'Delhi', '07', 'Sadar Bazaar, Delhi'],
  ['Roop Sagar', 'Madhya Pradesh', '23', 'Sarafa Bazaar, Indore'], ['Tulsi Ornaments', 'Gujarat', '24', 'Gondal Road, Rajkot'], ['Annapurna Traders', 'Telangana', '36', 'Begum Bazaar, Hyderabad'], ['Heena Bangle House', 'Karnataka', '29', 'Chickpet, Bengaluru'],
  ['Gauri Accessories', 'Gujarat', '24', 'Station Road, Navsari'], ['Lavanya Boutique', 'Tamil Nadu', '33', 'T Nagar, Chennai']];
const SUPPLIERS = [['Om Casting Works', 'Gujarat', '24', 'Katargam, Surat'], ['Pearl Stone House', 'Rajasthan', '08', 'Gopalji ka Rasta, Jaipur'], ['Balaji Packaging', 'Gujarat', '24', 'Udhna, Surat'], ['Shree Plating', 'Gujarat', '24', 'Sachin GIDC, Surat']];
const ITEMS = [['AD necklace set 1101', 'Necklaces', 'Set', 640], ['AD necklace set 1108', 'Necklaces', 'Set', 725], ['Kundan choker 2204', 'Necklaces', 'Set', 890], ['Temple long haar 2310', 'Necklaces', 'Pcs', 1150], ['Micro mangalsutra 18 inch', 'Mangalsutra', 'Pcs', 185],
  ['Micro mangalsutra 24 inch', 'Mangalsutra', 'Pcs', 240], ['CZ bangles 2.4', 'Bangles', 'Pair', 310], ['CZ bangles 2.6', 'Bangles', 'Pair', 310], ['Rajwadi kada', 'Bangles', 'Pair', 455], ['Temple jhumka 401', 'Earrings', 'Pair', 145], ['AD studs card', 'Earrings', 'Dzn', 420],
  ['Chandbali 415', 'Earrings', 'Pair', 210], ['Adjustable ring tray', 'Rings', 'Dzn', 380], ['Bridal maang tikka', 'Hair', 'Pcs', 165], ['Haath phool 77', 'Hand', 'Pair', 275], ['Payal ghungroo', 'Anklets', 'Pair', 120]];

function gstin(code, i) {
  // ZZZZZ and numbers starting with 1 cannot belong to a real business or phone.
  const base = `${code}ZZZZZ${String(1000 + i * 37).slice(0, 4)}${'ABCDEFGH'[i % 8]}1Z`;
  const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'; let sum = 0;
  for (let k = 0; k < 14; k++) { const p = chars.indexOf(base[k]) * (k % 2 ? 2 : 1); sum += Math.floor(p / 36) + (p % 36); }
  return base + chars[(36 - (sum % 36)) % 36];
}

export class Books {
  constructor({ today = todayIso(), companies } = {}) {
    this.today = today;
    this.companies = companies ?? [
      this.#make({ name: 'Suvarna Jewels', seed: 11, gst: true, items: true, salesType: 'Tax Invoice', perDay: 1.5, series: 'SJ/' }),
      this.#make({ name: 'Ratna Creations', seed: 23, gst: true, items: false, salesType: 'Sales', perDay: 0.7, series: '' }),
      this.#make({ name: 'Moti Trading', seed: 37, gst: false, items: true, salesType: 'Sales', perDay: 0.9, series: 'M-' }),
    ];
  }
  find(name) { return this.companies.find((c) => c.name === name); }

  #make(o) {
    const r = random(o.seed), start = addDays(this.today, -355);
    const c = { ...o, guid: `sample-${o.seed}`, voucherAlter: 1, masterAlter: 1, nextId: 100, nextNo: 1, open: true, state: 'Gujarat', gstin: o.gst ? gstin('24', o.seed) : '', address: ['14 Sample Street', 'Surat, Gujarat'], phone: '10000 00000',
      booksFrom: addDays(this.today, -400), groups: GROUPS.map(([name, parent]) => ({ name, parent })), ledgers: [], items: [], godowns: ['Main Location'], units: ['Pcs', 'Pair', 'Set', 'Dzn'], stockGroups: [...new Set(ITEMS.map((i) => i[1]))], vouchers: [], pending: [],
      types: [...BASE_TYPES.map((name) => ({ name, parent: name, numbering: 'Automatic' })), ...(o.salesType === 'Sales' ? [] : [{ name: o.salesType, parent: 'Sales', numbering: 'Automatic' }])] };
    const L = (name, group, x = {}) => c.ledgers.push({ name, group, opening: 0, billWise: false, ...x });
    CUSTOMERS.filter((_, i) => o.items || i % 2 === 0).forEach(([name, state, code, city], i) => L(name, 'Sundry Debtors', { billWise: true, state, gstin: o.gst && i % 5 !== 4 ? gstin(code, i + o.seed) : '', address: city.split(', '), phone: `10000 ${String(10000 + i * 731 + o.seed)}` }));
    SUPPLIERS.forEach(([name, state, code, city], i) => L(name, 'Sundry Creditors', { billWise: true, state, gstin: o.gst ? gstin(code, i + 60) : '', address: city.split(', '), phone: `10000 ${String(20000 + i * 911)}` }));
    L('Cash', 'Cash-in-Hand', { opening: -4500000 }); L('HDFC Bank', 'Bank Accounts', { opening: -38500000 });
    if (o.seed === 11) L('SBI Current Account', 'Bank Accounts', { opening: -9200000 });
    L(o.items ? 'Sales' : 'Job Work Income', 'Sales Accounts'); L('Purchase', 'Purchase Accounts');
    if (o.gst) { L('Interstate Sales', 'Sales Accounts'); for (const side of ['Output', 'Input']) for (const [h, d] of [['CGST', 'CGST'], ['SGST', 'SGST/UTGST'], ['IGST', 'IGST']]) L(`${side} ${h}`, 'Duties & Taxes', { dutyHead: d }); }
    L('Round Off', 'Indirect Expenses');
    if (o.items) ITEMS.forEach(([name, group, unit, price]) => c.items.push({ name, group, unit, price, qty: 2100 + Math.floor(r() * 1000), gstRate: o.gst ? 3 : null, hsn: o.gst ? '7117' : '' }));

    const customers = c.ledgers.filter((l) => l.group === 'Sundry Debtors'), suppliers = c.ledgers.filter((l) => l.group === 'Sundry Creditors');
    for (let d = start; d <= this.today; d = addDays(d, 1)) {
      if (new Date(d).getUTCDay() === 0) continue;
      const month = Number(d.slice(5, 7)), season = { 10: 1.7, 11: 1.8, 12: 1.4, 4: 1.2, 5: 1.2, 7: 0.6, 8: 0.8 }[month] ?? 1;
      const count = d === this.today ? Math.ceil(o.perDay * 2) : Math.floor(o.perDay * season + r());
      for (let k = 0; k < count; k++) {
        const party = customers[Math.floor(r() ** 1.2 * customers.length)], inter = o.gst && !sameState(party.state, 'Gujarat');
        const lines = o.items ? Array.from({ length: 1 + Math.floor(r() * 4) }, () => { const it = c.items[Math.floor(r() * c.items.length)]; return { item: it.name, qty: 6 * (1 + Math.floor(r() * 8)), unit: it.unit, rate: it.price, gstRate: 3, hsn: it.hsn }; })
          : [{ amount: 4000 + Math.floor(r() * 60) * 500, gstRate: 5 }];
        this.bill(c, { party: party.name, date: d, lines, inter });
      }
      if (r() < 0.16) { const s = suppliers[Math.floor(r() * suppliers.length)]; this.purchase(c, { party: s.name, date: d, amount: 15000 + Math.floor(r() * 90) * 1000, inter: o.gst && !sameState(s.state, 'Gujarat') }); }
      // Customers clear their oldest bills a few weeks late; a few stay overdue.
      for (const [party, sign] of [[customers[Math.floor(r() * customers.length)], 1], [suppliers[Math.floor(r() * suppliers.length)], -1]]) {
        const old = c.pending.filter((b) => b.party === party.name && b.date < addDays(d, sign > 0 ? -24 : -15)).slice(0, 3);
        if (old.length && r() < 0.75) this.money(c, { party: party.name, date: d, receipt: sign > 0, account: r() < 0.2 ? 'Cash' : 'HDFC Bank', amount: old.reduce((s, b) => s + Math.abs(b.amount), 0), against: old.map((b) => ({ ref: b.ref, amount: Math.abs(b.amount) })) });
      }
    }
    return c;
  }

  number(c, date) { return c.series ? `${c.series}${String(c.nextNo++).padStart(4, '0')}` : String(c.nextNo++); }

  bill(c, { party, date, lines, inter, narration = '' }) {
    const b = computeBill({ lines, gst: c.gst, interState: inter, roundToRupee: true }), no = this.number(c, date), income = inter ? 'Interstate Sales' : c.items.length ? 'Sales' : 'Job Work Income';
    const ledgers = [{ name: party, amount: -b.total, bills: [{ ref: no, type: 'New Ref', amount: -b.total }] }, ...(c.items.length ? [] : [{ name: income, amount: b.taxable }]),
      ...[['Output CGST', b.cgst], ['Output SGST', b.sgst], ['Output IGST', b.igst], ['Round Off', b.roundOff]].filter(([, a]) => a).map(([name, amount]) => ({ name, amount }))];
    return this.save(c, { type: c.salesType, date, no, party, amount: -b.total, narration, ledgers, items: c.items.length ? b.lines.map((l) => ({ name: l.item, qty: l.qty, unit: l.unit, rate: l.rate, disc: l.disc || 0, amount: l.taxable, ledger: income, hsn: l.hsn, gstRate: c.gst ? l.gstRate : null })) : [] });
  }
  purchase(c, { party, date, amount, inter, ref = '' }) {
    const b = computeBill({ lines: [{ amount, gstRate: 18 }], gst: c.gst, interState: inter, roundToRupee: true }), no = String(c.nextId), name = ref || `INV-${no}`;
    return this.save(c, { type: 'Purchase', date, no, ref: name, party, amount: b.total, narration: '', items: [], ledgers: [{ name: party, amount: b.total, bills: [{ ref: name, type: 'New Ref', amount: b.total }] }, { name: 'Purchase', amount: -b.taxable },
      ...[['Input CGST', b.cgst], ['Input SGST', b.sgst], ['Input IGST', b.igst], ['Round Off', b.roundOff]].filter(([, a]) => a).map(([n, a]) => ({ name: n, amount: -a }))] });
  }
  money(c, { party, date, receipt, account, amount, against = [], narration = '' }) {
    const sign = receipt ? 1 : -1, settled = against.reduce((s, b) => s + b.amount, 0);
    const bills = [...against.map((b) => ({ ref: b.ref, type: 'Agst Ref', amount: sign * b.amount })), ...(amount > settled ? [{ ref: '', type: 'On Account', amount: sign * (amount - settled) }] : [])];
    return this.save(c, { type: receipt ? 'Receipt' : 'Payment', date, no: String(c.nextId), party, amount: sign * amount, narration, items: [], ledgers: [{ name: party, amount: sign * amount, bills }, { name: account, amount: -sign * amount }] });
  }
  /** Saves a balanced voucher and moves balances, stock and pending bills. */
  save(c, v) {
    v.id = c.nextId++; c.vouchers.push(v); c.voucherAlter++;
    const income = v.items.length ? v.items.map((i) => ({ name: i.ledger, amount: v.amount < 0 ? i.amount : -i.amount })) : [];
    for (const l of [...v.ledgers, ...income]) { const led = c.ledgers.find((x) => x.name === l.name); led.opening += l.amount; }
    for (const i of v.items) c.items.find((x) => x.name === i.name).qty += v.amount < 0 ? -i.qty : i.qty;
    for (const b of v.ledgers.flatMap((l) => (l.bills ?? []).map((x) => ({ ...x, party: l.name })))) {
      const old = c.pending.find((p) => p.party === b.party && p.ref === b.ref);
      if (b.type === 'Agst Ref' && old) { old.amount += b.amount; if (!old.amount) c.pending = c.pending.filter((p) => p !== old); }
      else if (b.type === 'New Ref' && old) old.amount += b.amount;
      else if (b.type === 'New Ref') c.pending.push({ party: b.party, ref: b.ref, date: v.date, due: addDays(v.date, 30), amount: b.amount });
    }
    return v;
  }
}
