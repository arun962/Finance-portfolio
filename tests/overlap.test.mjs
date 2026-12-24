import test from 'node:test';
import assert from 'node:assert/strict';
import { addStatementTxns, addLoose } from '../js/money.js';
import { mergeRows, refreshAdded, applyStatement } from '../js/ledger.js';
let n = 0; const uid = () => `t${++n}`, T = (d, desc, amount) => ({ date: `2026-11-${d}`, desc, amount });
const full = [T('01', 'TEA', -50), T('01', 'TEA', -50), T('15', 'B', -100), T('15', 'C', -200), T('20', 'D', -300)];
const run = (...lists) => { const s = { txns: [], holdings: [], cards: [], catRules: {} }; for (const l of lists) addStatementTxns(s, 'h:b', l, uid); return [s.txns.length, s.txns.reduce((a, t) => a + t.amount, 0)]; };
test('repeated and overlapping statements add nothing twice and lose nothing', () => {
  for (const [name, ...lists] of [
    ['once', full], ['same file twice', full, full], ['meeting on a shared day', full.slice(0, 3), full.slice(3)], ['the same, newer first', full.slice(3), full.slice(0, 3)],
    ['part inside the whole', full.slice(0, 3), full], ['older copy added later', full, full.slice(0, 3)], ['a middle piece again', full, full.slice(2, 4)],
    ['shared day under other wording', full, [T('15', 'UPI B', -100), T('15', 'UPI C', -200), T('20', 'D', -300)]]]) assert.deepEqual(run(...lists), [5, -700], name);
});
test('an SMS and the statement line for it are one payment, in either order', () => {
  const sms = [{ ...T('15', 'sms b', -100), acct: 'h:b', src: 'sms' }];
  const s = { txns: [], holdings: [], cards: [], catRules: {} }; addLoose(s, sms, uid); addLoose(s, sms, uid); addStatementTxns(s, 'h:b', full, uid); addLoose(s, sms, uid);
  assert.equal(s.txns.length, 5);
});
test('contribution history joins on a shared day, and a part-month statement cannot lower the month', () => {
  const c = (d, amount, type = 'in') => ({ date: `2026-11-${d}`, amount, type }), sum = (l) => l.reduce((a, x) => a + x.amount, 0);
  const a = [c('01', 500), c('10', 500), c('10', 500)], b = [c('10', 700), c('25', 500)];
  assert.equal(sum(mergeRows(mergeRows([], a), b)), 2700); assert.equal(sum(mergeRows(a, a)), 1500);
  const s = { holdings: [] }; applyStatement(s, 'h:n', { kind: 'nps', months: { '2026-11': { added: 1500 } } }); applyStatement(s, 'h:n', { kind: 'nps', months: { '2026-11': { added: 1200 } } });
  refreshAdded(s, 'h:n', mergeRows(a, b), ['2026-11']); assert.equal(s.ledger.months['2026-11']['h:n'].added, 2700);
  refreshAdded(s, 'h:n', [{ ...c('10', 60000), what: 'Premium' }, { ...c('10', 57300), what: 'Premium invested, after charges' }], ['2026-11']); assert.equal(s.ledger.months['2026-11']['h:n'].added, 60000);
});
