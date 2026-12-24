import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as pdfjs from '../vendor/pdfjs/pdf.min.mjs';
import { openPdf } from '../js/caspdf.js';
import { parseStatementPages, parseStatementRows, categorize } from '../js/statements.js';
import { parseCsv } from '../js/importers.js';

pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
const fx = (n) => new URL(`./fixtures/statements/${n}`, import.meta.url);
async function read(name, pw) {
  const w = console.warn, l = console.log; console.warn = console.log = () => {};
  try {
    const { pages } = await openPdf(pdfjs, new Uint8Array(fs.readFileSync(fx(name))), pw);
    return parseStatementPages(pages);
  } finally { console.warn = w; console.log = l; }
}

test('YONO bank statement PDF (password)', async () => {
  await assert.rejects(read('sbi-yono-statement.pdf'), (e) => e.code === 'PASSWORD_NEEDED');
  const r = await read('sbi-yono-statement.pdf', 'TEST1234');
  assert.equal(r.kind, 'bank');
  assert.equal(r.current.value, 165062);
  assert.equal(r.bank, 'SBI'); assert.equal(r.last4, '1234');
  const nov = r.months['2026-11'];
  assert.equal(nov.credits, 95000); assert.equal(nov.debits, 36640); assert.equal(nov.end, 83360);
  assert.deepEqual(nov.cats, { 'Food & dining': 640, Investments: 15000, 'Card payments': 18000, 'Cash withdrawals': 3000 });
  assert.ok(!/\d{1,2} Nov 2026/.test(r.txns[0].desc), 'value date kept out of the description');
});

test('Canara ai1 statement (newest first, two-line header)', async () => {
  const r = await read('canara-ai1-statement.pdf');
  assert.equal(r.kind, 'bank');
  assert.equal(r.current.value, 40550);
  assert.deepEqual(r.txns.map((t) => t.amount), [42000, -2000, 1000, -450], 'branch code is not an amount');
  assert.equal(r.months['2026-11'].end, 40000);
});

test('SBI Card bill', async () => {
  const r = await read('sbi-card-bill.pdf', '12345678');
  assert.equal(r.kind, 'card');
  assert.equal(r.summary.bill, 24310); assert.equal(r.summary.minDue, 1220);
  assert.equal(r.summary.dueDate, '2027-01-01'); assert.equal(r.summary.statementDate, '2026-12-12');
  assert.equal(r.summary.limit, 200000); assert.equal(r.last4, '5678');
  assert.equal(r.summary.spend, 6499 + 860 + 3200 + 649 + 13102); assert.equal(r.summary.paid, 18000);
});

test('EPF passbook', async () => {
  const r = await read('epf-passbook.pdf');
  assert.equal(r.kind, 'epf');
  assert.equal(r.summary.balance, 361650);
  assert.equal(Object.keys(r.months).length, 7);
});

test('EPF passbook of a finished year: interest is found, dated 31 March, and kept apart from contributions', async () => {
  const r = await read('epf-passbook-2025.pdf');
  assert.equal(r.kind, 'epf'); assert.equal(r.summary.balance, 320000); assert.equal(r.summary.interest, 30000); assert.equal(r.interestUpto, '2026-03-31');
  assert.deepEqual([r.months['2026-03'].added, r.months['2026-03'].interest, r.months['2026-03'].end, r.months['2025-05'].end], [16250, 30000, 320000, 257500]);
  assert.equal((await read('epf-passbook.pdf')).interestUpto, '2026-03-31');
});

test('NPS statement', async () => {
  const r = await read('nps-statement.pdf');
  assert.equal(r.kind, 'nps');
  assert.equal(r.summary.value, 231456.78); assert.equal(r.summary.contributions, 185000);
  assert.equal(r.summary.date, '2026-12-09');
  assert.deepEqual(Object.values(r.months).map((m) => m.added), [5000, 5000, 5000]);
});

