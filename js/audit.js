// The app checks your records so you don't have to. Everything here works from transactions already saved;
// nothing is typed. Findings are only raised when the data covers the days they are about.
import { payee, billStatus } from './money.js';
import { addMonths } from './remind.js';
import { NOT_SPENDING } from './statements.js';
import { accounts, ensureLedger, monthView, prevMonth, monthLabel } from './ledger.js';

const rs = (n) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const gap = (a, b) => Math.round((new Date(b) - new Date(a)) / 86400000);
const nextMonth = (m) => { const [y, k] = m.split('-').map(Number); return k === 12 ? `${y + 1}-01` : `${y}-${String(k + 1).padStart(2, '0')}`; };
const median = (a) => { const s = [...a].sort((x, y) => x - y), i = s.length >> 1; return s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2; };
const short = (iso) => `${+iso.slice(8)} ${monthLabel(iso.slice(0, 7))}`;

/** Accounts with a saved statement -> {months: Set, last: newest statement transaction}. */
function coverage(state) {
  const out = {};
  for (const t of state.txns) if (t.src === 'stmt') {
    const c = (out[t.acct] ||= { months: new Set(), last: '' });
    c.months.add(t.date.slice(0, 7)); if (t.date > c.last) c.last = t.date;
  }
  return out;
}

/** Payments that leave the same account about once a month for a similar amount. */
export function recurring(state) {
  const by = {};
  for (const t of state.txns) if (t.amount < 0 && t.acct !== 'cash' && !['Card payments', 'Own transfer', 'Cash withdrawals'].includes(t.cat)) (by[`${t.acct}|${payee(t.desc)}`] ||= []).push(t);
  const out = [];
  for (const [key, list] of Object.entries(by)) {
    list.sort((a, b) => (a.date < b.date ? -1 : 1));
    const ms = list.map((t) => t.date.slice(0, 7));
    if (list.length < 2 || new Set(ms).size !== ms.length) continue;
    if (!ms.every((m, i) => !i || m === nextMonth(ms[i - 1]))) continue;
    const days = list.map((t) => +t.date.slice(8));
    if (Math.max(...days) - Math.min(...days) > 6) continue;
    const amts = list.map((t) => -t.amount), mid = median(amts);
    if (amts.some((a) => a < mid * 0.6 || a > mid * 1.6)) continue;
    out.push({ key, name: payee(list[0].desc), acct: list[0].acct, cat: list[list.length - 1].cat, list, amount: amts[amts.length - 1], day: Math.round(median(days)) });
  }
  return out;
}

/** Fill in what statements already show: income, spending, SIPs that went out, card bills that were paid. */
export function learn(state, today) {
  const now = today.slice(0, 7), cov = coverage(state);
  const banks = Object.entries(cov).filter(([k]) => k.startsWith('h:')).map(([, c]) => c);
  const full = [...new Set(banks.flatMap((c) => [...c.months]))].filter((m) => m < now).sort().slice(-3);
  const p = state.profile;
  if (full.length && (p.learnt || (!+p.monthlyIncome && !+p.monthlyExpenses))) {
    const views = full.map((m) => monthView(state, m));
    const income = median(views.map((v) => v.moneyIn));
    if (income > 0) { p.monthlyIncome = Math.round(income); p.monthlyExpenses = Math.round(median(views.map((v) => v.spending))); p.learnt = true; }
  }
  // one payment ticks one item: two SIPs of the same amount need two debits
  const used = new Set();
  const paidOn = (cats, amount, day, slack = 1) => {
    let best = null;
    for (const t of state.txns) {
      if (t.amount >= 0 || used.has(t) || !cats.includes(t.cat) || Math.abs(-t.amount - amount) > slack) continue;
      const due = nearestDue(t.date, day);
      if (Math.abs(gap(due, t.date)) <= 5 && (!best || t.date > best.t.date)) best = { t, month: due.slice(0, 7) };
    }
    if (best) used.add(best.t);
    return best?.month;
  };
  for (const s of [...state.sips].sort((a, b) => a.day - b.day)) { const hit = paidOn(['Investments'], +s.amount, +s.day); if (hit && !(s.lastPaid >= hit)) s.lastPaid = hit; }
  for (const l of state.liabilities) if (l.emiDay && +l.emi) { const hit = paidOn(['EMI & loans'], +l.emi, +l.emiDay); if (hit && !(l.lastPaid >= hit)) l.lastPaid = hit; }
  for (const h of state.holdings) {
    if (!h.premiumDue || !(+h.premium > 0)) continue;
    const t = state.txns.find((x) => x.amount < 0 && !used.has(x) && x.cat === 'Insurance' && Math.abs(-x.amount - h.premium) <= h.premium * 0.05 && Math.abs(gap(h.premiumDue, x.date)) <= 25);
    if (t) { used.add(t); recordPremium(h, t.date, -t.amount); }
  }
  for (const c of state.cards) {
    if (!c.dueDay && c.lastBill?.dueDate) c.dueDay = +c.lastBill.dueDate.slice(8);
    const b = billStatus(state, c);
    if (b?.state === 'paid' && !c.lastBill.settled) { c.lastBill.settled = b.date; c.outstanding = Math.max(0, (+c.outstanding || 0) - b.paid); }
  }
}

