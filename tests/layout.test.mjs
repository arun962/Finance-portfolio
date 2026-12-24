import test from 'node:test';
import assert from 'node:assert/strict';
import { disguise } from '../js/layout.js';
const page = (rows) => [rows.map((r) => ({ chars: r.map(([x, t]) => ({ text: t, x0: x, x1: x + t.length * 4, h: 7 })) }))];
test('a disguised layout keeps headings and positions, and no personal detail', () => {
  const t = disguise(page([
    [[10, 'Shri Ramesh Kumar Iyer, 14 Gandhi Street, Chennai 600017']], [[10, 'PAN'], [80, 'ABCDE1234F'], [200, 'ramesh.iyer@example.com']], [[10, 'राम कुमार']],
    [[10, 'Folio No'], [100, 'Scheme Name'], [300, 'Units'], [400, 'NAV'], [500, 'Current Value (Rs.)']],
    [[10, '12345678'], [100, 'SBI Bluechip Fund - Direct Plan'], [300, '1,234.567'], [400, '87.65'], [500, '1,08,209.80']],
  ]));
  assert.doesNotMatch(t, /ramesh|iyer|gandhi|chennai|example|ABCDE|राम|कुमार|[1-8](?=[^:\d]*\d*\.)/i);
  assert.equal(t.replace(/(^|\| )\d+:/gm, '').replace(/page \d/g, '').match(/[0-8]/), null, 'no real digit outside positions');
  assert.match(t, /10:Folio No \| 100:Scheme Name \| 300:Units \| 400:NAV \| 500:Current Value \(Rs\.\)/);
  assert.match(t, /300:9,999\.999 \| 400:99\.99 \| 500:9,99,999\.99/);
});
