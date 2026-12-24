import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { emptyState } from '../js/store.js';
import * as G from '../js/gains.js';
import * as I from '../js/importers.js';

let n = 0; const id = () => `i${++n}`;
const B = (date, units, price, x = {}) => ({ date, side: 'buy', units, price, name: 'Alpha Index Fund', isin: 'INF000000001', kind: 'mutual_fund', assetClass: 'equity', folio: '', ...x }), Sl = (...a) => ({ ...B(...a), side: 'sell' });
const st = (units, price, orders, h = {}) => { const s = emptyState(); s.holdings = [{ id: 'a', name: 'Alpha Index Fund', type: 'mutual_fund', assetClass: 'equity', isin: 'INF000000001', units, price, invested: 1, txns: [], ...h }]; G.addOrders(s, orders, id); return s; };
const T = '2026-12-24';

test('long-term starts the day after 12 months', () => {
  assert.equal(G.isLong('2025-12-24', '2026-12-24'), false); assert.equal(G.isLong('2025-12-23', '2026-12-24'), true); assert.equal(G.isLong('2024-02-29', '2025-03-01'), true);
});
test('oldest units are sold first, and the gain is split long and short', () => {
  const v = G.gainsView(st(50, 40, [B('2024-01-01', 100, 10), B('2026-03-01', 50, 20), Sl('2026-05-01', 100, 30)]), T);
  assert.equal(v.now.long, 2000); assert.equal(v.now.short, 0); assert.equal(v.room, 123000); assert.equal(v.items[0].long, 0); assert.equal(v.items[0].short, 1000);
  assert.deepEqual(v.items[0].next, { date: '2027-03-01', units: 50, gain: 1000 }); assert.equal(v.plan.length, 0);
});
test('plan books exactly up to the limit, and never past it', () => {
  const v = G.gainsView(st(10000, 50, [B('2024-01-01', 10000, 20)]), T), p = v.plan[0];
  assert.ok(p.gain <= 125000 && p.gain > 124960, String(p.gain)); assert.ok(Math.abs(p.units - 4166.666) < 0.002); assert.equal(v.items[0].long, 300000);
});
test('older units at a loss count against the gain; a plan that only loses is not offered', () => {
  const h = { type: 'mutual_fund', name: 'X', price: 50 }, lots = [{ date: '2023-01-01', units: 10, cost: 70 }, { date: '2024-01-01', units: 100, cost: 20 }];
  assert.deepEqual(G.harvest(h, lots, T), { units: 110, gain: 2800, value: 5500 }); assert.equal(G.harvest(h, lots.slice(0, 1), T).units, 0);
  assert.equal(G.harvest(h, lots, T, 100).units, 20);
});
test('losses: short-term lowers long-term gains, long-term does not lower short-term', () => {
  const both = (a, b) => { const s = st(1, 1, []); s.holdings = []; G.addOrders(s, [B('2024-01-01', 100, 10), Sl('2026-05-01', 100, a), B('2026-04-02', 100, 10, { name: 'Beta', isin: 'INF000000002' }), Sl('2026-06-01', 100, b, { name: 'Beta', isin: 'INF000000002' })], id); return G.gainsView(s, T); };
  let v = both(30, 5); assert.equal(v.room, 125000 - 2000 + 500); assert.equal(v.tax, 0);
  v = both(5, 30); assert.equal(v.room, 125500); assert.equal(v.tax, 400);
  v = both(2010, 10); assert.equal(v.room, 0); assert.equal(v.tax, (200000 - 125000) * 0.125);
});
test('gains booked elsewhere use up the same limit', () => { const s = st(1, 1, []); s.settings.otherGains = { '2026-04-01': 100000 }; assert.equal(G.gainsView(s, T).room, 25000); });
test('history that does not add up is never used', () => {
  let v = G.gainsView(st(150, 40, [B('2024-01-01', 100, 10)]), T); assert.equal(v.items[0].status, 'gap'); assert.equal(v.plan.length, 0);
  v = G.gainsView(st(100, 40, []), T); assert.equal(v.items[0].status, 'none');
  v = G.gainsView(st(10, 40, [B('2024-01-01', 10, 10), Sl('2026-05-01', 50, 40)]), T); assert.equal(v.now.long, 0);
});
test('units from before the first statement: long-term once the statement is over a year old', () => {
  const led = [{ date: '2025-06-05', type: 'in', amount: 200, units: 10 }], h = { ledger: led, opening: { date: '2025-04-01', units: 90 }, invested: 1100 };
  const v = G.gainsView(st(100, 40, [], h), T), i = v.items[0]; assert.equal(i.status, 'ok'); assert.equal(i.long, 90 * 30 + 10 * 20); assert.ok(i.est);
  const w = G.gainsView(st(100, 40, [], { ...h, opening: { date: '2026-04-01', units: 90 }, ledger: [{ ...led[0], date: '2026-06-05' }] }), T).items[0]; assert.equal(w.unknown, 90); assert.equal(w.can.gain, 0);
});
test('locked ELSS units, unclear hybrids and gold are kept out of the plan', () => {
  const o = [B('2024-06-01', 100, 10)];
  assert.equal(G.gainsView(st(100, 40, o, { name: 'Alpha ELSS Tax Saver Fund' }), T).plan.length, 0);
  const s = st(100, 40, o, { name: 'Alpha Multi Asset Fund' }); assert.equal(G.gainsView(s, T).items[0].kind, 'ask'); assert.equal(G.gainsView(s, T).plan.length, 0);
  s.settings.taxKinds = { a: 'equity' }; assert.equal(G.gainsView(s, T).plan.length, 1);
  assert.equal(G.gainsView(st(100, 40, o, { assetClass: 'debt' }), T).plan.length, 0);
});
test('shares sold the day they were bought are not capital gains', () => {
  const f = G.fifo([B('2026-05-01', 10, 100), Sl('2026-05-01', 10, 120), B('2026-05-02', 5, 100)], { share: true }); assert.equal(f.sales.length, 0); assert.equal(f.lots[0].units, 5);
});
test('the same order file twice adds nothing; equal orders on one day both count', () => {
  const s = emptyState(), rows = [B('2026-05-01', 1, 10), B('2026-05-01', 1, 10)]; assert.equal(G.addOrders(s, rows, id), 2); assert.equal(G.addOrders(s, rows, id), 0);
});
test('Groww mutual fund orders: read, tied to the holding, and a sold fund counted', () => {
  const rows = I.parseCsv(fs.readFileSync(new URL('./fixtures/groww-mf-orders.csv', import.meta.url), 'utf8')), k = I.detectTableKind(rows); assert.equal(k.kind, 'trades');
  const p = I.ordersFromTable(rows, k.headerIdx, k.mapping); assert.equal(p.items.length, 5); assert.ok(p.funds); assert.equal(p.unread, 0);
  const s = emptyState(); s.holdings = [{ id: 'h', name: 'SBI Small Cap Fund Direct Growth', type: 'mutual_fund', assetClass: 'equity', units: 120.456, price: 200, txns: [] }]; G.addOrders(s, p.items, id);
  const v = G.gainsView(s, T); assert.equal(v.items[0].status, 'ok'); assert.equal(v.now.long, 3000); assert.equal(v.items[0].long, 60 * 100 + 40.456 * 50); assert.equal(v.items[0].short, 400); assert.equal(v.strangers.length, 0);
});
test("last year's folio statement adds purchases without undoing today's units", () => {
  const item = (o) => ({ item: { importKey: 'cas:X:1', name: 'F', type: 'mutual_fund', assetClass: 'equity', price: 40, value: 0, isin: 'X', folio: '1', txns: [], ...o }, selected: true, action: 'new' });
  const s = emptyState(); I.applyImport(s, [item({ units: 100, invested: 1500, navDate: '2026-12-20', opening: { date: '2026-04-01', units: 90 }, ledger: [{ date: '2026-06-05', type: 'in', amount: 200, units: 10 }] })], 'holdings', id);
  const h = s.holdings[0]; h.navDate = '2026-12-24';
  const upd = item({ units: 90, invested: 1300, navDate: '2026-03-31', opening: { date: '2025-04-01', units: 0 }, ledger: [{ date: '2025-05-05', type: 'in', amount: 1300, units: 90 }] }); upd.match = h; upd.action = 'update';
  I.applyImport(s, [upd], 'holdings', id);
  assert.equal(h.units, 100); assert.equal(h.invested, 1500); assert.equal(h.ledger.length, 2); assert.equal(h.opening.units, 0);
  assert.equal(G.historyOf(h, []).ok, true); assert.ok(Math.abs(G.gainsView(s, T).items[0].long - (90 * 40 - 1300)) < 0.01);
});
test('January to March: a reminder to use the limit, once dismissed it stays away', async () => {
  const { todoList } = await import('../js/tasks.js');
  const s = st(100, 400, [B('2024-01-01', 100, 100)]), ids = (d) => { return JSON.stringify(todoList(s, new Date(d), 99)); };
  assert.match(ids('2027-02-10T06:00:00'), /gap:gains/); assert.doesNotMatch(ids('2026-12-24T06:00:00'), /gap:gains/);
  s.audit = { ok: { 'gap:gains:2026-04-01': true } }; assert.doesNotMatch(ids('2027-02-10T06:00:00'), /gap:gains/);
});