/** The due date closest to a payment, so a debit on 1 March for the 28th counts for February. */
function nearestDue(iso, day) {
  const [y, m] = iso.split('-').map(Number);
  return [-1, 0, 1].map((k) => { const n = new Date(y, m - 1 + k + 1, 0); return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(Math.min(day, n.getDate())).padStart(2, '0')}`; })
    .sort((a, b) => Math.abs(gap(a, iso)) - Math.abs(gap(b, iso)))[0];
}

/** A premium has been paid: move the due date on. The policy's value rises with it until the next statement, so paying is not shown as a loss. */
export function recordPremium(h, date, amount) {
  const told = (h.ledger || []).some((c) => c.type === 'in' && Math.abs(gap(c.date, date)) <= 7 && Math.abs(c.amount - amount) <= amount * 0.1);
  if (!told) {
    (h.txns ||= []).push({ date, amount, units: 0 });
    h.invested = (+h.invested || 0) + amount;
    if (h.policyKind !== 'term' && +h.value > 0) h.value = +h.value + amount;
  }
  if (h.premiumDue) h.premiumDue = addMonths(h.premiumDue, +h.premiumFreq || 12);
}

const FEE = /\b(charges?|chrgs?|chgs?|fees?|penal(ty)?|late payment|finance ch\w*|gst|igst|cgst|sgst|interest|surcharge|min(imum)? bal\w*)\b/i;
const NOT_FEE = /school|college|tuition|course|exam|hostel|university|education|loan|emi/i;

/** -> {count, from, to, findings: [{id, level, title, detail, action, label, ...}], passed: [text]} */
export function audit(state, today) {
  const tx = state.txns, F = [], passed = [], ok = state.audit?.ok || {};
  const cov = coverage(state), name = (k) => accounts(state).find((a) => a.key === k)?.name || 'account';
  const dates = tx.map((t) => t.date).sort();
  const base = { count: tx.length, from: dates[0], to: dates[dates.length - 1] };
  const add = (f) => { if (!ok[f.id]) F.push(f); return true; };
  if (!tx.length) return { ...base, findings: F, passed };
  const recent = (d) => gap(d, today) <= 75;

  // 1. card bills against the payments that reached them
  for (const c of state.cards) {
    const b = billStatus(state, c);
    if (!b) continue;
    const due = c.lastBill.dueDate;
    if (b.state === 'paid') { passed.push(`${c.name}: ${rs(c.lastBill.bill)} bill was paid in full on ${short(b.date)}`); continue; }
    if (b.state === 'part' && due) add({ id: `part:${c.id}:${due}`, level: 'critical', title: `${c.name} bill is only part paid`, detail: `${rs(b.paid)} of ${rs(c.lastBill.bill)} paid. Interest runs on the rest, so clear ${rs(c.lastBill.bill - b.paid)} by ${short(due)}.`, action: 'card-paid', ref: c.id, label: 'Paid now' });
  }

  // 2. charged twice
  let dup = false;
  const spend = tx.filter((t) => t.amount < 0 && !NOT_SPENDING.has(t.cat) && t.cat !== 'Cash withdrawals' && t.src !== 'hand' && recent(t.date)).sort((a, b) => (a.date < b.date ? -1 : 1));
  spend.forEach((t, i) => {
    if (-t.amount < 200) return;
    const o = spend.slice(i + 1).find((x) => x.acct === t.acct && x.amount === t.amount && gap(t.date, x.date) <= 1 && payee(x.desc) === payee(t.desc));
    if (o) { dup = true; add({ id: `dup:${t.id}:${o.id}`, level: 'serious', title: `${payee(t.desc)} may have charged you twice`, detail: `${rs(-t.amount)} on ${short(t.date)} and again on ${short(o.date)}, ${name(t.acct)}. If you paid once, ask for a refund.`, action: 'see-txns', q: payee(t.desc), month: o.date.slice(0, 7), label: 'See' }); }
  });
  if (!dup) passed.push('No payment looks charged twice');

  // 3. fees, penalties and interest you paid
  const fees = tx.filter((t) => t.amount < 0 && t.src !== 'hand' && !NOT_SPENDING.has(t.cat) && recent(t.date) && FEE.test(t.desc) && !NOT_FEE.test(t.desc));
  const feeMonths = {};
  for (const t of fees) (feeMonths[`${t.acct}|${t.date.slice(0, 7)}`] ||= []).push(t);
  for (const [k, list] of Object.entries(feeMonths)) {
    const [acct, m] = k.split('|');
    add({ id: `fee:${k}:${list.length}`, level: 'serious', title: `${name(acct)} took ${rs(list.reduce((a, t) => a - t.amount, 0))} in charges`, detail: `${monthLabel(m)}: ${list.slice(0, 3).map((t) => `${t.desc.slice(0, 40)} ${rs(-t.amount)}`).join(', ')}.`, action: 'see-txns', q: list.length === 1 ? payee(list[0].desc) : '', month: m, label: 'See' });
  }
  if (!fees.length) passed.push('No bank charges, late fees or interest');

  // 4. monthly payments: missing this time, or gone up
  const rec = recurring(state);
  let odd = false;
  for (const r of rec) {
    const last = r.list[r.list.length - 1], m = nextMonth(last.date.slice(0, 7));
    const expected = `${m}-${String(Math.min(r.day, 28)).padStart(2, '0')}`;
    const invests = r.cat === 'Investments';
    if (invests && cov[r.acct] && gap(expected, cov[r.acct].last) >= 6 && recent(expected)) { odd = true; add({ id: `miss:${r.key}:${m}`, level: 'serious', title: `${r.name} did not go out in ${monthLabel(m)}`, detail: `It usually leaves ${name(r.acct)} around day ${r.day} (${rs(r.amount)}). Check that it wasn't rejected for low balance.`, action: 'see-txns', q: '', month: m, label: 'See' }); }
    const prev = -r.list[r.list.length - 2].amount;
    if (!invests && ['Entertainment', 'Bills & recharges', 'Insurance', 'Rent & housing'].includes(r.cat) && r.amount > prev * 1.05 && r.amount - prev >= 20 && recent(last.date)) { odd = true; add({ id: `up:${r.key}:${last.date}`, level: 'warning', title: `${r.name} went up by ${rs(r.amount - prev)}`, detail: `${rs(prev)} last month, ${rs(r.amount)} on ${short(last.date)}.`, action: 'see-txns', q: r.name, month: last.date.slice(0, 7), label: 'See' }); }
    if (invests && r.list.length >= 2 && !state.sips.some((s) => Math.abs(s.amount - r.amount) < 1 && Math.abs(s.day - r.day) <= 5)) add({ id: `sip:${r.key}`, level: 'info', title: `Remind you about ${r.name}?`, detail: `${rs(r.amount)} leaves ${name(r.acct)} around day ${r.day} every month.`, action: 'sip-from', key: r.key, label: 'Yes' });
  }
  if (rec.length && !odd) passed.push(`${rec.length} monthly payment${rec.length > 1 ? 's' : ''} went out as usual`);

  // 5. a category far above its own usual level
  const m = base.to.slice(0, 7), before = [prevMonth(m), prevMonth(prevMonth(m)), prevMonth(prevMonth(prevMonth(m)))].filter((x) => tx.some((t) => t.date.startsWith(x) && t.src === 'stmt'));
  if (before.length >= 2) {
    const usual = before.map((x) => Object.fromEntries(monthView(state, x).spendCats));
    let high = false;
    for (const [cat, x] of monthView(state, m).spendCats) {
      const avg = usual.reduce((a, u) => a + (u[cat] || 0), 0) / usual.length;
      if (avg > 0 && x > avg * 1.5 && x - avg > 2000) { high = true; add({ id: `high:${cat}:${m}`, level: 'warning', title: `${cat} is ${rs(x - avg)} above usual`, detail: `${rs(x)} in ${monthLabel(m)}; you normally spend about ${rs(avg)}.`, action: 'see-txns', cat, month: m, label: 'See' }); }
    }
    if (!high) passed.push('No category is far above your usual spending');
  }

  // 6. months missing between statements
  const L = ensureLedger(state);
  for (const [k, c] of Object.entries(cov)) {
    const ms = [...c.months].sort();
    for (let x = nextMonth(ms[0]); x < ms[ms.length - 1]; x = nextMonth(x)) if (!c.months.has(x) && L.months[x]?.[k]?.src !== 'statement') add({ id: `gap:${k}:${x}`, level: 'warning', title: `${name(k)}: ${monthLabel(x)} is missing`, detail: 'Pick that month\'s statement so your totals are complete.', action: 'add', label: 'Add' });
  }
  const rank = { critical: 0, serious: 1, warning: 2, info: 3 };
  return { ...base, findings: F.sort((a, b) => rank[a.level] - rank[b.level]), passed };
}
