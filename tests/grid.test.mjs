import test from 'node:test';
import assert from 'node:assert/strict';
import { unitTable, isZero, inkBox, ruledRows } from '../js/grid.js';
import { dateIn, parseStatementPages } from '../js/statements.js';
import { linesFromWords } from '../js/ocr.js';
const xs = [0, 40, 60, 100, 130, 160, 190, 220];
const row = (...t) => ({ cells: t.map((text, i) => ({ x0: xs[i], x1: xs[i + 1] ?? 250, text, ink: !!text })) });
const names = { cells: [{ x0: 100, x1: 159, text: 'Equity Fund', ink: true }, { x0: 160, x1: 219, text: 'Bond Fund', ink: true }] };
const table = (f = (r) => r) => f([names, row('', '', '', 'NAV', 'UNITS', 'WAV', 'UNITS').cells && { cells: row('', '', '', 'NAV', 'UNITS', 'WAV', 'UNITS').cells.map((c, i) => ({ ...c, x0: [0, 40, 60, 100, 130, 160, 190][i], x1: [40, 60, 100, 130, 160, 190, 220][i] })) },
  row('14/06/2026', 'OP', '0', '50.0000', '100.00000', '20.0000', '0'), row('15/06/2026', 'RP', '5000.00', '50.0000', '100.00000', '20.0000', '0'), row('15/07/2026', 'PR', '-102.00', '51.0000', '-2.00000', '20.1000', '0')]);
test('units left come from the opening balance and every later row', () => {
  const t = unitTable(table(), dateIn);
  assert.deepEqual(t.funds, [{ name: 'Equity Fund', units: 198, nav: 51, value: 10098 }]);
  assert.deepEqual([t.unread, t.opened, t.badFunds, t.date], [0, true, [], '2026-07-15']);
});
test('one misread digit, a lost row or a doubtful opening balance shows no value at all', () => {
  const page = (rows) => { const l = linesFromWords([['SBI', 0], ['Life', 30], ['Transaction', 60], ['Unit', 120], ['Statement', 150], ['Policy', 200], ['No', 240]].map(([text, x]) => ({ text, bbox: { x0: x, x1: x + 20, y0: 0, y1: 10 } })), 1); l.table = rows; return [{ lines: l }]; };
  assert.equal(parseStatementPages(page(table())).summary.fundValue, 10098);
  const cases = [(r) => { r[3].cells[4].text = '700.00000'; return r; }, (r) => { r[3].cells[0].text = ''; return r; }, (r) => { r[2].cells[4].doubt = true; return r; }, (r) => { r[4].cells[2].text = ''; return r; }, (r) => { r[2].cells[1].text = ''; return r; }];
  for (const f of cases) { const p = parseStatementPages(page(table(f))); assert.equal(p.summary.fundValue, null, f.toString()); assert.equal(p.verified, false); assert.match(p.warnings.join(' '), /no fund value is shown/); }
});
test('ruling and lone zeros are recognised from pixels', () => {
  const W = 400, H = 60, img = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4).fill(255) }, dot = (x, y) => { for (let k = 0; k < 3; k++) img.data[(y * W + x) * 4 + k] = 0; };
  for (const y of [5, 30, 55]) for (let x = 0; x < W; x++) dot(x, y);
  for (let x = 0; x < W; x += 49) for (let y = 5; y <= 55; y++) dot(x, y);
  assert.deepEqual(ruledRows(img).map((r) => r.cells.length), [8, 8]);
  const z = { width: 10, height: 14, data: new Uint8ClampedArray(560).fill(255) }, d = (x, y) => { for (let k = 0; k < 3; k++) z.data[(y * 10 + x) * 4 + k] = 0; };
  for (let y = 2; y < 12; y++) { d(1, y); d(8, y); } for (let x = 2; x < 8; x++) { d(x, 1); d(x, 12); }
  assert.equal(isZero(z, inkBox(z)), true); for (let x = 2; x < 8; x++) d(x, 6); assert.equal(isZero(z, inkBox(z)), false);
});
test('the closing table gives the value; a Charges column and two decimals are understood', () => {
  const X = [0, 30, 60, 80, 100, 130, 160, 190, 220], r = (...t) => ({ cells: t.map((text, i) => ({ x0: X[i], x1: X[i + 1], text, ink: !!text })) });
  const fund = { cells: [...r('Date', 'Type', 'Amount', 'Charges').cells, { x0: 100, x1: 160, text: 'SBI Life Midcap Fund', ink: true }, { x0: 160, x1: 220, text: 'SBI Life Bond Fund', ink: true }] };
  const end = (a, b, c) => ({ cells: [[0, 50, a], [50, 100, b], [100, 160, c], [160, 220, '100']].map(([x0, x1, text]) => ({ x0, x1, text, ink: true })) });
  const make = (a, b, c) => unitTable([fund, r('', '', '', '', 'NAV', 'UNITS', 'NAV', 'UNITS'), r('14/06/2026', 'OP', '11504455', '0', '47.63', '2415.38', '20.1', '0'), r('15/06/2026', 'RP', '60000', '2700', '47.82', '1198.24', '0', '0'), r('15/07/2026', 'PR', '0', '221.36', '48.58', '-4.56', '20.2', '0'),
    { cells: [{ x0: 0, x1: 100, text: 'Investment value', ink: true }, { x0: 100, x1: 220, text: 'SBI Life Midcap Fund', ink: true }] }, end(a, b, c)], dateIn);
  const t = make('177303.37334', '49.1273', '3609.06');
  assert.deepEqual([t.closing, t.loose, t.unread], [[{ name: 'SBI Life Midcap Fund', units: 3609.06, nav: 49.1273, value: 177303.37 }], false, 0]);
  const l = make('177303.37334', '491', '3609.06'); assert.deepEqual([l.closing[0].value, l.loose], [177303.37, true]);
  assert.deepEqual(make('777303.37334', '49.1273', '3609.06').closing, [], 'a misread value is not shown');
});
test('Smart Care statement picture is offered to the reader as one policy', async () => {
  const cell = (x0, x1, text) => ({ x0, x1, text, ink: true }), l = linesFromWords([{ text: 'Statement', bbox: { x0: 0, x1: 40, y0: 0, y1: 10 } }], 1);
  l.table = [{ cells: [cell(0, 400, 'POLICY DETAILS Policy No : 1K999912345 Risk Date : 15/06/2024 FUP : 15/06/2027 Maturity Date : 15/06/2044'), cell(400, 800, 'PLAN DETAILS Plan Name : SBI Life - Sample Premium Frequency : Annually Premium Amount : 60000.00')] }];
  const p = parseStatementPages([{ lines: l }]);
  assert.deepEqual([p.kind, p.insurer, p.policyNo, p.summary.nextDue, p.summary.paidToDate, p.summary.premium], ['insurance', 'SBI Life', '1K999912345', '2027-06-15', 180000, 60000]);
});
