// The numbers behind the screens. Works on one company's data; screens add companies together.
import { todayIso, addDays, financialYearStart } from './shared/gst.js';
import { daysBetween } from './format.js';

const memo = new WeakMap();
export function figures(d) {
  const today = todayIso(), hit = memo.get(d);
  if (hit?.today === today) return hit;
  const base = new Map(d.voucherTypes.map((t) => [t.name, t.base]));
  const live = d.vouchers.filter((v) => !v.cancelled && !v.optional).map((v) => ({ ...v, base: base.get(v.type) ?? v.type, companyId: d.id }));
  const sales = live.filter((v) => v.base === 'Sales'), sum = (list) => list.reduce((s, v) => s + v.amount, 0);
  const byDay = new Map(), byMonth = new Map(), fy = financialYearStart(today), top = new Map();
  for (const v of sales) {
    byDay.set(v.date, (byDay.get(v.date) ?? 0) + v.amount);
    byMonth.set(v.date.slice(0, 7), (byMonth.get(v.date.slice(0, 7)) ?? 0) + v.amount);
    if (v.date >= fy) top.set(v.party, (top.get(v.party) ?? 0) + v.amount);
  }
  // Debtors with a debit (negative) balance owe us; creditors with a credit balance are owed by us.
  const receive = d.ledgers.filter((l) => l.kind === 'customer' || l.kind === 'supplier').reduce((s, l) => s + (l.balance < 0 ? -l.balance : 0), 0);
  const pay = d.ledgers.filter((l) => l.kind === 'customer' || l.kind === 'supplier').reduce((s, l) => s + (l.balance > 0 ? l.balance : 0), 0);
  const late = (b) => (b.due && b.due < today ? daysBetween(b.due, today) : 0);
  const receivable = d.bills.receivable.filter((b) => b.amount < 0).map((b) => ({ ...b, amount: -b.amount, late: late(b) })), payable = d.bills.payable.filter((b) => b.amount > 0).map((b) => ({ ...b, late: late(b) }));
  const overdue = new Map();
  for (const b of receivable) if (b.late) { const o = overdue.get(b.party) ?? { party: b.party, companyId: d.id, amount: 0, late: 0, bills: 0 }; o.amount += b.amount; o.bills++; o.late = Math.max(o.late, b.late); overdue.set(b.party, o); }
  const month = today.slice(0, 7), todays = sales.filter((v) => v.date === today);
  const f = { today, vouchers: live.concat(d.vouchers.filter((v) => v.cancelled).map((v) => ({ ...v, base: base.get(v.type) ?? v.type, companyId: d.id }))).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id), salesToday: sum(todays), billsToday: todays.length, salesYesterday: byDay.get(addDays(today, -1)) ?? 0,
    salesMonth: byMonth.get(month) ?? 0, byDay, byMonth, receive, pay, receivable, payable, overdue: [...overdue.values()].sort((a, b) => b.amount - a.amount),
    money: d.ledgers.filter((l) => l.kind === 'cash' || l.kind === 'bank').map((l) => ({ name: l.name, kind: l.kind, balance: -l.balance, companyId: d.id })), stock: d.items.reduce((s, i) => s + (i.qty > 0 ? i.value : 0), 0),
    top: [...top].map(([party, amount]) => ({ party, amount, companyId: d.id })).sort((a, b) => b.amount - a.amount) };
  memo.set(d, f);
  return f;
}
