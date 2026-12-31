import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyState } from '../js/store.js';
import { bankIdentity } from '../js/statements.js';
import * as M from '../js/money.js';
import * as G from '../js/gains.js';
import * as An from '../js/analytics.js';
import { monthView } from '../js/ledger.js';
let n = 0; const id = () => `i${++n}`;

test('the bank is the one that issued the statement, not one named in a payment', () => {
  const rows = '05-04-2026 UPI/DR/1/SBI CARD/SBIN 500.00 9,500.00\n06-04-2026 SBI MF SIP 500.00 9,000.00\nSTATE BANK OF INDIA narration';
  assert.deepEqual(bankIdentity(`Canara Bank\nAccount Number: 1100XXXXXX9876\n${rows}`), { bank: 'Canara Bank', last4: '9876' });
  assert.deepEqual(bankIdentity(`Statement of account\nIFSC Code : CNRB0001234\nA/c No 11002233449876\nAddress SBI Colony\n${rows}`), { bank: 'Canara Bank', last4: '9876' });
  assert.equal(bankIdentity(`Account Statement\nAccount No. XXXX4321\n${rows}\nVisit www.canarabank.com`).bank, 'Canara Bank');
  assert.equal(bankIdentity(`Account Statement\n${rows.split('\n').slice(0, 2).join('\n')}`).bank, '', 'unknown is asked about, never guessed');
  assert.deepEqual(bankIdentity('STATE BANK OF INDIA\nAccount Number : 00000031234561234\n01-04-2026 UPI/CANARA/CNRB 1.00 2.00'), { bank: 'SBI', last4: '1234' });
});
test('rows saved under the wrong bank move over, with your categories', () => {
  const s = emptyState(), rows = [1, 2, 3].map((d) => ({ date: `2026-04-0${d}`, desc: `UPI/${d}`, amount: -10 * d }));
  s.txns = [...rows.map((r) => ({ ...r, id: id(), acct: 'h:sbi', src: 'stmt', cat: 'Health', sorted: true })), { id: 'own', date: '2026-04-01', desc: 'X', amount: -5, acct: 'h:sbi', src: 'stmt', cat: 'Other' }];
  assert.equal(M.moveMisfiled(s, 'h:can', rows, ['h:sbi', 'h:can']), 3); M.addStatementTxns(s, 'h:can', rows, id);
  assert.equal(s.txns.length, 4); assert.equal(s.txns.filter((t) => t.acct === 'h:can' && t.cat === 'Health').length, 3); assert.equal(s.txns.filter((t) => t.acct === 'h:sbi').length, 1);
});
const O = (date, units, price, x = {}) => ({ date, side: 'buy', units, price, name: 'Alpha Index Fund Direct Growth', isin: '', kind: 'mutual_fund', assetClass: 'equity', folio: '', ...x });
test('orders alone create the investment, keep it up to date, and close it when sold', () => {
  const s = emptyState(), add = (rows) => { const had = new Set(s.orders); G.addOrders(s, rows, id); return G.syncOrders(s, id, s.orders.filter((o) => !had.has(o))); };
  assert.equal(add([O('2025-01-01', 100, 10), O('2026-05-01', 50, 20)]).made.length, 1);
  assert.deepEqual([s.holdings[0].units, s.holdings[0].invested], [150, 2000]); assert.equal(G.syncOrders(s, id).made.length, 0);
  add([O('2026-06-01', 10, 30)]); assert.deepEqual([s.holdings.length, s.holdings[0].units, s.holdings[0].invested], [1, 160, 2300]);
  add([O('2026-07-01', 160, 40, { side: 'sell' })]); assert.equal(s.holdings.length, 0); assert.equal(G.gainsView(s, '2026-12-24').now.long, 3000);
});
test('a fund already there under another name is never added twice', () => {
  const s = emptyState(); s.holdings = [{ id: 'a', name: 'Alpha Nifty Index Fund', type: 'mutual_fund', assetClass: 'equity', units: 100, price: 20, invested: 1000, txns: [] }];
  G.addOrders(s, [O('2025-01-01', 100, 10)], id); assert.equal(G.syncOrders(s, id).made.length, 0); assert.equal(G.gainsView(s, '2026-12-24').items[0].long, 1000);
  s.holdings[0].units = 90; delete s.holdings[0].orderNames; const r = G.syncOrders(s, id); assert.equal(r.ask.length, 1); assert.equal(s.holdings.length, 1);
  s.settings.separate = [r.ask[0].key]; assert.equal(G.syncOrders(s, id).made.length, 1);
});
test('an order file that starts late, and a share split, still give gains', () => {
  const s = emptyState(); s.holdings = [{ id: 'a', name: 'Alpha Index Fund Direct Growth', type: 'mutual_fund', assetClass: 'equity', units: 150, price: 40, invested: 2000, txns: [] }, { id: 'b', name: 'Beta Ltd', type: 'stock', assetClass: 'equity', units: 50, price: 30, invested: 1000, txns: [] }];
  G.addOrders(s, [O('2025-05-01', 50, 20), O('2025-01-01', 10, 100, { name: 'Beta Ltd', kind: 'stock' })], id); const [a, b] = G.gainsView(s, '2026-12-24').items;
  assert.equal(a.status, 'ok'); assert.equal(a.long, 4000); assert.ok(a.older); assert.equal(b.status, 'ok'); assert.equal(b.split, 5); assert.equal(b.long, 500);
});
test('a bank payment that matches a purchase counts as invested, once', () => {
  const s = emptyState(); s.holdings = [{ id: 'k', name: 'Bank', type: 'cash', value: 1, txns: [] }]; G.addOrders(s, [O('2026-05-06', 249.9875, 20)], id);
  M.addStatementTxns(s, 'h:k', [{ date: '2026-05-04', desc: 'UPI/DR/991/XYZ', amount: -5000 }, { date: '2026-05-05', desc: 'UPI/DR/992/RAVI', amount: -5000 }, { date: '2026-05-20', desc: 'UPI/DR/993/RAVI', amount: -700 }], id);
  assert.equal(M.markInvestments(s), 1); assert.equal(M.markInvestments(s), 0); const v = monthView(s, '2026-05'); assert.equal(v.invested, 5000); assert.equal(v.spending, 5700);
});
test('month on month: gaps are named and left out of averages; growth is per month', () => {
  const s = emptyState(); s.holdings = ['a', 'b'].map((x) => ({ id: x, name: `Bank ${x}`, type: 'cash', value: 1, txns: [] }));
  const row = (m, acct, amount, cat) => s.txns.push({ id: id(), date: `${m}-10`, desc: 'x', amount, acct: `h:${acct}`, cat, src: 'stmt' });
  ['04', '05', '06', '07'].forEach((m, i) => { row(`2026-${m}`, 'a', 50000, 'Income'); row(`2026-${m}`, 'a', -(10000 + 1000 * i), 'Shopping'); if (m !== '07') row(`2026-${m}`, 'b', -(5000 + 500 * i), 'Investments'); });
  const r = An.monthOnMonth(s, '2026-04-01', '2026-08-15'); assert.equal(r.length, 4); assert.deepEqual(r[3].missing, ['Bank b']);
  const p = An.pattern(r, 'spent'); assert.deepEqual([p.avg, p.perMonth, p.n], [11000, 1000, 3]); assert.equal(An.pattern(r, 'invested').perMonth, 500); assert.equal(r[0].left, 35000);
});
test('months to an amount', () => {
  assert.equal(An.monthsTo(100, { invested: 100 }), 0); assert.equal(An.monthsTo(12000, { monthly: 1000, rate: 0 }), 12); assert.equal(An.monthsTo(100, { invested: 0, monthly: 0 }), null);
  assert.equal(An.monthsTo(2000, { invested: 1000, rate: 12 }), 70); assert.ok(An.monthsTo(1e6, { monthly: 1e4, rate: 10, step: 10 }) < An.monthsTo(1e6, { monthly: 1e4, rate: 10 }));
  assert.equal(An.monthsTo(5000, { bank: 1000, saved: -100, monthly: 500, rate: 0 }) > 0, true); assert.equal(An.monthAfter('2026-12-31', 2), '2027-02');
});
test('card bills count as spending only while the card has no statement of its own', () => {
  const s = emptyState(); s.holdings = [{ id: 'k', name: 'Bank', type: 'cash', value: 1, txns: [] }]; s.cards = [{ id: 'c', name: 'Card', outstanding: 0 }];
  s.txns = [{ id: '1', date: '2026-05-10', desc: 'SBI CARD', amount: -3000, acct: 'h:k', cat: 'Card payments', src: 'stmt' }];
  assert.equal(monthView(s, '2026-05').spending, 3000); assert.deepEqual(monthView(s, '2026-05').spendCats, [['Credit card bill', 3000]]);
  s.txns.push({ id: '2', date: '2026-04-20', desc: 'AMAZON', amount: -2500, acct: 'c:c', cat: 'Shopping', src: 'stmt' });
  assert.equal(monthView(s, '2026-05').spending, 0); assert.equal(monthView(s, '2026-04').spending, 2500);
});
test('investments are split by kind from the bank statement, and a correction sticks', () => {
  const s = emptyState(); s.holdings = [{ id: 'k', name: 'Bank', type: 'cash', value: 1, txns: [] }]; const T = (d, desc, amount) => ({ date: `2026-05-${d}`, desc, amount });
  G.addOrders(s, [O('2026-05-06', 100, 20), O('2026-05-07', 1, 3000, { kind: 'stock', name: 'Beta' })], id);
  M.addStatementTxns(s, 'h:k', [T('04', 'UPI/DR/GROWW', -2000), T('05', 'UPI/DR/GROWW', -3000), T('08', 'UPI/DR/GROWW', -700), T('09', 'TO TRANSFER-RD INSTALMENT', -500), T('10', 'NPS PRAN CONTRIBUTION', -400), T('11', 'SBI MF SIP', -300), T('12', 'FIXED DEPOSIT OPENED', -9000), T('13', 'UPI/SWIGGY', -100)], id);
  assert.deepEqual(Object.fromEntries(M.investSplit(s, ['2026-05']).map((x) => [x.kind, x.put])), { 'Fixed deposit': 9000, Shares: 3000, 'Mutual funds': 2300, 'Groww or broker': 700, 'Recurring deposit': 500, NPS: 400 });
  assert.equal(M.investSplit(s, ['2026-05']).reduce((a, x) => a + x.put, 0), monthView(s, '2026-05').invested);
  M.setInvestKind(s, s.txns.find((t) => /MF/.test(t.desc)), 'Gold'); assert.equal(M.investSplit(s, ['2026-05']).find((x) => x.kind === 'Gold').put, 300);
});
