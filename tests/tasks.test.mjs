import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyState } from '../js/store.js';
import { todoList, manualItems, setupProgress, statementAges, ACCOUNTS } from '../js/tasks.js';

const NOW = new Date(2026, 11, 15); // 15 Dec 2026

test('a brand-new user is pointed at guided setup', () => {
  const t = todoList(emptyState(), NOW);
  assert.equal(t[0].action, 'setup');
});

test('overdue SIP comes first, with a one-tap action', () => {
  const s = emptyState();
  s.holdings.push({ id: 'h1', name: 'Fund', type: 'mutual_fund', units: 10, price: 100, invested: 900, txns: [] });
  s.sips.push({ id: 's1', name: 'Nifty SIP', amount: 5000, day: 10, active: true, lastPaid: '2026-11' });
  s.profile.monthlyIncome = 100000; s.profile.monthlyExpenses = 50000;
  const t = todoList(s, NOW);
  assert.equal(t[0].action, 'sip-paid');
  assert.equal(t[0].ref, 's1');
  assert.equal(t[0].level, 'critical');
});

test('manual balances: stale ones are flagged and listed first; imported and priced ones are left out', () => {
  const s = emptyState();
  s.holdings.push(
    { id: 'e', name: 'EPF', type: 'epf', value: 500000, updatedAt: '2026-06-01', txns: [] },
    { id: 'c', name: 'SBI Savings', type: 'cash', value: 80000, updatedAt: '2026-12-10', txns: [] },
    { id: 'm', name: 'Fund', type: 'mutual_fund', units: 10, price: 50, txns: [] },
    { id: 'i', name: 'Imported', type: 'stock', value: 0, importKey: 'demat:INE:1', txns: [] },
    { id: 't', name: 'Term plan', type: 'insurance', policyKind: 'term', value: 0, txns: [] },
  );
  s.cards.push({ id: 'k', name: 'SBI Card 1', outstanding: 12000 });
  const m = manualItems(s, NOW);
  assert.deepEqual(m.map((x) => x.id), ['k', 'e', 'c']);
  assert.equal(m.find((x) => x.id === 'e').stale, true);
  assert.equal(m.find((x) => x.id === 'c').stale, false);
  const t = todoList(s, NOW, 20);
  assert.ok(t.some((x) => x.id === 'update:balances' && /2 balances/.test(x.title)));
});

test('setup progress follows what you said you have', () => {
  const s = emptyState();
  s.setup.have = ['mf', 'epf', 'cards'];
  s.holdings.push({ id: 'e', name: 'EPF', type: 'epf', value: 1, txns: [] });
  const p = setupProgress(s);
  assert.equal(p.total, 3); assert.equal(p.done, 1); assert.equal(p.next.id, 'mf');
  s.setup.skipped = ['mf'];
  assert.equal(setupProgress(s).next.id, 'cards');
  assert.ok(ACCOUNTS.every((a) => a.id && a.label && a.how && typeof a.has === 'function'));
});

test('old statements prompt a refresh', () => {
  const s = emptyState();
  s.holdings.push({ id: 'f', name: 'Fund', type: 'mutual_fund', units: 1, price: 1, importKey: 'cas:INF:1', lastImported: '2026-10-01', txns: [] });
  assert.equal(statementAges(s, NOW).mfDays, 75);
  assert.ok(todoList(s, NOW, 20).some((x) => x.id === 'stmt:mf'));
});

test('someone who imported first is invited to add the rest', () => {
  const s = emptyState();
  s.holdings.push({ id: 'g', name: 'TCS', type: 'stock', units: 5, price: 4000, invested: 18000, txns: [] });
  assert.ok(todoList(s, NOW, 20).some((x) => x.id === 'setup:pick'));
  s.setup.have = ['stocks'];
  assert.ok(!todoList(s, NOW, 20).some((x) => x.id.startsWith('setup:')));
});
