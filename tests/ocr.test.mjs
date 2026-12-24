import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { cleanWord, linesFromWords } from '../js/ocr.js';
test('misread figures are repaired, dates and words left alone', () => {
  for (const [a, b] of [['96,439,55', '96,439.55'], ['1,O0,l00.00', '1,00,100.00'], ['|42.1034', '42.1034'], ['01/04/2026', '01/04/2026'], ['01.04.2026', '01.04.2026'], ['SOIL', 'SOIL'], ['1,36,812', '1,36,812'], ['12,345', '12,345']]) assert.equal(cleanWord(a), b);
});
test('words on one row become one line', () => {
  const w = (text, x0, y0) => ({ text, bbox: { x0, x1: x0 + 40, y0, y1: y0 + 20 } });
  const l = linesFromWords([w('NAV', 500, 101), w('Units', 100, 98), w('45.0', 502, 140), w('10.5', 100, 141)], 2);
  assert.deepEqual(l.map((x) => x.chars.length), [2, 2]);
});
test('the recognition engine is loaded only from this site', () => {
  const s = fs.readFileSync(new URL('../js/ocr.js', import.meta.url), 'utf8');
  for (const k of ['workerPath: at(', 'corePath: at(', 'langPath: at(', 'workerBlobURL: false']) assert.ok(s.includes(k), k);
});
test('a lost decimal point is put back only when the arithmetic proves it', async () => {
  const { mend } = await import('../js/ocr.js');
  const t = (...a) => mend(a.map((text, i) => ({ text, x0: i * 50, x1: i * 50 + 40 }))).map((w) => w.text);
  assert.deepEqual(t('Bond', '1787.78007', '225825', '40,372.54'), ['Bond', '1787.78007', '22.5825', '40,372.54']);
  assert.deepEqual(t('1787.78007', '22', '5825', '40,372.54'), ['1787.78007', '22.5825', '40,372.54']);
  assert.deepEqual(t('1787.78007', '225925', '40,372.54'), ['1787.78007', '225925', '40,372.54']);
});
test('a fund row that cannot be read is named, never silently left out', async () => {
  const { parseInsurance } = await import('../js/statements.js');
  const line = (...c) => ({ chars: c.map(([x, text]) => ({ text, x0: x, x1: x + text.length * 4, h: 7 })) });
  const doc = (bond, total) => [[line([30, 'SBI Life Insurance Company']), line([30, 'Fund Name'], [200, 'Units'], [300, 'NAV'], [400, 'Fund Value']), line([30, 'Equity Fund'], [200, '2181.46582'], [300, '44.2086'], [400, '96,439.55']), line(...bond), line([30, 'Total'], ...total)]];
  const bad = [[30, 'Bond Fund'], [200, '1787.78007'], [400, '40,372.54']];
  const a = parseInsurance(doc(bad, [[400, '1,36,812.09']])), b = parseInsurance(doc(bad, []));
  assert.deepEqual([a.unread, a.verified, a.summary.fundValue], [['Bond Fund'], false, 136812.09]);
  assert.deepEqual([b.unread, b.verified], [['Bond Fund'], false]);
});
