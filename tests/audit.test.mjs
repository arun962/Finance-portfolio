import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyState } from '../js/store.js';
import { audit, learn } from '../js/audit.js';
import { upcoming } from '../js/insights.js';
import { todoList } from '../js/tasks.js';
import { addStatementTxns } from '../js/money.js';
let n = 0; const uid = () => `x${n++}`;
const base = (tx) => { const s = emptyState(); s.holdings.push({ id: 'b', name: 'SBI', type: 'cash', value: 50000, txns: [] }); addStatementTxns(s, 'h:b', tx.map(([date, desc, amount]) => ({ date, desc, amount })), uid); return s; };
const ids = (s, d) => audit(s, d).findings.map((f) => f.id.split(':')[0]);
const T = '2026-12-23';

test('double charge, fee and price rise are found; ordinary repeats are not', () => {
  const s = base([['2026-11-07', 'NETFLIX', -649], ['2026-12-02', 'SMS CHARGES GST', -17.7], ['2026-12-05', 'AMAZON', -1299], ['2026-12-06', 'AMAZON', -1299], ['2026-12-07', 'NETFLIX', -799], ['2026-12-08', 'METRO', -40], ['2026-12-08', 'METRO', -40], ['2026-12-09', 'DPS SCHOOL FEES', -9000]]);
  assert.deepEqual(ids(s, T).sort(), ['dup', 'fee', 'up']);
  s.audit = { ok: Object.fromEntries(audit(s, T).findings.map((f) => [f.id, T])) };
  assert.deepEqual(ids(s, T), [], '"It\'s fine" silences a finding');
});
test('a missed SIP is raised only when the statement covers its date', () => {
  const sip = [['2026-10-05', 'GROWW SIP', -5000], ['2026-11-05', 'GROWW SIP', -5000]];
  assert.ok(!ids(base(sip), T).includes('miss'), 'no December statement yet: unknown, not missed');
  assert.ok(ids(base([...sip, ['2026-12-20', 'SWIGGY', -300]]), T).includes('miss'));
});
test('imported card bill: reminder, part payment, then paid ticks itself off', () => {
  const s = base([['2026-12-01', 'SALARY', 90000]]);
  s.cards.push({ id: 'c', name: 'SBI Card', outstanding: 24310, lastBill: { bill: 24310, dueDate: '2027-01-01', date: '2026-12-12' } });
  const due = upcoming(s, 30, new Date(2026, 11, 23)).find((u) => u.kind === 'card');
  assert.equal(due.inDays, 9);
  assert.equal(upcoming(s, 3, new Date(2027, 0, 4)).find((u) => u.kind === 'card').inDays, -3, 'stays visible when overdue');
  addStatementTxns(s, 'h:b', [{ date: '2026-12-24', desc: 'SBI CARD CARDSPAY', amount: -5000 }], uid);
  assert.ok(ids(s, '2026-12-26').includes('part'));
  addStatementTxns(s, 'h:b', [{ date: '2026-12-28', desc: 'SBI CARD CARDSPAY', amount: -19310 }], uid);
  learn(s, '2026-12-29'); learn(s, '2026-12-29');
  assert.equal(s.cards[0].outstanding, 0); assert.ok(!upcoming(s, 30, new Date(2026, 11, 29)).some((u) => u.kind === 'card'));
  assert.ok(audit(s, '2026-12-29').passed.some((x) => /paid in full/.test(x)));
});
test('two cards: a bank payment that matches neither bill is not credited to either', () => {
  const s = base([['2026-12-20', 'SBI CARD CARDSPAY', -5000]]);
  for (const id of ['c1', 'c2']) s.cards.push({ id, name: id, outstanding: 9000, lastBill: { bill: 9000, dueDate: '2027-01-01', date: '2026-12-12' } });
  assert.ok(!ids(s, T).includes('part'));
});
test('income and spending are learnt from full months; typed figures win', () => {
  const tx = [['2026-11-01', 'SALARY', 95000], ['2026-11-09', 'SWIGGY', -20000], ['2026-12-01', 'SALARY', 95000]];
  const s = base(tx); learn(s, T);
  assert.deepEqual([s.profile.monthlyIncome, s.profile.monthlyExpenses], [95000, 20000]);
  assert.ok(!todoList(s, new Date(2026, 11, 23)).some((t) => t.id === 'profile'));
  const u = base(tx); u.profile.monthlyIncome = 1; learn(u, T); assert.equal(u.profile.monthlyIncome, 1);
});
test('a skipped statement month is pointed out', () => {
  assert.ok(ids(base([['2026-10-05', 'SWIGGY', -300], ['2026-12-05', 'SWIGGY', -310]]), T).includes('gap'));
});
import { missingStatements } from '../js/tasks.js';
test('says exactly which accounts still need last month\'s statement', () => {
  const s = base([['2026-11-05', 'SWIGGY', -300]]);
  s.holdings.push({ id: 'other', name: 'Canara', type: 'cash', value: 1, txns: [] });
  assert.deepEqual(missingStatements(s, T).names, [], 'November is in; Canara never had one');
  assert.deepEqual(missingStatements(s, '2027-01-03'), { month: '2026-12', names: ['SBI'] });
  s.settings.stmtOn = { 'h:b': '2026-11-10' };
  assert.deepEqual(missingStatements(s, T).names, ['SBI'], 'taken mid-month, so November is incomplete');
});
