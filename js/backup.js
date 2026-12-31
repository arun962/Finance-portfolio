// Backups that leave the phone are locked first. After you choose a password once, this device keeps a key that can
// only lock, never open: a new backup needs no typing, and opening one always needs the password.
import { backupKey, sealWith } from './vault.js';

const DB = 'wealth-os-backup';
const box = (mode, run) => new Promise((ok, no) => {
  const o = indexedDB.open(DB, 1);
  o.onupgradeneeded = () => o.result.createObjectStore('k');
  o.onerror = () => no(o.error);
  o.onsuccess = () => { const db = o.result, tx = db.transaction('k', mode), r = run(tx.objectStore('k')); tx.oncomplete = () => { db.close(); ok(r?.result); }; tx.onerror = tx.onabort = () => { db.close(); no(tx.error); }; };
});
const get = (k) => box('readonly', (s) => s.get(k)), put = (k, v) => box('readwrite', (s) => s.put(v, k));

let lock = null, handle = null, last = '';
export async function load() { try { lock = (await get('lock')) || null; handle = (await get('file')) || null; } catch { lock = handle = null; } return isOn(); }
export const isOn = () => !!lock;
export const isAuto = () => !!(lock && handle);
export const canAuto = () => typeof globalThis.showSaveFilePicker === 'function';
export const fileName = () => handle?.name || '';
export async function turnOn(password) { const k = await backupKey(password); await put('lock', k); lock = k; handle = null; last = ''; await box('readwrite', (s) => s.delete('file')); }
export async function turnOff() { lock = handle = null; last = ''; try { await box('readwrite', (s) => s.clear()); } catch { /* nothing kept */ } }
export const make = (json) => sealWith(lock, json);

/** Choose the one file that is kept up to date. It counts only if what was written can be read back. */
export async function connect(json, name) {
  const h = await showSaveFilePicker({ suggestedName: name, types: [{ description: 'Locked backup', accept: { 'text/plain': ['.txt'] } }] });
  await writeTo(h, json);
  await put('file', h); handle = h;
}
async function writeTo(h, json) {
  const text = await make(json), w = await h.createWritable();
  await w.write(text); await w.close();
  if ((await (await h.getFile()).text()) !== text) throw new Error('The saved file did not match.');
  last = json;
}
/** Update the file. 'saved', 'same', or 'ask' when Chrome wants a tap first. */
export async function auto(json, asked = false) {
  if (!isAuto()) return 'off';
  if (json === last) return 'same';
  const o = { mode: 'readwrite' }, p = asked ? await handle.requestPermission(o) : await handle.queryPermission(o);
  if (p !== 'granted') return 'ask';
  await writeTo(handle, json);
  return 'saved';
}
