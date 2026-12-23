import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyState } from '../js/store.js';
import { snapshotMonth, applyStatement, monthView, netWorthByMonth, prevMonth } from '../js/ledger.js';

const base = () => {
  const s = emptyState();
  s.holdings.push({ id: 'sav', name: 'SBI Savings', type: 'cash', assetClass: 'cash', value: 165062, txns: [] });
  s.holdings.push({ id: 'epf', name: 'EPF', type: 'epf', assetClass: 'debt', value: 361650, txns: [] });
  s.holdings.push({ id: 'mf', name: 'Index fund', type: 'mutual_fund', assetClass: 'equity', units: 100, price: 110, invested: 10000,
    txns: [{ date: '2026-11-05', amount: 5000 }, { date: '2026-12-05', amount: 5000 }] });
  s.cards.push({ id: 'c1', name: 'SBI Card', outstanding: 24310, limit: 200000 });
  return s;
};

test('prevMonth wraps the year', () => { assert.equal(prevMonth('2027-01'), '2026-12'); });

test('a statement replaces its month instead of adding to it', () => {
  const s = base();
  const parsed = { kind: 'bank', months: { '2026-11': { credits: 95000, debits: 36640, end: 83360, endDate: '2026-11-25', cats: { Groceries: 2000, Investments: 15000, 'Card payments': 18000 }, incomeCats: { Income: 95000 } } } };
  applyStatement(s, 'h:sav', parsed);
  applyStatement(s, 'h:sav', parsed);
  const v = monthView(s, '2026-11');
  assert.equal(v.moneyIn, 95000);
  assert.equal(v.spending, 2000, 'investments and card payments are not spending');
  assert.equal(s.ledger.months['2026-11']['h:sav'].credits, 95000);
});

test('month view: net worth, put in vs growth, card bill and spending', () => {
  const s = base();
  applyStatement(s, 'h:sav', { kind: 'bank', months: { '2026-11': { end: 83360, endDate: '2026-11-25', credits: 95000, debits: 36640, cats: { Groceries: 2000 }, incomeCats: { Income: 95000 } } } });
  applyStatement(s, 'h:epf', { kind: 'epf', months: { '2026-11': { added: 5950, end: 355700 } } });
  s.ledger.months['2026-11']['h:mf'] = { end: 10500, src: 'snapshot', date: '2026-11-30' };
  s.ledger.months['2026-11']['c:c1'] = { end: 18000, src: 'snapshot', date: '2026-11-30' };
  applyStatement(s, 'c:c1', { kind: 'card', months: { '2026-12': { bill: 24310, minDue: 1220, dueDate: '2027-01-01', spend: 24310, paid: 18000, cats: { Shopping: 19601, 'Food & dining': 860 } } } });
  snapshotMonth(s, '2026-12-15');
  const v = monthView(s, '2026-12');
  assert.equal(v.netWorth, 165062 + 361650 + 11000 - 24310);
  assert.equal(v.prevNetWorth, 83360 + 355700 + 10500 - 18000);
  const mf = v.rows.find((r) => r.key === 'h:mf');
  assert.equal(mf.added, 5000, 'from imported transactions');
  assert.equal(mf.growth, 11000 - 10500 - 5000);
  assert.equal(v.putIn, 5000);
  assert.equal(v.bills[0].bill, 24310);
  assert.equal(v.spending, 19601 + 860);
  assert.equal(v.cashChange, (165062 - 83360) - (24310 - 18000), 'bank up, card debt up');
  assert.equal(v.change, v.cashChange + v.putInLike + v.growth, 'the three parts add up to the change');
  assert.equal(v.change, v.netWorth - v.prevNetWorth, 'every account had a November figure');
  // November is untouched by December's snapshot
  assert.equal(s.ledger.months['2026-11']['h:sav'].end, 83360);
  assert.deepEqual(netWorthByMonth(s, '2026-12-15').map((x) => x.month), ['2026-11', '2026-12']);
});

test('an account with no record for a month carries its last value forward', () => {
  const s = base();
  applyStatement(s, 'h:epf', { kind: 'epf', months: { '2026-10': { added: 5950, end: 349750 } } });
  const v = monthView(s, '2026-11');
  const r = v.rows.find((x) => x.key === 'h:epf');
  assert.equal(r.end, 349750); assert.equal(r.carried, true);
});

test('an account first tracked this month does not count as change', () => {
  const s = base();
  applyStatement(s, 'h:epf', { kind: 'epf', months: { '2026-10': { end: 349750 }, '2026-11': { added: 5950, end: 355700 } } });
  applyStatement(s, 'h:sav', { kind: 'bank', months: { '2026-11': { end: 83360 } } });
  const v = monthView(s, '2026-11');
  assert.equal(v.change, 5950);
  assert.equal(v.growth, 0);
  assert.equal(v.newlyTracked, 83360);
  assert.equal(v.complete, false, 'the fund and card have no November figure');
});
