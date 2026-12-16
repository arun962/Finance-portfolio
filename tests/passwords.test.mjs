import test from 'node:test';
import assert from 'node:assert/strict';
import { candidatePasswords, parseDob } from '../js/passwords.js';

test('dob parsing', () => {
  assert.deepEqual(parseDob('15/08/1990'), { dd: '15', mm: '08', yyyy: '1990', yy: '90' });
  assert.deepEqual(parseDob('1990-08-15'), { dd: '15', mm: '08', yyyy: '1990', yy: '90' });
  assert.equal(parseDob('abc'), null);
});
test('candidates cover the reported SBI, YONO and Canara formats', () => {
  const c = candidatePasswords({ dob: '15081990', mobile: '+91 98765 43210', account: '00000031234561234', cif: '123456789', name: 'Arun Kumar', cardLast4: '5678' });
  for (const want of ['43210150890', '1508@3210', '15081990', '123456789', '00000031234561234', 'arun1508', '15085678']) assert.ok(c.includes(want), want);
  assert.equal(new Set(c).size, c.length);
  assert.ok(c.length <= 60);
});
test('nothing known gives nothing to try', () => { assert.deepEqual(candidatePasswords({}), []); });
