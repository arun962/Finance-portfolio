// What the saved records say: spending per account or card bill, trends, regular payments, and what money earned
// (market gain, EPF interest, bank interest). Pure functions (tested); nothing here changes the records.
import { flowsFrom, payee } from './money.js';
import { accounts, ensureLedger, monthView, prevMonth, ledgerMonths } from './ledger.js';
import { holdingValue, hasCost } from './insights.js';
import { recurring } from './audit.js';

const r2 = (n) => Math.round(n * 100) / 100;
const nextMonth = (m) => { const [y, k] = m.split('-').map(Number); return k === 12 ? `${y + 1}-01` : `${y}-${String(k + 1).padStart(2, '0')}`; };
const lastDay = (m) => { const [y, k] = m.split('-').map(Number); return new Date(y, k, 0).getDate(); };
const onDay = (m, d) => `${m}-${String(Math.min(+d || 1, lastDay(m))).padStart(2, '0')}`;
const dayAfter = (iso) => { const [y, m, d] = iso.split('-').map(Number), t = new Date(y, m - 1, d + 1); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; };
const daysApart = (a, b) => Math.round((new Date(b) - new Date(a)) / 86400000);

/** '2026-12-24' -> '2026-04-01', the first day of that Indian financial year. */
export const fyStart = (iso) => { const y = +iso.slice(0, 4), m = +iso.slice(5, 7); return `${m >= 4 ? y : y - 1}-04-01`; };
/** One financial year: totals, months, and the figures people look for at tax time. */
export function yearView(state, from, today) {
  const y = +from.slice(0, 4), to = `${y + 1}-03-31`, inYear = (d) => d >= from && d <= to;
  const months = Array.from({ length: 12 }, (_, i) => `${i < 9 ? y : y + 1}-${String(((i + 3) % 12) + 1).padStart(2, '0')}`).filter((m) => m <= today.slice(0, 7));
  const views = months.map((m) => monthView(state, m)), sum = (k) => r2(views.reduce((a, v) => a + v[k], 0)), cats = {};
  for (const v of views) for (const [c, x] of v.spendCats) cats[c] = (cats[c] || 0) + x;
  const interest = state.holdings.filter((h) => h.type === 'cash').map((h) => ({ name: h.name, amount: r2(state.txns.filter((t) => t.acct === `h:${h.id}` && t.cat === 'Interest' && t.amount > 0 && inYear(t.date)).reduce((a, t) => a + t.amount, 0)) })).filter((x) => x.amount);
  const epf = (type) => r2(state.holdings.filter((h) => h.type === 'epf').flatMap((h) => h.ledger || []).filter((r) => r.type === type && inYear(r.date)).reduce((a, r) => a + r.amount, 0));
  return { label: fyLabel(from), months, moneyIn: sum('moneyIn'), spending: sum('spending'), invested: sum('invested'), cats: Object.entries(cats).sort((a, b) => b[1] - a[1]),
    empty: months.filter((m, i) => !views[i].moneyIn && !views[i].spending && !views[i].invested), interest, epfIn: epf('in'), epfInterest: epf('interest'), premiums: r2(cats.Insurance || 0),
    byMonth: months.map((m, i) => ({ month: m, moneyIn: views[i].moneyIn, spending: views[i].spending, invested: views[i].invested })) };
}
/** Financial years with anything in them, newest first; always includes the current one. */
export function years(state, today) {
  const s = new Set([fyStart(today)]);
  for (const t of state.txns) if (t.date) s.add(fyStart(t.date));
  for (const m of Object.keys(state.ledger?.months || {})) s.add(fyStart(`${m}-01`));
  return [...s].filter((x) => x <= today).sort().reverse();
}
/** Transactions as a spreadsheet file. Text that a spreadsheet would run as a formula is made harmless. */
export function toCsv(list, nameOf) {
  const cell = (v) => { let s = String(v ?? ''); if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return `\ufeff${[['Date', 'Description', 'Category', 'Account', 'In', 'Out'], ...list.map((t) => [t.date, t.desc, t.cat, nameOf(t.acct), t.amount > 0 ? t.amount : '', t.amount < 0 ? -t.amount : ''])].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}
export const fyLabel = (iso) => { const y = +fyStart(iso).slice(0, 4); return `${y}-${String(y + 1).slice(2)}`; };

// ---------- spending by account ----------
/** The days one card bill covers, or null when no bill is saved for that month. */
export function billCycle(state, c, m) {
  const M = ensureLedger(state).months, e = M[m]?.[`c:${c.id}`], before = M[prevMonth(m)]?.[`c:${c.id}`];
  if (e?.bill == null) return null;
  const to = e.stmtDate || onDay(m, c.statementDay);
  return { from: dayAfter(before?.stmtDate || onDay(prevMonth(m), +to.slice(8) >= lastDay(m) ? 31 : +to.slice(8))), to, bill: e.bill, dueDate: e.dueDate || '' };
}

/** One account's own statement for a month: a card's bill period, or the calendar month. */
export function accountView(state, key, m) {
  const card = key.startsWith('c:') && state.cards.find((c) => `c:${c.id}` === key);
  const cycle = card ? billCycle(state, card, m) : null;
  const list = state.txns.filter((t) => t.acct === key && (cycle ? t.date >= cycle.from && t.date <= cycle.to : t.date.startsWith(m)));
  const f = flowsFrom(list), spending = Object.values(f.spendCats).reduce((a, x) => a + x, 0);
  return { key, cycle, list, ...f, spending, spendCats: Object.entries(f.spendCats).filter(([, x]) => x > 0).sort((a, b) => b[1] - a[1]) };
}

/** Every account used in a month: spent, received and number of transactions, biggest spender first. */
export function byAccount(state, m) {
  const names = Object.fromEntries(accounts(state).map((a) => [a.key, a]));
  return [...new Set(state.txns.filter((t) => t.date.startsWith(m)).map((t) => t.acct))].map((key) => {
    const list = state.txns.filter((t) => t.acct === key && t.date.startsWith(m)), f = flowsFrom(list);
    return { key, name: key === 'cash' ? 'Cash' : names[key]?.name || 'Removed account', type: key === 'cash' ? 'cash' : names[key]?.type === 'card' ? 'card' : 'bank', count: list.length, spending: r2(Object.values(f.spendCats).reduce((a, x) => a + x, 0)), moneyIn: r2(f.moneyIn) };
  }).sort((a, b) => b.spending - a.spending);
}

// ---------- pace and trends ----------
const spentIn = (state, m, from, to) => Object.values(flowsFrom(state.txns.filter((t) => t.date >= onDay(m, from) && t.date <= onDay(m, to) && t.date.startsWith(m))).spendCats).reduce((a, x) => a + x, 0);
const hasTxns = (state, m) => state.txns.some((t) => t.date.startsWith(m));

/** The running month against the same days of last month, and where it is heading. */
export function pace(state, today) {
  const m = today.slice(0, 7), prev = prevMonth(m), latest = state.txns.map((t) => t.date).filter((d) => d <= today && d.startsWith(m)).sort().pop();
  if (!latest) return null;
  const day = +latest.slice(8), soFar = spentIn(state, m, 1, day);
  const out = { month: m, day, soFar, lastByNow: hasTxns(state, prev) ? spentIn(state, prev, 1, day) : null, projected: null };
  const past = [prev, prevMonth(prev), prevMonth(prevMonth(prev))].filter((x) => hasTxns(state, x));
  // the rest of the month is taken from how your recent months ended, so rent on the 1st is not multiplied by 30
  if (day >= 5 && day < lastDay(m) && past.length) out.projected = soFar + past.reduce((a, x) => a + spentIn(state, x, day + 1, 31), 0) / past.length;
  return out;
}

/** Spending per category for the last n months that have any, with this month's usual level. */
export function categoryTrend(state, today, n = 6) {
  const months = ledgerMonths(state, today).filter((m) => m <= today.slice(0, 7) && monthView(state, m).spending > 0).slice(-n);
  const views = months.map((m) => Object.fromEntries(monthView(state, m).spendCats)), last = views.length - 1;
  const cats = [...new Set(views.flatMap((v) => Object.keys(v)))].map((cat) => {
    const by = views.map((v) => v[cat] || 0), before = by.slice(0, last), usual = before.length ? before.reduce((a, x) => a + x, 0) / before.length : null;
    return { cat, by, total: by.reduce((a, x) => a + x, 0), usual, change: usual == null ? null : by[last] - usual };
  }).sort((a, b) => b.total - a.total);
  return { months, cats };
}

/** Who gets most of your money over the last few months. */
export function topPayees(state, months, n = 8) {
  const by = {};
  for (const t of state.txns) if (t.amount < 0 && months.includes(t.date.slice(0, 7)) && !['Investments', 'Card payments', 'Own transfer', 'Cash withdrawals'].includes(t.cat)) { const k = payee(t.desc), x = (by[k] ||= { name: k, total: 0, count: 0, cat: t.cat }); x.total -= t.amount; x.count++; }
  return Object.values(by).sort((a, b) => b.total - a.total).slice(0, n);
}

/** Payments the app could not place, grouped by payee, so one tap sorts all of them. */
export function unsorted(state, m, n = 6) {
  const loose = ['Transfers & UPI', 'Other'], by = {};
  const list = state.txns.filter((t) => t.amount < 0 && t.date.startsWith(m)), all = Object.values(flowsFrom(list).spendCats).reduce((a, x) => a + x, 0);
  let total = 0;
  for (const t of list) if (loose.includes(t.cat) && !t.sorted) { const k = payee(t.desc), x = (by[k] ||= { name: k, id: t.id, total: 0, count: 0 }); x.total -= t.amount; x.count++; total -= t.amount; }
  const groups = Object.values(by).sort((a, b) => b.total - a.total);
  return { groups: groups.slice(0, n), more: Math.max(0, groups.length - n), total, share: all ? total / all : 0 };
}

/** Monthly payments that are still running (seen in the last month its account has statements for). */
export function regular(state, today) {
  const varies = ['Food & dining', 'Groceries', 'Shopping', 'Travel & fuel', 'Transfers & UPI', 'Other']; // a habit, not a bill, unless it is the same amount for 3 months
  return recurring(state).filter((r) => {
    if (varies.includes(r.cat) && (r.list.length < 3 || r.list.some((t) => Math.abs(-t.amount - r.amount) > 1))) return false;
    const last = r.list[r.list.length - 1].date, seen = state.txns.filter((t) => t.acct === r.acct && t.src === 'stmt').map((t) => t.date).sort().pop() || last;
    return daysApart(last, seen) <= 40 && daysApart(last, today) <= 75;
  }).sort((a, b) => b.amount - a.amount);
}

// ---------- what money earned ----------
/** EPF interest building up since the last credit. EPFO works it out on each month's opening balance and credits it yearly. */
export function epfAccruing(h, today, rate = +h.rate || 8.25) {
  if (!h.interestUpto || !(holdingValue(h) > 0)) return null;
  const now = today.slice(0, 7), rows = h.ledger || [], sign = (c) => (c.type === 'out' ? -c.amount : c.amount);
  const at = (m) => holdingValue(h) - rows.filter((c) => c.date.slice(0, 7) > m).reduce((a, c) => a + sign(c), 0);
  let sum = 0, months = 0;
  for (let m = nextMonth(h.interestUpto.slice(0, 7)); m < now && months < 24; m = nextMonth(m), months++) sum += (at(prevMonth(m)) * rate) / 1200;
  return months ? { amount: Math.round(sum), months, rate, since: nextMonth(h.interestUpto.slice(0, 7)) } : null;
}

/** Interest and gains, split by where they came from. EPF interest still to be credited is an estimate and kept out of the total. */
export function earnings(state, today) {
  const from = fyStart(today), bank = [], epf = [], other = { market: 0, deposits: 0 };
  let market = false, deposits = false;
  for (const h of state.holdings) {
    const v = holdingValue(h);
    if (h.type === 'cash') {
      const rows = state.txns.filter((t) => t.acct === `h:${h.id}` && t.cat === 'Interest' && t.amount > 0);
      if (state.txns.some((t) => t.acct === `h:${h.id}`)) bank.push({ name: h.name, total: r2(rows.reduce((a, t) => a + t.amount, 0)), fy: r2(rows.filter((t) => t.date >= from).reduce((a, t) => a + t.amount, 0)), last: rows.map((t) => t.date).sort().pop() || '' });
    } else if (h.type === 'epf') {
      const credits = (h.ledger || []).filter((c) => c.type === 'interest');
      epf.push({ name: h.name, gain: hasCost(h) ? r2(v - h.invested) : 0, credits, known: !!h.ledger?.length || (hasCost(h) && v !== +h.invested), accruing: epfAccruing(h, today) });
    } else if (hasCost(h)) {
      if (['fd', 'rd', 'ppf', 'bond'].includes(h.type)) { other.deposits += v - h.invested; deposits = true; } else { other.market += v - h.invested; market = true; }
    }
  }
  const sum = (a, k) => r2(a.reduce((x, y) => x + y[k], 0));
  return { bank, epf, market: market ? r2(other.market) : null, deposits: deposits ? r2(other.deposits) : null, bankTotal: sum(bank, 'total'), bankFy: sum(bank, 'fy'), epfTotal: sum(epf, 'gain'), fy: fyLabel(today),
    total: r2(other.market + other.deposits + sum(bank, 'total') + sum(epf, 'gain')) };
}

// ---------- month on month, and where it leads ----------
/** Every month from `from` on: what came in, went out and was invested. `missing`: bank accounts with no rows that month. */
export function monthOnMonth(state, from, today) {
  const now = today.slice(0, 7), out = [], rows = state.txns.filter((t) => t.date <= today), any = rows.map((t) => t.date.slice(0, 7)).concat(Object.keys(state.ledger?.months || {}), (state.orders || []).map((o) => o.date.slice(0, 7))).filter((m) => m >= from.slice(0, 7) && m <= now).sort();
  if (!any.length) return [];
  const banks = state.holdings.filter((h) => h.type === 'cash').map((h) => ({ name: h.name, months: new Set(rows.filter((t) => t.acct === `h:${h.id}`).map((t) => t.date.slice(0, 7))) })).filter((b) => b.months.size);
  for (let m = any[0]; m <= now; m = nextMonth(m)) {
    const v = monthView(state, m), epf = v.rows.filter((r) => r.type === 'epf').reduce((a, r) => a + r.added, 0), last = rows.filter((t) => t.date.startsWith(m)).map((t) => t.date).sort().pop() || '';
    const has = !!(v.moneyIn || v.spending || v.invested), missing = banks.filter((b) => !b.months.has(m)).map((b) => b.name);
    out.push({ m, in: r2(v.moneyIn), spent: r2(v.spending), invested: r2(v.invested), epf: r2(epf), left: r2(v.moneyIn - v.spending - v.invested), cats: v.spendCats, has, missing,
      running: m === now && today.slice(8) < String(lastDay(m)) || (m === now && !!last && +last.slice(8) < lastDay(m) - 3) });
  }
  while (out.length && !out[out.length - 1].has) out.pop();
  return out;
}
/** Averages over finished months, and by how much each grows or shrinks per month (a straight line through them). */
export function pattern(rows, key) {
  const full = rows.filter((r) => r.has && !r.running && !r.missing.length), use = full.length ? full : rows.filter((r) => r.has), ys = use.map((r) => r[key]), n = ys.length;
  if (!n) return { avg: 0, recent: 0, perMonth: null, n: 0 };
  const avg = ys.reduce((a, y) => a + y, 0) / n, mid = (n - 1) / 2, sxx = ys.reduce((a, _, i) => a + (i - mid) ** 2, 0), last = ys.slice(-6);
  return { avg: r2(avg), recent: r2(last.reduce((a, y) => a + y, 0) / last.length), perMonth: n >= 3 ? r2(ys.reduce((a, y, i) => a + (i - mid) * (y - avg), 0) / sxx) : null, n };
}
/**
 * Months until `target`. Investments grow at `rate` % a year with `monthly` added (raised `step` % each year);
 * bank money grows at 2.5% with `saved` left over each month. null when it is not reached within 60 years.
 */
export function monthsTo(target, { invested = 0, monthly = 0, rate = 10, step = 0, bank = 0, saved = 0 }) {
  let a = +invested, b = +bank, put = +monthly;
  if (a + b >= target) return 0;
  for (let k = 1; k <= 720; k++) {
    if (k > 1 && (k - 1) % 12 === 0) put *= 1 + step / 100;
    a = a * (1 + rate / 1200) + put; b = Math.max(0, b * (1 + 2.5 / 1200) + +saved);
    if (a + b >= target) return k;
  }
  return null;
}
export const monthAfter = (today, n) => { const d = new Date(+today.slice(0, 4), +today.slice(5, 7) - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
export const MILESTONES = [1e5, 2.5e5, 5e5, 1e6, 2.5e6, 5e6, 1e7, 2.5e7, 5e7, 1e8, 2.5e8, 5e8, 1e9];
