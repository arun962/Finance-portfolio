import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { emptyState } from '../js/store.js';
import * as Rp from '../js/repair.js';
import { todoList, recordCount } from '../js/tasks.js';
import { backupKey, sealWith, openBackup } from '../js/vault.js';
let n = 0; const id = () => `n${++n}`;
const T = (acct, date, desc, amount, x = {}) => ({ id: id(), acct, date, desc, amount, src: 'stmt', cat: 'Other', ...x });
const bank = (i, x = {}) => ({ id: i, name: `SBI savings ••${i}`, account: 'SBI', last4: i, type: 'cash', value: 1, txns: [], ...x });

test('saved payments are sorted again, but never the ones you chose', () => {
  const s = emptyState(); s.holdings = [bank('1')];
  s.txns = [T('h:1', '2026-05-01', 'UPI/SWIGGY', -10), T('h:1', '2026-05-01', 'UPI/SWIGGY', -10, { sorted: true, cat: 'Health' }), T('h:1', '2026-05-01', 'UPI/SWIGGY', -10, { src: 'hand', cat: 'Gifts' }), T('h:1', '2026-05-01', 'E-TDR OPENED', -10), T('h:1', '2026-05-01', 'UPI/RAVI', -10, { cat: 'Health' })];
  assert.deepEqual(Rp.resort(s), { 'Food & dining': 1, Investments: 1 }); assert.deepEqual(s.txns.map((t) => t.cat), ['Food & dining', 'Health', 'Gifts', 'Investments', 'Health']); assert.deepEqual(Rp.resort(s), {});
});
test('of two accounts called SBI, only the one that does not write like SBI is asked about', () => {
  const s = emptyState(); s.holdings = [bank('1'), bank('2')];
  for (let i = 1; i < 10; i++) s.txns.push(T('h:1', `2026-05-0${i}`, 'TO TRANSFER-UPI/DR/1/X', -i), T('h:2', `2026-05-0${i}`, 'UPI/DR/1/SBI CARD', -i));
  assert.deepEqual(Rp.doubts(s).map((q) => [q.type, q.id]), [['bank', '2']]); Rp.setBank(s, '2', 'Canara Bank');
  assert.equal(s.holdings[1].name, 'Canara Bank savings ••2'); assert.equal(Rp.doubts(s).length, 0);
});
test('one account holding two banks can be split, with its months', () => {
  const s = emptyState(); s.holdings = [bank('1')]; s.ledger.months = { '2026-04': { 'h:1': { end: 100 } }, '2026-05': { 'h:1': { end: 777 } } };
  for (let i = 1; i < 10; i++) s.txns.push(T('h:1', `2026-04-0${i}`, 'WDL TFR UPI/DR/1', -i), T('h:1', `2026-05-0${i}`, 'UPI/DR/1/X', -i));
  assert.equal(Rp.doubts(s)[0].type, 'split'); assert.equal(Rp.splitAccount(s, '1', 'Canara Bank', () => 'c'), 9);
  assert.equal(s.holdings[1].value, 777); assert.deepEqual([s.ledger.months['2026-04']['h:1'].end, s.ledger.months['2026-05']['h:c'].end], [100, 777]); assert.equal(Rp.doubts(s).length, 0);
});
test('the key kept for backups can lock but not open', async () => {
  const k = await backupKey('long password'), f = JSON.parse(await sealWith(k, '{"a":1}'));
  assert.deepEqual(k.key.usages, ['encrypt']); assert.equal(k.key.extractable, false);
  assert.equal(await openBackup('long password', f), '{"a":1}'); assert.equal(await openBackup('other password', f), null);
});
test('a backup is asked for as soon as new data has been added', () => {
  const s = emptyState(); s.holdings = [bank('1')]; for (let i = 1; i < 5; i++) s.txns.push(T('h:1', '2026-05-01', 'X', -i));
  const has = () => todoList(s, new Date(2026, 5, 10)).some((t) => t.id === 'backup');
  s.settings.lastBackup = '2026-06-08'; s.settings.backupSize = recordCount(s); assert.equal(has(), false); s.txns.push(T('h:1', '2026-05-02', 'Y', -1)); assert.equal(has(), true);
});
test('the version shown is the version installed, and every module is available offline', () => {
  const sw = readFileSync('sw.js', 'utf8'), app = readFileSync('js/app.js', 'utf8');
  assert.equal(sw.match(/wealth-os-v(\d+)/)[1], app.match(/const VERSION = '(\d+)'/)[1]);
  for (const [, f] of app.matchAll(/from '\.\/(\w+\.js)'/g)) assert.ok(sw.includes(`'js/${f}'`), f);
});
