import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyState, migrate } from '../js/store.js';
import * as An from '../js/analytics.js';
import * as R from '../js/remind.js';
import { categorize } from '../js/statements.js';
import { flowsFrom, billStatus, setCategory } from '../js/money.js';
import { monthView } from '../js/ledger.js';
import { learn } from '../js/audit.js';
import { upcoming, summary } from '../js/insights.js';
import { cashCheck, todoList } from '../js/tasks.js';

let n = 0;
const T = (date, desc, amount, cat, acct = 'h:b') => ({ id: `x${++n}`, date, desc, amount, acct, src: 'stmt', cat: cat || categorize(desc, amount > 0) });
const base = () => { const s = emptyState(); s.holdings.push({ id: 'b', name: 'Bank', type: 'cash', value: 50000, updatedAt: '2026-12-20', txns: [] }); return s; };

test('names that look like something else are filed correctly', () => {
  for (const [d, cat] of [['UPI/AJIO COM', 'Shopping'], ['YOUTUBE PREMIUM', 'Entertainment'], ['UPI PRANAV K', 'Transfers & UPI'], ['NETFLIX RECURRING', 'Entertainment'], ['JIOMART', 'Groceries'], ['JIO PREPAID', 'Bills & recharges'], ['POS CANCOLA MART', 'Shopping'], ['PRAN CONTRIBUTION', 'Investments'], ['SMS CHARGES', 'Bank charges'], ['LIC PREMIUM', 'Insurance']]) assert.equal(categorize(d), cat, d);
  for (const [d, cat] of [['INT.PD:01-07-2026 to 30-09-2026', 'Interest'], ['INTEREST CREDIT', 'Interest'], ['Int.Cr', 'Interest'], ['AMAZON REFUND', 'Refunds'], ['SALARY NOV', 'Income'], ['INTERNATIONAL WIRE', 'Money in (other)']]) assert.equal(categorize(d, true), cat, d);
});
test('a refund lowers that spending; one with no known shop counts as money in', () => {
  const f = flowsFrom([T('2026-12-01', 'AMAZON', -2000), T('2026-12-03', 'AMAZON REFUND', 500), T('2026-12-04', 'REFUND 991', 100)]);
  assert.equal(f.spendCats.Shopping, 1500); assert.equal(f.moneyIn, 100);
});
test('saved transactions are re-sorted once, never over your own choice', () => {
  const s = base(); s.txns = [T('2026-10-01', 'INT.PD Q2', 300, 'Income'), T('2026-10-02', 'AJIO', -900, 'Bills & recharges'), { ...T('2026-10-03', 'UPI PRANAV', -100, 'Investments'), sorted: true }];
  const m = migrate(JSON.parse(JSON.stringify(s))); assert.deepEqual(m.txns.map((t) => t.cat), ['Interest', 'Shopping', 'Investments']);
  m.txns[0].cat = 'Income'; assert.equal(migrate(m).txns[0].cat, 'Income');
});
test('spending splits by account, and a card by its bill period', () => {
  const s = base(); s.cards.push({ id: 'c', name: 'Card', statementDay: 18 });
  s.txns = [T('2026-12-05', 'SWIGGY', -400), T('2026-11-18', 'AMAZON', -50, '', 'c:c'), T('2026-11-19', 'AMAZON', -1000, '', 'c:c'), T('2026-12-18', 'UBER', -300, '', 'c:c'), T('2026-12-19', 'DMART', -700, '', 'c:c')];
  s.ledger.months = { '2026-12': { 'c:c': { bill: 1300, stmtDate: '2026-12-18' } } };
  assert.deepEqual(An.byAccount(s, '2026-12').map((a) => [a.name, a.spending]), [['Card', 1000], ['Bank', 400]]);
  const v = An.accountView(s, 'c:c', '2026-12'); assert.deepEqual([v.cycle.from, v.cycle.to, v.spending], ['2026-11-19', '2026-12-18', 1300]);
});
test('this month is compared with the same days of last month', () => {
  const s = base(); s.txns = [T('2026-11-01', 'RENT', -10000), T('2026-11-08', 'SWIGGY', -500), T('2026-11-25', 'DMART', -2000), T('2026-12-01', 'RENT', -10000), T('2026-12-10', 'SWIGGY', -900)];
  const p = An.pace(s, '2026-12-12'); assert.equal(p.soFar, 10900); assert.equal(p.lastByNow, 10500); assert.equal(p.projected, 12900);
});
test('one choice sorts a payee everywhere', () => {
  const s = base(); s.txns = [T('2026-12-01', 'UPI/RAMU TEA', -100), T('2026-12-02', 'UPI/RAMU TEA', -150), T('2026-12-02', 'SWIGGY', -250)];
  const u = An.unsorted(s, '2026-12'); assert.equal(u.groups.length, 1); assert.equal(u.total, 250); assert.equal(u.share, 0.5);
  setCategory(s, u.groups[0].id, 'Food & dining', true); assert.equal(An.unsorted(s, '2026-12').groups.length, 0);
});
test('gain counts EPF and bank interest, with interest still building up kept apart', () => {
  const s = base(); s.txns = [T('2026-09-30', 'INTEREST CREDIT', 400), T('2025-12-31', 'INTEREST CREDIT', 100)];
  s.holdings.push({ id: 'e', name: 'EPF', type: 'epf', value: 220000, invested: 200000, interestUpto: '2026-03-31', txns: [], ledger: [{ date: '2026-05-15', type: 'in', amount: 10000 }, { date: '2026-03-31', type: 'interest', amount: 20000 }] });
  const e = An.earnings(s, '2026-07-10'); assert.equal(e.total, 20500); assert.equal(e.bankTotal, 500); assert.equal(e.epfTotal, 20000);
  assert.equal(e.epf[0].accruing.amount, Math.round((210000 + 210000 + 220000) * 8.25 / 1200)); // Apr, May, Jun on opening balances
  assert.equal(An.earnings(s, '2026-10-10').bankFy, 400); assert.equal(summary(s).bankInterest, 500);
});
test('left over: PF and premiums are not taken off your pay twice', () => {
  const s = base(); s.holdings.push({ id: 'e', name: 'EPF', type: 'epf', value: 1, txns: [] }, { id: 'l', name: 'Policy', type: 'insurance', value: 1, txns: [] });
  s.txns = [T('2026-11-01', 'SALARY', 50000), T('2026-11-05', 'GROWW', -5000), T('2026-11-06', 'SBI LIFE PREMIUM', -10000)];
  s.ledger.months['2026-11'] = { 'h:e': { added: 6000 }, 'h:l': { added: 10000 } };
  const v = monthView(s, '2026-11'); assert.equal(v.invested, 5000); assert.equal(v.moneyIn - v.spending - v.invested, 35000);
});
test('one debit ticks one SIP; EMIs and premiums tick themselves', () => {
  const s = base(); s.sips = [{ id: '1', amount: 1000, day: 5 }, { id: '2', amount: 1000, day: 7 }];
  s.liabilities = [{ id: 'l', name: 'Loan', outstanding: 90000, emi: 4000, emiDay: 30 }];
  s.holdings.push({ id: 'p', name: 'Policy', type: 'insurance', policyKind: 'ulip', value: 50000, invested: 50000, premium: 10000, premiumDue: '2026-12-10', premiumFreq: 12, txns: [] });
  s.txns = [T('2026-12-05', 'GROWW', -1000), T('2026-12-01', 'LOAN EMI', -4000), T('2026-12-09', 'SBI LIFE', -10000)];
  learn(s, '2026-12-15'); learn(s, '2026-12-15');
  assert.deepEqual(s.sips.map((x) => x.lastPaid), ['2026-12', undefined]); assert.equal(s.liabilities[0].lastPaid, '2026-11');
  const p = s.holdings[1]; assert.equal(p.premiumDue, '2027-12-10'); assert.equal(p.value - p.invested, 0); assert.equal(p.invested, 60000);
});
test('a card bill you ticked stays paid', () => {
  assert.equal(billStatus({ txns: [], cards: [{}] }, { id: 'c', lastBill: { bill: 500, date: '2026-12-01', dueDate: '2026-12-20', settled: '2026-12-15' } }).state, 'paid');
});
test('own reminders and EMIs are listed; a new SIP is not called overdue', () => {
  const s = base(), now = new Date(2026, 11, 24); s.reminders = [{ id: 'r', name: 'Rent', amount: 60000, date: '2026-12-26', every: '1' }, { id: 'o', name: 'Late', date: '2026-12-20', every: '0' }];
  s.sips = [{ id: 's', name: 'New', amount: 500, day: 20, since: '2026-12-24' }];
  assert.deepEqual(upcoming(s, 7, now).map((u) => [u.title, u.inDays]), [['Late', -4], ['Rent', 2]]);
  assert.equal(cashCheck(s, now).short, 10000); assert.ok(todoList(s, now).some((t) => t.id === 'cash:short'));
});
test('calendar: right days, folded lines, and no names or amounts unless asked', () => {
  const s = base(), now = new Date(2026, 11, 24); s.cards = [{ id: 'c', name: 'Secret Card', dueDay: 31, outstanding: 4321 }]; s.sips = [{ id: 's', name: 'Secret Fund', amount: 7777, day: 5 }];
  s.holdings.push({ id: 'p', name: 'Secret Policy', type: 'insurance', premium: 5555, premiumDue: '2027-03-31', premiumFreq: 3, txns: [] });
  const ics = R.buildIcs(s, now); assert.doesNotMatch(ics, /Secret|4321|7777|5555/); assert.match(R.buildIcs(s, now, true).replace(/\r\n /g, ''), /Secret Fund/);
  assert.ok(ics.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75));
  const days = Object.fromEntries(R.plan(s, now).map((e) => [e.on, R.wording(e)]));
  assert.equal(days['2026-12-28'], 'Card bill due 31 Dec'); assert.equal(days['2027-02-28'], 'Card bill due today'); assert.equal(days['2027-01-04'], 'SIP due 5 Jan'); assert.equal(days['2027-06-29'], 'Insurance premium due 30 Jun');
  assert.equal(R.signature(s, now), R.signature(s, new Date(2027, 0, 20))); s.sips[0].day = 6; assert.notEqual(R.signature(s, now), R.signature({ ...s, sips: [] }, now));
});
test('year view: April to March totals, tax-time figures, and months without data', () => {
  const s = base(); s.holdings.push({ id: 'e', name: 'EPF', type: 'epf', value: 1, txns: [], ledger: [{ date: '2026-04-15', type: 'in', amount: 5000 }, { date: '2026-03-31', type: 'interest', amount: 900 }] });
  s.txns = [T('2026-03-31', 'SWIGGY', -999), T('2026-04-01', 'SALARY', 50000), T('2026-05-02', 'LIC PREMIUM', -2000), T('2026-06-30', 'INTEREST CREDIT', 120), T('2026-06-30', 'GROWW', -3000)];
  const v = An.yearView(s, '2026-04-01', '2026-07-10');
  assert.deepEqual([v.moneyIn, v.spending, v.invested, v.premiums, v.epfIn, v.epfInterest], [50120, 2000, 3000, 2000, 5000, 0]);
  assert.deepEqual(v.empty, ['2026-07']); assert.equal(v.interest[0].amount, 120); assert.deepEqual(An.years(s, '2026-07-10'), ['2026-04-01', '2025-04-01']);
  assert.equal(An.yearView(s, '2025-04-01', '2026-07-10').epfInterest, 900);
});
test('transactions file: quotes, commas, and no live formulas', () => {
  const lines = An.toCsv([T('2026-12-01', '=HYPERLINK("x")', -5, 'Other'), T('2026-12-02', 'A, B', 7, 'Income')], () => 'Bank').split('\r\n');
  assert.equal(lines[1], `2026-12-01,"'=HYPERLINK(""x"")",Other,Bank,,5`); assert.equal(lines[2], '2026-12-02,"A, B",Income,Bank,7,');
});
test('a backup is asked for monthly, and can be put off', () => {
  const s = base(), now = new Date(2026, 11, 24); s.txns = [T('2026-12-01', 'A', -1), T('2026-12-02', 'B', -2)];
  const has = () => todoList(s, now, 99).some((t) => t.id === 'backup'); assert.ok(has());
  s.audit = { ok: { 'gap:backup:2026-12': 1 } }; assert.ok(!has()); s.audit = null; s.settings.lastBackup = '2026-12-01'; assert.ok(!has()); s.settings.lastBackup = '2026-11-01'; assert.ok(has());
});