test('SBI Life policy statement', async () => {
  const r = await read('sbi-life-statement.pdf');
  assert.equal(r.kind, 'insurance');
  assert.equal(r.summary.fundValue, 218450.25); assert.equal(r.summary.sumAssured, 1000000);
  assert.equal(r.summary.nextDue, '2026-12-28'); assert.equal(r.insurer, 'SBI Life');
  assert.deepEqual(r.premiums.map((p) => p.amount), [50000, 50000]);
});

test('YONO Excel export (tab-separated .xls)', () => {
  const rows = parseCsv(fs.readFileSync(fx('sbi-yono-statement.xls'), 'utf8'));
  const r = parseStatementRows(rows, 'sbi-yono-statement.xls');
  assert.equal(r.kind, 'bank');
  assert.ok(r.txns.length >= 3);
});

test('categories', () => {
  assert.equal(categorize('UPI/SWIGGY/xyz'), 'Food & dining');
  assert.equal(categorize('NEFT SALARY ACME', true), 'Income');
});

test('bank PDF whose headers are unknown still reads, direction from the running balance', async () => {
  const r = await read('odd-bank-statement.pdf', '43210150890');
  assert.equal(r.kind, 'bank'); assert.equal(r.how, 'lines');
  assert.deepEqual(r.txns.map((t) => t.amount), [95000, -640, -10000, 1200]);
  assert.match(r.txns[1].desc, /SWIGGY ORDER 8821 BANGALORE/, 'wrapped description joined');
  assert.equal(r.current.value, 110560);
  assert.equal(r.months['2026-11'].credits, 96200);
  assert.equal(r.consistency, 1);
});
test('existing layouts still use the table reader and stay consistent', async () => {
  const r = await read('sbi-yono-statement.pdf', 'TEST1234');
  assert.equal(r.consistency, 1);
  assert.equal(r.txns.length, 10);
});

test('NPS statement as Protean prints it: schemes, final value, contributions, charges', async () => {
  const r = await read('nps-protean.pdf');
  assert.equal(r.kind, 'nps'); assert.equal(r.tier, 'I'); assert.equal(r.verified, true); assert.deepEqual(r.warnings, []);
  assert.deepEqual(r.current, { value: 233945.74, date: '2026-12-09' }); assert.equal(r.summary.contributions, 185000);
  assert.deepEqual(r.schemes.map((x) => [x.name.match(/SCHEME ./)[0], x.cls, x.units]), [['SCHEME E', 'equity', 3012.4417], ['SCHEME C', 'debt', 700.1182], ['SCHEME G', 'debt', 655.9034]]);
  assert.deepEqual(r.contribs.map((c) => c.amount), [5000, 5000, 5000, 5000], 'two equal payments on one day both count');
  assert.equal(r.charges[0].amount, 88.5);
});
test('NPS CSV, with only the per-scheme ledger, and Tier II', () => {
  const csv = `NPS Transaction Statement for Tier II Account
PRAN,'110012345678
Investment Details- Scheme Wise Summary
Particulars,References,SBI PENSION FUND SCHEME E - TIER II,SBI PENSION FUND SCHEME G - TIER II
Scheme wise Value of your Holdings(Investments) (in Rs),E=U*N,5000.00,1200.00
Total Units,U,100.0000,40.0000
NAV as on 31-Mar-2026,N,50.0000,30.0000
Transaction Details
05-Mar-2026,By Voluntary Contributions,,3750.00,50.0000,75.0000,1250.00,31.2500,40.0000
31-Mar-2026,Closing Balance,,,,100.0000,,,40.0000`;
  const r = parseStatementRows(parseCsv(csv));
  assert.equal(r.tier, 'II'); assert.equal(r.current.value, 6200); assert.equal(r.current.date, '2026-03-31');
  assert.deepEqual(r.contribs.map((c) => c.amount), [5000]);
});
test('a bank statement that mentions a PRAN is still a bank statement', () => {
  const r = parseStatementRows([['Txn Date', 'Description', 'Debit', 'Credit', 'Balance'], ['1 Nov 2026', 'NPS TRUST PRAN 110012345678 TIER I', '5000.00', '', '20000.00'], ['2 Nov 2026', 'UPI', '100.00', '', '19900.00']]);
  assert.equal(r.kind, 'bank'); assert.equal(r.txns.length, 2);
});

