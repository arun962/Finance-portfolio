// Corrections for records that are already saved, so a better reader also helps old data. Runs when the app opens.
import { categorize } from './statements.js';
import { markOwnTransfers, payee } from './money.js';

export const REPAIR_VERSION = 1; // raise it when the sorting rules change, and everything saved is sorted again
const VAGUE = new Set(['Other', 'Transfers & UPI', 'Money in (other)']);

/** Sort saved payments again under today's rules. What you chose, typed or noted yourself is never touched. */
export function resort(state) {
  const moved = {};
  for (const t of state.txns) {
    if (t.src === 'hand' || t.sorted || t.note || t.cat === 'Own transfer' || (t.acct.startsWith('c:') && t.amount > 0)) continue;
    if (state.catRules?.[(t.amount > 0 ? '+' : '') + payee(t.desc).toLowerCase()]) continue;
    const now = categorize(t.desc, t.amount > 0);
    if (now === t.cat || VAGUE.has(now)) continue;
    t.cat = now; moved[now] = (moved[now] || 0) + 1;
  }
  markOwnTransfers(state);
  return moved;
}

// SBI writes "TO TRANSFER-UPI/…", "WDL TFR UPI/…", "DEP TFR"; other banks start with the payment itself
const SBI_STYLE = /^\s*((to|by)\s+(transfer|clearing|debit|cash)|(wdl|dep)\s*tfr|atm\s*wdl|csh\s*dep|transfer\s+(to|from))\b/i;
export const sbiShare = (rows) => (rows.length ? rows.filter((t) => SBI_STYLE.test(t.desc)).length / rows.length : 0);

/** Accounts whose bank looks wrong, as questions: [{type:'bank'|'split', id, rows}]. Nothing is changed here. */
export function doubts(state) {
  const cash = state.holdings.filter((h) => h.type === 'cash'), out = [];
  const rows = (h) => state.txns.filter((t) => t.acct === `h:${h.id}` && t.src === 'stmt');
  const sbi = cash.filter((h) => !h.bankOk && /\bSBI\b|state bank/i.test(`${h.account || ''} ${h.name}`)).map((h) => ({ h, r: rows(h) })).filter((x) => x.r.length);
  for (const x of sbi) x.share = sbiShare(x.r);
  const some = sbi.some((x) => x.share > 0.3), two = cash.filter((h) => /\bSBI\b|state bank/i.test(`${h.account || ''} ${h.name}`)).length > 1;
  for (const { h, r, share } of sbi) {
    const other = r.filter((t) => !SBI_STYLE.test(t.desc));
    if (two && !(some && share > 0.3)) out.push({ type: 'bank', id: h.id, rows: r.slice(-3) });
    else if (cash.length === 1 && share > 0.1 && share < 0.9 && other.length >= 8 && r.length - other.length >= 8) out.push({ type: 'split', id: h.id, rows: other.slice(-3), count: other.length });
  }
  return out;
}

export function setBank(state, id, bank) {
  const h = state.holdings.find((x) => x.id === id);
  if (!h) return;
  if (h.account !== bank) {
    h.name = /\bSBI\b|state bank|^Bank savings/i.test(h.name) ? `${bank} savings${h.last4 ? ` ••${h.last4}` : ''}` : h.name;
    h.account = bank;
  }
  h.bankOk = true;
}

/** Two banks ended up in one account: move the rows that are not SBI's into an account of their own. */
export function splitAccount(state, id, bank, newId) {
  const h = state.holdings.find((x) => x.id === id), from = `h:${id}`;
  if (!h) return 0;
  const mine = state.txns.filter((t) => t.acct === from && t.src === 'stmt'), go = mine.filter((t) => !SBI_STYLE.test(t.desc)), gone = new Set(go);
  const made = { ...h, id: newId(), name: `${bank} savings`, account: bank, last4: '', value: 0, invested: 0, txns: [], ledger: undefined, bankOk: true };
  const to = `h:${made.id}`;
  // months whose rows all moved take their closing balance along; mixed months keep what they had
  for (const [m, rec] of Object.entries(state.ledger?.months || {})) {
    if (!rec[from] || !go.some((t) => t.date.startsWith(m)) || mine.some((t) => t.date.startsWith(m) && !gone.has(t))) continue;
    rec[to] = rec[from]; delete rec[from];
    if (rec[to].end != null) made.value = rec[to].end;
  }
  for (const t of go) t.acct = to;
  h.bankOk = true;
  state.holdings.push(made);
  markOwnTransfers(state);
  return go.length;
}
