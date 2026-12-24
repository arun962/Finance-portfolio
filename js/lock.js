// The lock screen. A modal dialog, so it covers everything else and nothing behind it can be reached.
import * as Vault from './vault.js';
import { icon } from './icons.js';

let showing = null;
/** Shows the lock screen until the right PIN is entered. `load`: also open the stored data (first start). */
export function showLock(load) {
  if (showing) return showing;
  const d = document.createElement('dialog'), num = Vault.isNumeric();
  let done = false;
  d.id = 'lock';
  d.innerHTML = `<form><div class="lock-mark">${icon('lock')}</div><h1>Wealth OS is locked</h1>
    <label class="field"><span>${num ? 'Enter your PIN' : 'Enter your password'}</span><input id="lock-pin" type="password" ${num ? 'inputmode="numeric"' : ''} autocomplete="off" required></label>
    <p id="lock-msg" role="alert"></p><button class="btn primary big" type="submit">Unlock</button>
    <button class="btn ghost big" type="button" id="lock-forgot">Forgot it?</button>
    <div id="lock-help" hidden><p>Without it, this data can't be opened by anyone. You can erase it and start again, then restore a backup file if you saved one.</p><button class="btn danger big" type="button" id="lock-erase">Erase and start again</button></div></form>`;
  document.documentElement.classList.add('locked');
  document.body.append(d);
  d.addEventListener('cancel', (e) => e.preventDefault());
  d.addEventListener('close', () => { if (!done) d.showModal(); }); // the phone's Back button can force a dialog shut
  d.showModal();
  const pin = d.querySelector('#lock-pin'), msg = d.querySelector('#lock-msg'), go = d.querySelector('[type=submit]');
  pin.focus();
  d.querySelector('#lock-forgot').onclick = () => { d.querySelector('#lock-help').hidden = false; };
  d.querySelector('#lock-erase').onclick = () => { if (confirm('Erase all Wealth OS data on this phone? This cannot be undone.')) { Vault.erase(); location.reload(); } };
  showing = new Promise((resolve) => {
    d.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      if (go.disabled) return;
      go.disabled = true; msg.textContent = 'Checking…';
      let ok = false, why = num ? 'That PIN is not right.' : 'That password is not right.';
      try { ok = await Vault.unlock(pin.value.trim(), load); } catch (err) { console.error(err); why = 'The locked data could not be read. Close the app and try again.'; }
      go.disabled = false;
      if (!ok) { msg.textContent = why; pin.value = ''; pin.focus(); return; }
      done = true; showing = null;
      document.documentElement.classList.remove('locked');
      d.close(); d.remove(); resolve();
    };
  });
  return showing;
}

/** Lock again after the app has been in the background for a while. */
export function autoLock(minutes) {
  let away = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { away = Date.now(); return; }
    if (away && Vault.isOpen() && Date.now() - away >= minutes() * 60000) showLock(false);
    away = 0;
  });
}
