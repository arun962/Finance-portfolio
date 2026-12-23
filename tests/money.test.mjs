import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyState, migrate } from '../js/store.js';
import { summary } from '../js/insights.js';
import { monthView, applyStatement } from '../js/ledger.js';
import * as M from '../js/money.js';
let n = 0; const uid = () => `t${n++}`;
const T = '2026-12-23';

test('a bank balance is not a gain', () => {
  const s = emptyState();
  s.holdings.push({ id: 'a', type: 'stock', units: 50, price: 700, invested: 30000, txns: [] }, { id: 'b', type: 'cash', value: 165062, invested: 0, txns: [] }, { id: 'c', type: 'epf', value: 9000, invested: 0, txns: [] });
  assert.equal(summary(s).gain, 5000); assert.equal(summary(s).assets, 35000 + 165062 + 9000);
});
test('old saved data gains the new fields', () => {
  const s = migrate({ profile: {}, holdings: [] });
  assert.deepEqual([s.txns, s.catRules, s.budgets], [[], {}, {}]);
});
test('SMS from SBI, Canara and SBI Card', () => {
  const p = (x) => M.parseSms(x, T);
  assert.deepEqual(p('Dear UPI user A/C X1234 debited by 640.0 on date 03Nov26 trf to SWIGGY Refno 630712345678. If not u? call 1800111109. -SBI'), { date: '2026-11-03', desc: 'SWIGGY', amount: -640, last: '1234' });
  assert.deepEqual(p('Dear SBI User, your A/c X1234-credited by Rs.1200 on 20Nov26 transfer from RAJ KUMAR Ref No 6321 -SBI'), { date: '2026-11-20', desc: 'RAJ KUMAR', amount: 1200, last: '1234' });
  const c = p('An amount of INR 450.00 has been DEBITED to your account XXX876 on 12/12/2026. Total Avail.bal INR 40,550.00. - Canara Bank');
  assert.deepEqual([c.date, c.amount, c.last], ['2026-12-12', -450, '876']);
  assert.deepEqual(p('Rs.649.00 spent on your SBI Credit Card ending 5678 at NETFLIX on 05/12/26. Trxn. not done by you? Report'), { date: '2026-12-05', desc: 'NETFLIX', amount: -649, last: '5678', card: true });
  assert.equal(p('123456 is your OTP for txn of Rs.500.00 at AMAZON'), null);
  assert.equal(p('Hello, how are you'), null);
});
test('pasted statement text, one row per line or broken up', () => {
  const a = M.parsePasted('Date Details Debit Credit Balance\n01/11/2026 BY SALARY ACME 95,000.00 1,20,000.00\n03/11/2026 UPI/SWIGGY 640.00 1,19,360.00', T);
  assert.deepEqual(a.items.map((x) => x.amount), [95000, -640]);
  const b = M.parsePasted('01/11/2026\n01/11/2026\nBY SALARY ACME\n95,000.00\n1,20,000.00\n03/11/2026\n03/11/2026\nUPI/SWIGGY\n640.00\n1,19,360.00', T);
  assert.deepEqual(b.items.map((x) => [x.date, x.amount]), [['2026-11-01', 95000], ['2026-11-03', -640]]);
});
test('re-importing keeps corrections, absorbs SMS and typed entries, and never doubles', () => {
  const s = emptyState();
  M.addLoose(s, [{ date: '2026-11-03', desc: 'SWIGGY', amount: -640, acct: 'h:sav', src: 'sms' }, { date: '2026-11-04', desc: 'Dinner', amount: -300, acct: 'cash', src: 'hand', cat: 'Food & dining' }], uid);
  const st = [{ date: '2026-11-01', desc: 'SALARY', amount: 95000 }, { date: '2026-11-03', desc: 'UPI/DR/1/RAMESH', amount: -500 }, { date: '2026-11-03', desc: 'UPI/DR/2/SWIGGY', amount: -640 }];
  M.addStatementTxns(s, 'h:sav', st, uid);
  assert.equal(s.txns.length, 4);
  const r = s.txns.find((t) => /RAMESH/.test(t.desc));
  assert.equal(M.setCategory(s, r.id, 'Rent & housing', true), 1);
  M.addStatementTxns(s, 'h:sav', st, uid);
  assert.equal(s.txns.length, 4);
  assert.equal(s.txns.find((t) => /RAMESH/.test(t.desc)).cat, 'Rent & housing');
  M.addStatementTxns(s, 'h:sav', [{ date: '2026-12-03', desc: 'UPI/DR/99/RAMESH', amount: -500 }], uid);
  assert.equal(s.txns.find((t) => t.date === '2026-12-03').cat, 'Rent & housing', 'rule applies next month');
  assert.equal(s.txns.filter((t) => t.date < '2026-12').length, 4, 'the earlier month is untouched');
});
test('month totals: own transfers and investing excluded, logged cash comes out of withdrawals', () => {
  const s = emptyState();
  s.holdings.push({ id: 'a', name: 'SBI', type: 'cash', value: 1, txns: [] }, { id: 'b', name: 'Canara', type: 'cash', value: 1, txns: [] });
  M.addStatementTxns(s, 'h:a', [{ date: '2026-11-01', desc: 'SALARY', amount: 50000 }, { date: '2026-11-02', desc: 'UPI/DR/ARUN', amount: -10000 }, { date: '2026-11-03', desc: 'ATM WDL', amount: -2000 }, { date: '2026-11-04', desc: 'GROWW SIP', amount: -5000 }], uid);
  M.addStatementTxns(s, 'h:b', [{ date: '2026-11-02', desc: 'UPI/CR/ARUN', amount: 10000 }], uid);
  M.addLoose(s, [{ date: '2026-11-05', desc: 'Veg', amount: -500, acct: 'cash', src: 'hand', cat: 'Groceries' }], uid);
  applyStatement(s, 'h:a', { kind: 'bank', itemised: true, months: { '2026-11': { end: 33000, credits: 50000, debits: 17000, cats: { Investments: 5000 }, incomeCats: { Income: 50000 } } } });
  const v = monthView(s, '2026-11');
  assert.equal(v.moneyIn, 50000); assert.equal(v.spending, 2000); assert.equal(v.invested, 5000);
});
test('payee names are readable', () => {
  assert.equal(M.payee('TO TRANSFER-UPI/DR/630712/SWIGGY/YESB/swiggy@ybl'), 'Swiggy');
  assert.equal(M.payee('BILLPAY AIRTEL BROADBAND'), 'Airtel Broadband');
});
