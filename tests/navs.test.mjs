import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseAmfi, navIndex, applyNavs, searchFunds } from '../js/navs.js';
const TXT = `Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Net Asset Value;Date

Open Ended Schemes(Equity Scheme - Small Cap Fund)

SBI Mutual Fund

125497;INF200K01T51;-;SBI Small Cap Fund - Direct Plan - Growth;198.1234;22-Dec-2026
125494;INF200K01T44;-;SBI Small Cap Fund - Regular Plan - Growth;175.5;22-Dec-2026
100001;-;-;Dead Fund;10;22-Dec-2019
100002;-;-;No Price Fund;N.A.;22-Dec-2026`;
test('prices are matched by code, ISIN or exact name, never by a near name', () => {
  const ix = navIndex(parseAmfi(TXT));
  assert.equal(ix.funds.length, 2);
  const h = (o) => ({ type: 'mutual_fund', units: 10, price: 100, ...o });
  const s = { holdings: [h({ isin: 'INF200K01T51', name: 'x' }), h({ name: 'SBI Small Cap Fund Direct Growth' }), h({ name: 'SBI Small Cap' }), h({ schemeCode: '125494', navDate: '2026-12-23' }), { type: 'stock', units: 1, price: 5, name: 'SBI' }] };
  assert.deepEqual(applyNavs(s, ix), { updated: 2, unmatched: 1 });
  assert.deepEqual(s.holdings.map((x) => x.price), [198.1234, 198.1234, 100, 100, 5]);
  assert.equal(searchFunds(ix, 'small direct').length, 1);
});
test('the app cannot contact any other site', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /default-src 'none'/); assert.match(html, /connect-src 'self';/);
  for (const f of ['app', 'store', 'statements', 'importers', 'navs', 'caspdf', 'money', 'audit', 'ledger']) {
    const src = readFileSync(new URL(`../js/${f}.js`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /fetch\(\s*[`'"]https?:|sendBeacon|XMLHttpRequest|WebSocket/, f);
  }
});
test('AMFI layout with separate Plan and Option columns', () => {
  const ix = navIndex(parseAmfi(`Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Plan;Option;Net Asset Value;Date
125497;INF200K01T51;-;SBI Small Cap Fund;Direct Plan;Growth Option;198.1;23-Dec-2026
125494;INF200K01T44;-;SBI Small Cap Fund;Regular Plan;Growth Option;175.5;23-Dec-2026`));
  assert.deepEqual(ix.funds[0], ['125497', 'SBI Small Cap Fund - Direct Plan - Growth Option', 198.1, '2026-12-23', 'INF200K01T51', '']);
  assert.equal(ix.find({ name: 'SBI Small Cap Fund Direct Growth' })[0], '125497');
  assert.equal(ix.find({ name: 'SBI Small Cap Fund' }), null, 'plan unknown: no guess');
});
