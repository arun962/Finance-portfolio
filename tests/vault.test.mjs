import test from 'node:test';
import assert from 'node:assert/strict';
let quota = Infinity;
const m = new Map();
globalThis.localStorage = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { if (String(v).length > quota) throw new Error('QuotaExceededError'); m.set(k, String(v)); }, removeItem: (k) => m.delete(k) };
const fresh = () => import(`../js/vault.js?${Math.random()}`); // a new module = the app reopened
const all = () => [...m.values()].join(' ');
const PIN = '482913';

test('locking hides everything, survives reopening, and turning it off restores it', async () => {
  m.clear();
  let V = await fresh();
  V.writeState('{"salary":95000,"n":"₹ é"}'); V.writePasswords(['BANKPW']);
  await V.protect(PIN);
  assert.doesNotMatch(all(), /salary|95000|BANKPW/);
  assert.equal(m.size, 1);
  V.writeState('{"salary":1}'); V.writeState('{"salary":96000}'); await V.flush();
  assert.doesNotMatch(all(), /salary/);
  V = await fresh();
  assert.throws(() => V.writeState('{}'), /locked/, 'a locked app can never overwrite the vault');
  assert.equal(await V.unlock('482914'), false);
  assert.equal(await V.unlock(PIN), true);
  assert.equal(V.readState(), '{"salary":96000}'); assert.deepEqual(V.readPasswords(), ['BANKPW']);
  await V.protect('739105');
  V = await fresh();
  assert.equal(await V.unlock(PIN), false, 'old PIN no longer works'); assert.equal(await V.unlock('739105'), true);
  await V.unprotect();
  assert.equal(V.exists(), false); assert.equal((await fresh()).readState(), '{"salary":96000}');
});
test('if the locked copy cannot be stored, the readable one stays', async () => {
  m.clear(); const V = await fresh();
  V.writeState('{"a":1}'); quota = 50;
  await assert.rejects(V.protect(PIN)); quota = Infinity;
  assert.equal(V.exists(), false); assert.equal(V.readState(), '{"a":1}');
});
test('another tab left open cannot write readable data over a lock', async () => {
  m.clear(); const a = await fresh(), b = await fresh();
  a.writeState('{"a":1}'); await a.protect(PIN);
  assert.throws(() => b.writeState('{"b":1}'), /locked/);
  assert.equal(m.size, 1);
});
test('easy PINs are refused', async () => {
  const V = await fresh();
  for (const p of ['12345', '111111', '123456', '987654']) assert.ok(V.weakPin(p), p);
  assert.equal(V.weakPin(PIN), '');
});
