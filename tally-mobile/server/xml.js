// Tally's XML, in and out. Tally's replies are not always valid XML (control characters such as
// &#4; in "&#4; Primary"), so this is a small forgiving reader rather than a strict parser.

export const esc = (v) => String(v ?? '')
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unesc = (s) => s.includes('&') ? s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
  if (e[0] !== '#') return NAMED[e.toLowerCase()] ?? m;
  const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return code < 32 && ![9, 10, 13].includes(code) ? '' : code > 0x10ffff ? '' : String.fromCodePoint(code);
}) : s;

/** Tally answers in UTF-16 or UTF-8 depending on the request and the release. */
export function decodeBody(buf, contentType = '') {
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString('utf16le');
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.subarray(3).toString('utf8');
  const looksWide = buf.length >= 4 && buf[1] === 0 && buf[3] === 0;
  const looksNarrow = buf.length >= 4 && buf[0] !== 0 && buf[1] !== 0 && buf[2] !== 0 && buf[3] !== 0;
  if (looksWide || (/utf-?16/i.test(contentType) && !looksNarrow)) return buf.toString('utf16le');
  return buf.toString('utf8');
}

export class Node {
  constructor(tag, attrs = {}) { this.tag = tag; this.attrs = attrs; this.children = []; this.text = ''; }
  /** Direct children with this tag. */
  all(tag) { return this.children.filter((c) => c.tag === tag); }
  one(tag) { return this.children.find((c) => c.tag === tag); }
  /** Text of the first direct child with this tag. */
  val(tag) { return this.one(tag)?.text.trim() ?? ''; }
  /** Every descendant with this tag. */
  deep(tag, out = []) { for (const c of this.children) { if (c.tag === tag) out.push(c); c.deep(tag, out); } return out; }
  get name() { return (this.attrs.NAME ?? this.val('NAME')).trim(); }
}

export function parse(xml) {
  const root = new Node('#root');
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([^\s\/>]+)((?:\s+[^\s=>\/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(xml))) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.text += m[1];
    else if (m[6] !== undefined) { if (m[6].trim()) top.text += unesc(m[6]); }
    else if (m[3] === undefined) continue;
    else if (m[2]) {
      const at = stack.findLastIndex((n) => n.tag === m[3].toUpperCase());
      if (at > 0) stack.length = at;
    } else {
      const attrs = {};
      for (const a of m[4].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1].toUpperCase()] = unesc(a[2] ?? a[3]);
      const node = new Node(m[3].toUpperCase(), attrs);
      top.children.push(node);
      if (!m[5]) stack.push(node);
    }
  }
  return root;
}

/** Tally amounts: negative is debit, positive is credit. Returned as signed paise. */
export function amountPaise(text) {
  const m = String(text ?? '').replace(/,/g, '').match(/(-?)\s*\(?(-?)\)?\s*(\d+(?:\.\d+)?)\s*(Dr|Cr)?/i);
  if (!m) return 0;
  const n = Math.round(Number(m[3]) * 100);
  if (m[4]) return /dr/i.test(m[4]) ? -n : n;
  return m[1] || m[2] ? -n : n;
}
/** "-2.5 Pcs" as { qty, unit } */
export function quantity(text) {
  const m = String(text ?? '').replace(/,/g, '').trim().match(/^(-|\(-\))?\s*(\d+(?:\.\d+)?)\s*([^=]*)/);
  return m ? { qty: (m[1] ? -1 : 1) * Number(m[2]), unit: m[3].trim() } : { qty: 0, unit: '' };
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** Reads 20261230, 30-Dec-26 and 30-Dec-2026. */
export function isoDate(text) {
  const t = String(text ?? '').trim();
  let m = t.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/^(\d{1,2})-([A-Za-z]{3})[a-z]*-(\d{2}|\d{4})$/);
  if (!m) return '';
  const month = MONTHS.findIndex((x) => x.toLowerCase() === m[2].toLowerCase()) + 1;
  return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${String(month).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}
export const tallyDate = (iso) => iso.replaceAll('-', '');
/** 1-Apr-2026, the form Tally formulas and SVFROMDATE accept. */
export const tdlDate = (iso) => `${Number(iso.slice(8, 10))}-${MONTHS[Number(iso.slice(5, 7)) - 1]}-${iso.slice(0, 4)}`;
