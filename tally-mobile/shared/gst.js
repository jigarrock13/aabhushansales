// Bill arithmetic, used by both the phone and the helper so they can never disagree.
// All money is whole paise (integers). Rupees appear only at the edges.

export const STATES = {
  '01': 'Jammu & Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand',
  '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim',
  '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya',
  '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh',
  '24': 'Gujarat', '26': 'Dadra & Nagar Haveli and Daman & Diu', '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa',
  '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman & Nicobar Islands',
  '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh',
};
export const STATE_NAMES = Object.values(STATES).sort();

const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** Checks the shape and the check digit, so a mistyped GSTIN is caught before it reaches Tally. */
export function checkGstin(raw) {
  const gstin = String(raw ?? '').trim().toUpperCase();
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(gstin)) return { valid: false, gstin };
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const product = GSTIN_CHARS.indexOf(gstin[i]) * (i % 2 ? 2 : 1);
    sum += Math.floor(product / 36) + (product % 36);
  }
  const valid = GSTIN_CHARS[(36 - (sum % 36)) % 36] === gstin[14] && Boolean(STATES[gstin.slice(0, 2)]);
  return { valid, gstin, state: STATES[gstin.slice(0, 2)] };
}

const plain = (s) => String(s ?? '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z]/g, '');
export const sameState = (a, b) => plain(a) === plain(b);

/** Rounds half away from zero, after clearing binary noise such as 1.005 * 100 = 100.49999. */
export const roundHalfUp = (n) => Math.sign(n) * Math.round(Number(Math.abs(n).toFixed(6)));
export const toPaise = (rupees) => roundHalfUp(Number(rupees || 0) * 100);
export const rupeesText = (paise) => (paise < 0 ? '-' : '') + Math.floor(Math.abs(paise) / 100) + '.' + String(Math.abs(paise) % 100).padStart(2, '0');

/**
 * Works out a bill.
 * Line: { qty, rate, disc, gstRate } for item bills, or { amount, gstRate } for bills without items.
 * Tax is worked out once per GST rate on the summed taxable value, with CGST and SGST each at half the rate.
 */
export function computeBill({ lines, gst = true, interState = false, roundToRupee = true }) {
  const slabs = new Map();
  const out = lines.map((line) => {
    const taxable = line.amount !== undefined && line.amount !== null && line.qty === undefined
      ? toPaise(line.amount)
      : roundHalfUp(Number(line.qty || 0) * Number(line.rate || 0) * (100 - Number(line.disc || 0)));
    const rate = gst ? Number(line.gstRate || 0) : 0;
    const slab = slabs.get(rate) ?? { rate, taxable: 0, cgst: 0, sgst: 0, igst: 0 };
    slab.taxable += taxable;
    slabs.set(rate, slab);
    return { ...line, taxable, gstRate: rate };
  });
  for (const slab of slabs.values()) {
    if (interState) slab.igst = roundHalfUp((slab.taxable * slab.rate) / 100);
    else slab.cgst = slab.sgst = roundHalfUp((slab.taxable * slab.rate) / 200);
  }
  const list = [...slabs.values()].sort((a, b) => a.rate - b.rate);
  const sum = (key) => list.reduce((s, x) => s + x[key], 0);
  const taxable = sum('taxable'), cgst = sum('cgst'), sgst = sum('sgst'), igst = sum('igst');
  const exact = taxable + cgst + sgst + igst;
  const total = roundToRupee ? roundHalfUp(exact / 100) * 100 : exact;
  return { lines: out, slabs: list, taxable, cgst, sgst, igst, tax: cgst + sgst + igst, roundOff: total - exact, total };
}

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen',
  'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
function words(n) {
  if (n < 20) return ONES[n];
  if (n < 100) return (TENS[Math.floor(n / 10)] + ' ' + ONES[n % 10]).trim();
  if (n < 1000) return (ONES[Math.floor(n / 100)] + ' Hundred ' + words(n % 100)).trim();
  for (const [size, name] of [[1e7, 'Crore'], [1e5, 'Lakh'], [1e3, 'Thousand']]) {
    if (n >= size) return (words(Math.floor(n / size)) + ' ' + name + ' ' + words(n % size)).trim();
  }
  return '';
}
export function amountInWords(paise) {
  const rupees = Math.floor(Math.abs(paise) / 100), rest = Math.abs(paise) % 100;
  return 'Rupees ' + (words(rupees) || 'Zero') + (rest ? ' and ' + words(rest) + ' Paise' : '') + ' Only';
}

/** A short reference written into every entry's narration, so the same entry can be recognised in Tally. */
export function entryRef(id) {
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  let n = BigInt('0x' + String(id).replace(/[^0-9a-f]/gi, '').slice(0, 10).padEnd(10, '0'));
  let s = '';
  for (let i = 0; i < 7; i++) { s = alphabet[Number(n % 32n)] + s; n /= 32n; }
  return 'M-' + s;
}

/** Today in India, as yyyy-mm-dd, whatever the phone's own time zone. */
export const todayIso = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
export const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
export const financialYearStart = (iso) => (Number(iso.slice(5, 7)) >= 4 ? iso.slice(0, 4) : String(Number(iso.slice(0, 4)) - 1)) + '-04-01';