test('SBI Life unit statement: funds, value, premiums and charges kept apart', async () => {
  const r = await read('sbi-life-units.pdf');
  assert.equal(r.kind, 'insurance'); assert.equal(r.policyNo, '1K234567890'); assert.equal(r.verified, true); assert.deepEqual(r.warnings, []);
  assert.deepEqual(r.current, { value: 136812.09, date: '2026-11-30' });
  assert.deepEqual(r.schemes.map((x) => [x.name, x.units, x.cls]), [['Equity Optimiser Fund', 2181.46582, 'equity'], ['Bond Optimiser Fund', 1787.78007, 'debt']]);
  assert.deepEqual(r.premiums, [{ date: '2026-06-28', amount: 48500 }], 'charges are not premiums');
  assert.equal(r.charges.length, 6);
});
test('SBI Life unit statement without a summary is an estimate to check', async () => {
  const r = await read('sbi-life-units-nosummary.pdf');
  assert.equal(r.estimated, true); assert.equal(r.verified, false); assert.equal(r.warnings.length, 1); assert.ok(r.sample.length);
  assert.equal(r.schemes[1].units, 1787.78007);
});
test('SBI Life premium certificate', async () => {
  const r = await read('sbi-life-certificate.pdf');
  assert.deepEqual(r.premiums.map((x) => x.amount), [25562.5, 25562.5]); assert.equal(r.summary.paidTotal, 51125); assert.equal(r.summary.paidToDate, null, 'one year is not everything ever paid'); assert.equal(r.summary.nextDue, ''); assert.equal(r.current, null);
});
// the real layout is unknown, so the reader must cope with others: columns are placed by hand here
const page = (rows) => [rows.map((r) => ({ chars: r.map(([x, t]) => ({ text: t, x0: x, x1: x + t.length * 4, h: 7 })) }))];
test('unit statement, other layouts: units before NAV, unsigned charges, serial numbers', () => {
  const r = parseStatementPages(page([
    [[10, 'SBI Life Insurance Co. Ltd.']], [[10, 'Unit Statement']], [[10, 'Policy No : 35012345678']],
    [[10, 'Sr'], [40, 'Description'], [200, 'Date'], [300, 'Units'], [380, 'NAV'], [460, 'Amount'], [540, 'Closing Units']],
    [[10, '1'], [40, 'Premium Received - Growth Fund'], [200, '05-Jun-2026'], [300, '500.0000'], [380, '40.0000'], [460, '20,000.00'], [540, '1,500.0000']],
    [[10, '2'], [40, 'Mortality Charge - Growth Fund'], [200, '01-Jul-2026'], [300, '1.0000'], [380, '41.0000'], [460, '41.00'], [540, '1,499.0000']],
    [[10, '3'], [40, 'Admin Charge - Growth Fund'], [200, '01-Aug-2026'], [300, '2.0000'], [380, '42.0000'], [460, '84.00'], [540, '1,497.0000']],
    [[10, 'Fund'], [200, 'NAV as on 30-Nov-2026'], [340, 'Units'], [460, 'Value']],
    [[10, 'Growth Fund'], [200, '45.0000'], [340, '1,497.0000'], [460, '67,365.00']],
  ]));
  assert.deepEqual([r.schemes[0].units, r.schemes[0].nav, r.current.value, r.current.date], [1497, 45, 67365, '2026-11-30']);
  assert.deepEqual(r.premiums, [{ date: '2026-06-05', amount: 20000 }]); assert.equal(r.charges.length, 2); assert.equal(r.verified, true);
});
test('unit statement with each figure beside its label', () => {
  const r = parseStatementPages(page([
    [[10, 'SBI Life Insurance Company Limited']], [[10, 'Policy Number'], [200, '1K234567890']], [[10, 'Pure Fund']],
    [[10, 'Closing balance (in units)'], [200, '2,725.56852']], [[10, 'Current NAV'], [200, '16.0500']], [[10, 'Fund Value as on 30/11/2026'], [200, '43,745.37']],
  ]));
  assert.equal(r.current.value, 43745.37); assert.equal(r.current.date, '2026-11-30'); assert.equal(r.schemes[0].units, 2725.56852); assert.equal(r.verified, true);
});
test('a bank statement with an SBI Life payment is still a bank statement', () => {
  const r = parseStatementPages(page([[[10, 'State Bank of India'], [200, 'Account Statement']], [[10, 'Date'], [100, 'Description'], [300, 'Debit'], [400, 'Credit'], [500, 'Balance']], [[10, '01 Nov 2026'], [100, 'SBI LIFE INSURANCE CO POLICY NO 1K2'], [300, '25,000.00'], [500, '75,000.00']], [[10, '02 Nov 2026'], [100, 'UPI TEA'], [300, '10.00'], [500, '74,990.00']]]));
  assert.equal(r.kind, 'bank');
});
test('SBI Mutual Fund folio statement: units, cost, value and purchases of every fund', async () => {
  const { parseFolio } = await import('../js/folio.js');
  const { planImport, applyImport } = await import('../js/importers.js');
  const { pages } = await openPdf(pdfjs, new Uint8Array(fs.readFileSync(fx('sbi-mf-folio.pdf'))));
  assert.equal(parseStatementPages(pages).kind, 'mf');
  const r = parseFolio(pages);
  assert.deepEqual(r.warnings, []); assert.equal(r.items.length, 3);
  assert.deepEqual(r.items.map((i) => i.invested), [8999.55, 4999.75, 4999.75]);
  assert.deepEqual(r.items.map((i) => i.isin), ['INF200KA1Q99', 'INF200K01TE8', 'INF200K01800']);
  for (const i of r.items) assert.ok(Math.abs(i.units * i.price - i.value) < 0.1, i.name);
  assert.equal(r.items[0].name, 'SBI Balanced Advantage Fund - Regular Growth');
  assert.ok(r.items.every((i) => i.opening && Math.abs(i.opening.units + i.ledger.reduce((a, c) => a + (c.type === 'in' ? c.units : -c.units), 0) - i.units) < 0.01), 'opening and purchases add up to the units held');
  assert.equal(r.items[0].ledger.length, 9); assert.ok(r.items[0].ledger.every((c) => c.amount === 500), 'stamp duty is part of what was paid, also across a page break');
  assert.equal(r.items[0].txns.length, 0, 'history that starts with old units gives no yearly return'); assert.equal(r.items[1].txns.length, 1);
  // the same fund in Groww, with other units, is other money
  const state = { holdings: [{ id: 'g', name: 'SBI Nifty Index Fund', type: 'mutual_fund', isin: 'INF200K01TE8', units: 900, importKey: 'table:x', txns: [] }], trades: [] };
  const go = () => { const plan = planImport(state, r, 'holdings'); plan.forEach((p) => { p.selected = true; }); return applyImport(state, plan, 'holdings', () => String(Math.random())); };
  assert.deepEqual(go(), { added: 3, updated: 0 }); assert.deepEqual(go(), { added: 0, updated: 3 });
  assert.equal(state.holdings[0].units, 900); assert.equal(state.holdings[1].ledger.length, 9);
});
test('LIC Statement of Product Value: fund, cover and all premiums paid', async () => {
  const { pages } = await openPdf(pdfjs, new Uint8Array(fs.readFileSync(fx('lic-product-value.pdf'))));
  const r = parseStatementPages(pages);
  assert.deepEqual([r.kind, r.insurer, r.policyNo, r.verified, r.warnings], ['insurance', 'LIC', '123456789', true, []]);
  assert.deepEqual(r.schemes, [{ name: 'Flexi Smart Growth', units: 4321.987, nav: 13.4567, value: 58159.68, cls: 'equity' }]);
  assert.deepEqual(r.current, { value: 58159.68, date: '2026-12-22' });
  assert.deepEqual([r.summary.sumAssured, r.summary.paidToDate], [600000, 60000]);
  assert.deepEqual(r.months, { '2026-12': { added: 0, end: 58159.68 } }, 'premiums since the start are not one month\'s money');
});
