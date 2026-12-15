import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as I from '../js/importers.js';
import { emptyState } from '../js/store.js';
import { summary, holdingXirr } from '../js/insights.js';

const fx = (n) => new URL(`./fixtures/${n}`, import.meta.url);
const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} not within ${tol} of ${b}`);
let n = 0;
const newId = () => `id${++n}`;

test('number and date parsing', () => {
  assert.equal(I.num('₹1,23,456.50'), 123456.5);
  assert.equal(I.num('(500)'), -500);
  assert.ok(Number.isNaN(I.num('-')));
  assert.equal(I.toIsoDate('05-01-2026 10:15 AM'), '2026-01-05');
  assert.equal(I.toIsoDate('05/01/26'), '2026-01-05');
  assert.equal(I.toIsoDate('05-Jan-2026'), '2026-01-05');
  assert.equal(I.toIsoDate('5 Sept 2026'), '2026-09-05');
  assert.equal(I.toIsoDate('2026-03-02T09:20:00'), '2026-03-02');
  assert.equal(I.toIsoDate(46027), '2026-01-05'); // Excel serial
});

test('casparser CAMS/KFintech JSON -> mutual-fund holdings with transactions', () => {
  const r = I.parseCasparser(readFileSync(fx('cas-cams.json'), 'utf8'));
  assert.equal(r.items.length, 2);
  assert.deepEqual(r.skipped, ['SBI Magnum Gilt Fund - Direct Growth (fully redeemed)']);
  const nifty = r.items[0];
  assert.equal(nifty.schemeCode, '119827');
  assert.equal(nifty.units, 300);
  assert.equal(nifty.price, 230.5);
  assert.equal(nifty.invested, 60000); // valuation.cost
  assert.equal(nifty.assetClass, 'equity');
  assert.equal(nifty.txns.filter((t) => t.units > 0).length, 3);
  assert.ok(!JSON.stringify(r).includes('ABCDE1234F'), 'PAN must not be carried over');
  assert.ok(!JSON.stringify(r).includes('x@example.com'), 'email must not be carried over');
});

test('FIFO cost after a partial redemption', () => {
  const { remainingCost, txns } = I.casTransactions([
    { date: '2024-01-01', amount: '1000', units: '100', type: 'PURCHASE' },
    { date: '2024-06-01', amount: '1500', units: '100', type: 'PURCHASE' },
    { date: '2025-01-01', amount: '-1800', units: '-120', type: 'REDEMPTION' },
  ]);
  near(remainingCost, 1200, 1e-9); // 80 units left from the 15/unit lot
  assert.equal(txns[2].amount, -1800);
});

test('casparser CDSL JSON -> demat stocks, demat MF and NPS', () => {
  const r = I.parseCasparser(readFileSync(fx('cas-cdsl.json'), 'utf8'));
  const tcs = r.items.find((i) => i.isin === 'INE467B01029');
  assert.equal(tcs.type, 'stock');
  assert.equal(tcs.units, 5);
  assert.equal(tcs.invested, null);
  assert.equal(tcs.account, 'GROWW');
  const nps = r.items.filter((i) => i.type === 'nps');
  assert.equal(nps.length, 3);
  assert.deepEqual(nps.map((i) => i.assetClass), ['equity', 'debt', 'debt']);
  const dematMf = r.items.find((i) => i.type === 'mutual_fund');
  assert.equal(dematMf.invested, 2000);
});

test('XLSX reader + header detection on a Groww-style stock holdings report', async () => {
  const rows = await I.readXlsx(readFileSync(fx('groww-stock-holdings.xlsx')));
  const det = I.detectTableKind(rows);
  assert.equal(det.kind, 'holdings');
  assert.equal(det.headerIdx, 2); // title and client rows sit above it (empty rows are dropped)
  const r = I.holdingsFromTable(rows, det.headerIdx, det.mapping, 'Groww');
  assert.equal(r.items.length, 3);
  const itc = r.items.find((i) => i.isin === 'INE154A01025');
  assert.equal(itc.units, 70);
  assert.equal(itc.invested, 28035);
  assert.equal(itc.price, 435.7);
  const gold = r.items.find((i) => /GOLD/.test(i.name));
  assert.equal(gold.type, 'gold');
  assert.equal(gold.assetClass, 'gold');
});

test('Groww-style MF holdings CSV skips the total row and classifies debt', () => {
  const rows = I.parseCsv(readFileSync(fx('groww-mf-holdings.csv'), 'utf8'));
  const det = I.detectTableKind(rows);
  assert.equal(det.kind, 'holdings');
  const r = I.holdingsFromTable(rows, det.headerIdx, det.mapping, 'Groww');
  assert.equal(r.items.length, 2);
  assert.equal(r.items[0].type, 'mutual_fund');
  assert.equal(r.items[0].invested, 20000);
  near(r.items[0].value, 24500.5, 1e-9);
  assert.equal(r.items[1].assetClass, 'cash'); // liquid fund
  assert.ok(r.items[0].importKey.endsWith(':1234567'));
});

test('Zerodha tradebook -> round trips, including an open remainder', () => {
  const rows = I.parseCsv(readFileSync(fx('zerodha-tradebook.csv'), 'utf8'));
  const det = I.detectTableKind(rows);
  assert.equal(det.kind, 'trades');
  const r = I.tradesFromTable(rows, det.headerIdx, det.mapping);
  const infy = r.items.find((t) => t.symbol === 'INFY');
  assert.equal(infy.qty, 20);
  assert.equal(infy.entry, 1510);
  assert.equal(infy.exit, 1600);
  assert.equal(infy.exitDate, '2026-03-20');
  const sbin = r.items.find((t) => t.symbol === 'SBIN');
  assert.equal(sbin.exit, '');
  assert.equal(sbin.qty, 30);
});

test('Groww order history (value, no price; cancelled rows ignored)', () => {
  const rows = I.parseCsv(readFileSync(fx('groww-orders.csv'), 'utf8'));
  const det = I.detectTableKind(rows);
  assert.equal(det.kind, 'trades');
  const r = I.tradesFromTable(rows, det.headerIdx, det.mapping);
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].symbol, 'TATAMOTORS');
  assert.equal(r.items[0].entry, 700);
  assert.equal(r.items[0].exit, 760);
  assert.equal(r.items[0].date, '2026-01-05');
});

test('import plan updates a matching manual holding and re-imports are idempotent', () => {
  const s = emptyState();
  s.holdings.push({ id: 'h1', name: 'SBI Nifty Index Fund Direct Growth', type: 'mutual_fund', assetClass: 'equity', units: 100, price: 200, invested: 18000, schemeCode: '119827', txns: [] });
  const parsed = I.parseCasparser(readFileSync(fx('cas-cams.json'), 'utf8'));
  let plan = I.planImport(s, parsed, 'holdings');
  assert.equal(plan[0].action, 'update');
  assert.equal(plan[0].match.id, 'h1');
  assert.equal(plan[1].action, 'new');
  plan.forEach((p) => (p.selected = true));
  assert.deepEqual(I.applyImport(s, plan, 'holdings', newId), { added: 1, updated: 1 });
  assert.equal(s.holdings.length, 2);
  assert.equal(s.holdings[0].units, 300);
  // second import of the same file updates, never duplicates
  plan = I.planImport(s, parsed, 'holdings');
  assert.ok(plan.every((p) => p.action === 'update'));
  // XIRR works on imported transactions
  const x = holdingXirr(s.holdings[0], new Date(2026, 11, 1));
  assert.ok(Number.isFinite(x));
  assert.ok(Number.isFinite(summary(s).portfolioXirr));
});

test('trade re-import is skipped', () => {
  const s = emptyState();
  const rows = I.parseCsv(readFileSync(fx('zerodha-tradebook.csv'), 'utf8'));
  const det = I.detectTableKind(rows);
  const parsed = I.tradesFromTable(rows, det.headerIdx, det.mapping);
  let plan = I.planImport(s, parsed, 'trades');
  plan.forEach((p) => (p.selected = true));
  I.applyImport(s, plan, 'trades', newId);
  plan = I.planImport(s, parsed, 'trades');
  assert.ok(plan.every((p) => p.action === 'skip'));
});

test('broker report fills in the cost of shares imported from the depository statement (no duplicates)', async () => {
  const s = emptyState();
  const demat = I.parseCasparser(readFileSync(fx('cas-cdsl.json'), 'utf8'));
  let plan = I.planImport(s, demat, 'holdings');
  plan.forEach((p) => (p.selected = true));
  I.applyImport(s, plan, 'holdings', newId);
  const before = s.holdings.length;
  assert.ok(s.holdings.find((h) => h.isin === 'INE154A01025').costUnknown);

  const rows = await I.readXlsx(readFileSync(fx('groww-stock-holdings.xlsx')));
  const det = I.detectTableKind(rows);
  const report = I.holdingsFromTable(rows, det.headerIdx, det.mapping, 'Groww');
  plan = I.planImport(s, report, 'holdings');
  assert.deepEqual(plan.map((p) => p.action), ['update', 'update', 'new']); // TCS, ITC update; gold ETF is new
  plan.forEach((p) => (p.selected = true));
  I.applyImport(s, plan, 'holdings', newId);
  assert.equal(s.holdings.length, before + 1);
  const itc = s.holdings.find((h) => h.isin === 'INE154A01025');
  assert.equal(itc.invested, 28035);
  assert.equal(itc.costUnknown, false);

  // next month's depository statement still updates the same holding, keeping the known cost
  plan = I.planImport(s, demat, 'holdings');
  assert.ok(plan.every((p) => p.action === 'update'));
  plan.forEach((p) => (p.selected = true));
  I.applyImport(s, plan, 'holdings', newId);
  assert.equal(s.holdings.find((h) => h.isin === 'INE154A01025').invested, 28035);
  assert.equal(s.holdings.length, before + 1);
});

test('a broker MF report and the CAMS statement for the same folio do not double count', () => {
  const s = emptyState();
  const cas = I.parseCasparser(readFileSync(fx('cas-cams.json'), 'utf8'));
  let plan = I.planImport(s, cas, 'holdings');
  plan.forEach((p) => (p.selected = true));
  I.applyImport(s, plan, 'holdings', newId);
  const report = { items: [{ importKey: 'table:parag parikh flexi cap fund direct plan growth', name: 'Parag Parikh Flexi Cap Fund Direct Growth', type: 'mutual_fund', assetClass: 'equity', units: 150.5, price: 91, value: 13695.5, invested: 12000, isin: '', txns: [] }] };
  plan = I.planImport(s, report, 'holdings');
  assert.equal(plan[0].action, 'update');
});
