// The PIN lock. With a PIN set, everything the app stores (records and remembered statement passwords) is kept
// as one AES-256-GCM block. The key is derived from the PIN and lives only in memory while the app is open.
const VAULT = 'wealth-os:vault', PLAIN = 'wealth-os:v1', PW = 'wealth-os:pw';
const ITERATIONS = 600000; // PBKDF2-SHA-256: makes every PIN guess slow
const b64 = (buf) => { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

let key = null, head = null, mem = null; // mem: {state: JSON string, pw: [..]}
let running = null, dirty = false, onError = () => {};

async function derive(pin, salt, iter, uses = ['encrypt', 'decrypt']) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, uses);
}
async function seal(k, h, data) {
  const iv = crypto.getRandomValues(new Uint8Array(12)); // fresh for every save
  const body = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, new TextEncoder().encode(JSON.stringify(data)));
  return JSON.stringify({ ...h, iv: b64(iv), body: b64(body) });
}
async function open(k, v) {
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(v.iv) }, k, unb64(v.body))));
}
const stored = () => JSON.parse(localStorage.getItem(VAULT));

export const exists = () => localStorage.getItem(VAULT) != null;
export const isOpen = () => !!key;
export const whenFails = (fn) => { onError = fn; };
export const isNumeric = () => (exists() ? stored().numeric !== false : true);

/** Right PIN? With `load`, also opens the vault. A wrong PIN fails decryption, so nothing about it is stored. */
export async function unlock(pin, load = true) {
  const v = stored(), k = await derive(pin, unb64(v.salt), v.iter);
  let data;
  try { data = await open(k, v); } catch { return false; }
  if (load) { key = k; head = { v: v.v, iter: v.iter, salt: v.salt, numeric: v.numeric }; mem = data; }
  return true;
}

/** Lock with a new PIN. The readable copy is removed only after the sealed one has been read back and opened. */
export async function protect(pin) {
  await flush();
  const data = mem || { state: localStorage.getItem(PLAIN) || '', pw: JSON.parse(localStorage.getItem(PW) || '[]') };
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const h = { v: 1, iter: ITERATIONS, salt: b64(salt), numeric: /^\d+$/.test(pin) };
  const text = await seal(await derive(pin, salt, ITERATIONS), h, data);
  const check = await open(await derive(pin, salt, ITERATIONS), JSON.parse(text));
  if (JSON.stringify(check) !== JSON.stringify(data)) throw new Error('The locked copy did not match, so nothing was changed.');
  const before = localStorage.getItem(VAULT);
  localStorage.setItem(VAULT, text); // throws when storage is full: the old copy is still there
  if (localStorage.getItem(VAULT) !== text) { if (before) localStorage.setItem(VAULT, before); else localStorage.removeItem(VAULT); throw new Error('The locked copy could not be stored, so nothing was changed.'); }
  if (!mem && (localStorage.getItem(PLAIN) || '') !== data.state) { localStorage.removeItem(VAULT); throw new Error('Your data changed while locking. Please try again.'); }
  localStorage.removeItem(PLAIN); localStorage.removeItem(PW);
  key = await derive(pin, salt, ITERATIONS); head = h; mem = data;
}

/** Turn the lock off: put the readable copy back first, then drop the sealed one. */
export async function unprotect() {
  await flush();
  localStorage.setItem(PLAIN, mem.state); localStorage.setItem(PW, JSON.stringify(mem.pw));
  localStorage.removeItem(VAULT);
  key = head = mem = null;
}

export function erase() { dirty = false; key = head = mem = null; for (const k of [VAULT, PLAIN, PW]) localStorage.removeItem(k); try { indexedDB.deleteDatabase('wealth-os-backup'); } catch { /* not there */ } } // the last part lets go of the Drive file, so an empty app can't overwrite it

async function write() {
  while (dirty) {
    dirty = false;
    const k = key, h = head;
    if (!k) return;
    const text = await seal(k, h, mem);
    if (key !== k) return; // locked with another PIN, unlocked or erased meanwhile
    if (!exists() || stored().salt !== h.salt) throw new Error('The lock was changed in another tab. Close this one and open the app again.');
    localStorage.setItem(VAULT, text);
  }
}
function touch() {
  dirty = true;
  if (!running) running = write().catch((e) => { dirty = false; onError(e); }).finally(() => { running = null; if (dirty) touch(); });
}
/** Resolves when everything saved so far is on disk. */
export async function flush() { while (running) await running; }

// ---------- what the rest of the app uses; the same calls with or without a PIN ----------
const guard = () => { if (exists() && !key) throw new Error('The app is locked.'); if (key && !exists()) throw new Error('This data was erased or unlocked in another tab.'); };
export const readState = () => (key ? mem.state : localStorage.getItem(PLAIN));
let looking = false; // a backup opened only to look at: nothing is written on this device
export const lookOnly = () => { looking = true; };
export const isLooking = () => looking;
export function writeState(json) { if (looking) return; guard(); if (key) { mem.state = json; touch(); } else localStorage.setItem(PLAIN, json); }
export function readPasswords() { try { const a = key ? mem.pw : JSON.parse(localStorage.getItem(PW) || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } }
export function writePasswords(list) { if (looking) return; guard(); if (key) { mem.pw = list; touch(); } else if (list.length) localStorage.setItem(PW, JSON.stringify(list)); else localStorage.removeItem(PW); }

// ---------- backup files locked with a password of their own ----------
export async function sealBackup(password, stateJson) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return seal(await derive(password, salt, ITERATIONS), { wealthOsBackup: 1, iter: ITERATIONS, salt: b64(salt) }, stateJson);
}
/** A key that can lock backups but not open them, to keep on this device. */
export async function backupKey(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { key: await derive(password, salt, ITERATIONS, ['encrypt']), salt: b64(salt) };
}
export const sealWith = (k, stateJson) => seal(k.key, { wealthOsBackup: 1, iter: ITERATIONS, salt: k.salt }, stateJson);
/** The backup's text, or null when the password is wrong. */
export async function openBackup(password, file) {
  if (!(file.iter >= 1000 && file.iter <= 5e6) || !file.salt || !file.iv || !file.body) throw new Error('This backup file is damaged.');
  const k = await derive(password, unb64(file.salt), file.iter);
  try { return await open(k, file); } catch { return null; }
}

/** Why a new PIN is not good enough, or ''. */
export function weakPin(pin) {
  if (pin.length < 6) return 'Use at least 6 digits.';
  if (/^(.)\1+$/.test(pin)) return 'That is too easy to guess. Use different digits.';
  const step = [...pin].slice(1).map((c, i) => c.charCodeAt(0) - pin.charCodeAt(i));
  if (step.every((x) => x === 1) || step.every((x) => x === -1)) return 'That is too easy to guess. Avoid runs like 123456.';
  return '';
}
