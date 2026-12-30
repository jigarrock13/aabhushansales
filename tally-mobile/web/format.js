import { todayIso, addDays } from './shared/gst.js';

const whole = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }), exact = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), loose = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 });
/** Paise as rupees, without paise: for dashboards. */
export const rs = (p) => (p < 0 ? '−' : '') + '₹' + whole.format(Math.round(Math.abs(p) / 100));
/** Paise as rupees with paise: for bills. */
export const rs2 = (p) => (p < 0 ? '−' : '') + '₹' + exact.format(Math.abs(p) / 100);
export const num2 = (p) => (p < 0 ? '−' : '') + exact.format(Math.abs(p) / 100);
export const qty = (n) => loose.format(n);
/** 1,25,000 rupees as 1.25L, for chart axes. */
export const short = (p) => { const r = Math.abs(p) / 100, f = (n, u) => String(Number(n.toFixed(n < 10 ? 1 : 0))) + u; return r >= 1e7 ? f(r / 1e7, 'Cr') : r >= 1e5 ? f(r / 1e5, 'L') : r >= 1e3 ? f(r / 1e3, 'K') : String(Math.round(r)); };
const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], D = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const month = (iso) => M[Number(iso.slice(5, 7)) - 1];
export const dayMonth = (iso) => `${Number(iso.slice(8, 10))} ${month(iso)}`;
export const fullDate = (iso) => `${dayMonth(iso)} ${iso.slice(0, 4)}`;
export const weekday = (iso) => D[new Date(iso + 'T00:00:00Z').getUTCDay()];
export const nearDate = (iso) => { const t = todayIso(); return iso === t ? 'Today' : iso === addDays(t, -1) ? 'Yesterday' : iso.slice(0, 4) === t.slice(0, 4) ? dayMonth(iso) : fullDate(iso); };
export const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
export const clock = (ms) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' }).format(ms);
export const when = (ms) => { if (!ms) return 'never'; const d = todayIso(new Date(ms)); return d === todayIso() ? clock(ms) : `${nearDate(d)}, ${clock(ms)}`; };
export const count = (n, one, many = one + 's') => `${whole.format(n)} ${n === 1 ? one : many}`;
export const matches = (text, q) => { const t = text.toLowerCase(); return q.toLowerCase().split(/\s+/).every((w) => t.includes(w)); };
