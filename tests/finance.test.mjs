import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as F from '../js/finance.js';

const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} not within ${tol} of ${b}`);

test('SIP future value matches the standard calculator (10k/month, 12%, 10y)', () => {
  // Groww/ET style: M * [((1+i)^n - 1)/i] * (1+i), i = 1%, n = 120 => ~23.23 lakh
  near(F.sipFutureValue(10000, 12, 10), 2323391, 5);
});

test('step-up SIP grows more than a flat SIP and invests more', () => {
  assert.ok(F.sipFutureValue(10000, 12, 10, 10) > F.sipFutureValue(10000, 12, 10));
  near(F.sipTotalInvested(10000, 2, 10), 12 * 10000 + 12 * 11000, 1e-6);
});

test('requiredSip inverts sipFutureValue', () => {
  const need = F.requiredSip(5000000, 12, 15, 10, 200000);
  const reached = F.sipFutureValue(need, 12, 15, 10) + F.lumpsumFV(200000, 12, 15);
  near(reached, 5000000, 1);
  assert.equal(F.requiredSip(100, 12, 5, 0, 1000), 0);
});

test('XIRR of a one-year 10% gain is 10%', () => {
  near(F.xirr([{ date: '2024-01-01', amount: -1000 }, { date: '2024-12-31', amount: 1100 }]), 10.03, 0.05);
});

test('XIRR handles monthly SIP cash flows', () => {
  const cfs = [];
  for (let m = 0; m < 12; m++) cfs.push({ date: `2025-${String(m + 1).padStart(2, '0')}-05`, amount: -1000 });
  cfs.push({ date: '2026-01-05', amount: 12800 });
  const r = F.xirr(cfs);
  assert.ok(r > 10 && r < 14, `xirr ${r}`);
  assert.ok(Number.isNaN(F.xirr([{ date: '2025-01-01', amount: -5 }])));
});

test('monthly occurrence clamps the 31st to short months', () => {
  assert.equal(F.isoDate(F.nextMonthlyOccurrence(31, '2026-02-10')), '2026-02-28');
  assert.equal(F.isoDate(F.nextMonthlyOccurrence(5, '2026-02-10')), '2026-03-05');
  assert.equal(F.isoDate(F.nextMonthlyOccurrence(10, '2026-02-10')), '2026-02-10');
});

test('credit card interest-free period', () => {
  // Statement on the 15th, due 20 days later. Buy on the 16th => longest period.
  const best = F.cardCycleFor('2026-03-16', 15, 20);
  assert.equal(F.isoDate(best.statement), '2026-04-15');
  assert.equal(best.interestFreeDays, 50);
  const worst = F.cardCycleFor('2026-03-15', 15, 20);
  assert.equal(worst.interestFreeDays, 20);
});

test('position sizing respects risk and capital', () => {
  const p = F.positionSize(100000, 1, 500, 480);
  assert.equal(p.qty, 50); // 1000 risk / 20 per share
  const capped = F.positionSize(10000, 5, 1000, 999);
  assert.equal(capped.qty, 10); // capital can only buy 10
});

test('trade stats', () => {
  const s = F.tradeStats([
    { side: 'long', qty: 10, entry: 100, exit: 110, fees: 0, date: '2026-01-01' },
    { side: 'long', qty: 10, entry: 100, exit: 95, fees: 0, date: '2026-01-02' },
    { side: 'short', qty: 10, entry: 100, exit: 90, fees: 0, date: '2026-01-03' },
    { side: 'long', qty: 10, entry: 100, exit: '', date: '2026-01-04' },
  ]);
  assert.equal(s.count, 3);
  assert.equal(s.net, 150);
  near(s.winRate, 2 / 3, 1e-9);
  near(s.profitFactor, 4, 1e-9);
});

test('rebalance plan brings classes to target', () => {
  const plan = F.rebalancePlan({ equity: 80, debt: 20 }, { equity: 60, debt: 40 });
  const eq = plan.find((p) => p.assetClass === 'equity');
  near(eq.delta, -20, 1e-9);
  near(eq.driftPct, 20, 1e-9);
});

test('EMI', () => {
  near(F.emi(1000000, 9, 240), 8997.26, 0.05);
});
