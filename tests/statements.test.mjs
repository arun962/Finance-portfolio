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
