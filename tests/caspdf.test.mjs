import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as pdfjs from '../vendor/pdfjs/pdf.min.mjs';
import { readCasPdf, transactionType } from '../js/caspdf.js';
import { parseCasparser } from '../js/importers.js';

pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
const fx = (n) => new URL(`./fixtures/${n}`, import.meta.url);
const silence = () => { const w = console.warn, l = console.log; console.warn = console.log = () => {}; return () => { console.warn = w; console.log = l; }; };
async function read(name, pw = 'ABCDE1234F') {
  const restore = silence();
  try { return await readCasPdf(pdfjs, new Uint8Array(fs.readFileSync(fx(name))), pw ?? undefined); } finally { restore(); }
}
const n = (x) => (x == null ? null : Number(x));

for (const kind of ['cams', 'kfin']) {
  test(`${kind} detailed CAS PDF matches casparser output`, async () => {
    const got = await read(`cas-${kind}-detailed.pdf`);
    const want = JSON.parse(fs.readFileSync(fx(`cas-${kind}-detailed.casparser.json`), 'utf8'));
    assert.equal(got.file_type, want.file_type);
    assert.deepEqual(got.statement_period, want.statement_period);
    assert.deepEqual(got.parse_warnings, []);
    assert.equal(got.folios.length, want.folios.length);
    got.folios.forEach((f, i) => {
      const w = want.folios[i];
      assert.equal(f.folio, w.folio); assert.equal(f.amc, w.amc); assert.equal(f.name, w.name);
      assert.equal(f.PAN, '', 'PAN must not be kept');
      assert.equal(f.schemes.length, w.schemes.length);
      f.schemes.forEach((s, j) => {
        const ws = w.schemes[j];
        for (const k of ['scheme', 'isin', 'rta', 'rta_code', 'advisor']) assert.equal(s[k], ws[k], `${ws.scheme} ${k}`);
        assert.deepEqual(s.nominees, ws.nominees);
        for (const k of ['open', 'close', 'close_calculated']) assert.equal(n(s[k]), n(ws[k]), k);
        for (const k of ['nav', 'cost', 'value']) assert.equal(n(s.valuation[k]), n(ws.valuation[k]), `valuation.${k}`);
        assert.equal(s.valuation.date, ws.valuation.date);
        assert.equal(s.transactions.length, ws.transactions.length);
        s.transactions.forEach((t, k) => {
          const wt = ws.transactions[k];
          assert.equal(t.date, wt.date); assert.equal(t.description, wt.description); assert.equal(t.type, wt.type);
          for (const key of ['amount', 'units', 'balance']) assert.equal(n(t[key]), n(wt[key]), `${wt.description} ${key}`);
          if (wt.nav != null) assert.ok(Math.abs(n(t.nav) - n(wt.nav)) < 1e-3);
        });
      });
    });
    // and it flows into the importer
    const plan = parseCasparser(got);
    assert.equal(plan.items.length, 2);
  });
}

test('wrong or missing password gives a clear error', async () => {
  await assert.rejects(read('cas-cams-detailed.pdf', 'WRONG'), (e) => e.code === 'PASSWORD_WRONG');
  await assert.rejects(read('cas-cams-detailed.pdf', null), (e) => e.code === 'PASSWORD_NEEDED');
});

test('transaction classification follows casparser', () => {
  assert.equal(transactionType('SIP Purchase - Instalment 3/12', 10)[0], 'PURCHASE_SIP');
  assert.equal(transactionType('Switch Out - To Liquid Fund', -5)[0], 'SWITCH_OUT');
  assert.equal(transactionType('*** STT Paid ***', null)[0], 'STT_TAX');
  assert.equal(transactionType('Purchase Reversal - payment not received', -5)[0], 'REVERSAL');
  assert.deepEqual(transactionType('IDCW Paid @ Rs.1.20 per unit', null), ['DIVIDEND_PAYOUT', '1.20']);
});
