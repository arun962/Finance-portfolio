// What needs doing, in plain words: guided-setup catalogue, the "to do" list on Home,
// and the list of balances to refresh in the monthly update. Pure functions (tested).
import { accounts, monthLabel, prevMonth } from './ledger.js';
import { audit } from './audit.js';
import { daysBetween, isoDate } from './finance.js';
import { upcoming, insights, holdingValue } from './insights.js';
import { signature } from './remind.js';
import { gainsView } from './gains.js';

const isManual = (h) => !(+h.units > 0 && +h.price > 0) && !(h.type === 'insurance' && h.policyKind === 'term');
const lastTouched = (h) => h.updatedAt || h.lastImported || null;
const ageDays = (d, today) => (d ? daysBetween(d, isoDate(today)) : Infinity);

/** Every kind of account the guided setup knows about, in the order it asks. */
export const ACCOUNTS = [
  { id: 'mf', label: 'Mutual funds', icon: '📈', sub: 'SBI MF, funds on Groww, any AMC', how: 'import-cas',
    has: (s) => s.holdings.some((h) => h.type === 'mutual_fund') },
  { id: 'stocks', label: 'Stocks & ETFs', icon: '📊', sub: 'Groww, Zerodha, Upstox…', how: 'import-broker',
    has: (s) => s.holdings.some((h) => h.type === 'stock' || h.type === 'etf') },
  { id: 'epf', label: 'EPF / PF', icon: '🏢', sub: 'Provident fund from salary', how: 'epf',
    has: (s) => s.holdings.some((h) => h.type === 'epf'),
    where: 'UMANG app → EPFO → View Passbook (or passbook.epfindia.gov.in). Use the total balance.', every: 90 },
  { id: 'nps', label: 'NPS', icon: '🧓', sub: 'National Pension System', how: 'nps',
    has: (s) => s.holdings.some((h) => h.type === 'nps'),
    where: 'NPS app (Protean / KFintech / CAMS CRA) → Holdings → current value.', every: 90 },
  { id: 'ppf', label: 'PPF', icon: '🏦', sub: 'Public Provident Fund', how: 'ppf',
    has: (s) => s.holdings.some((h) => h.type === 'ppf'),
    where: 'Your bank app (YONO for SBI) → PPF account → balance.', every: 180 },
  { id: 'fd', label: 'Fixed deposits', icon: '🔒', sub: 'Bank or company FDs', how: 'fd', multi: true,
    has: (s) => s.holdings.some((h) => h.type === 'fd'),
    where: 'Bank app (YONO / ai1) → Deposits. Value today = principal + interest so far.', every: 180 },
  { id: 'rd', label: 'Recurring deposit', icon: '🔁', sub: 'Monthly bank RD', how: 'rd', multi: true,
    has: (s) => s.holdings.some((h) => h.type === 'rd'),
    where: 'Bank app (YONO / ai1) → Deposits → RD balance.', every: 90 },
  { id: 'savings', label: 'Savings account', icon: '💰', sub: 'Bank balance', how: 'savings', multi: true,
    has: (s) => s.holdings.some((h) => h.type === 'cash'),
    where: 'Your bank app (YONO, Canara ai1…) home screen. Or pick the statement above instead.', every: 30 },
  { id: 'insurance', label: 'Insurance policy', icon: '🛡️', sub: 'SBI Life, LIC, ULIP, term', how: 'insurance', multi: true,
    has: (s) => s.holdings.some((h) => h.type === 'insurance'),
    where: 'Insurer app (SBI Life Smart Care) or the yearly statement: fund value / surrender value.', every: 180 },
  { id: 'cards', label: 'Credit cards', icon: '💳', sub: 'For due-date reminders & rewards', how: 'card', multi: true,
    has: (s) => s.cards.length > 0,
    where: 'Card app (SBI Card) → current outstanding.', every: 30 },
  { id: 'loans', label: 'Loans', icon: '🏠', sub: 'Home, car, personal, education', how: 'loan', multi: true,
    has: (s) => s.liabilities.length > 0,
    where: 'Lender app or statement → principal outstanding.', every: 90 },
  { id: 'gold', label: 'Gold & other', icon: '🪙', sub: 'SGB, physical gold, property…', how: 'other', multi: true,
    has: (s) => s.holdings.some((h) => ['gold', 'real_estate', 'other', 'crypto', 'bond'].includes(h.type)) },
];
const BY_TYPE = { epf: 'epf', nps: 'nps', ppf: 'ppf', fd: 'fd', rd: 'rd', cash: 'savings', insurance: 'insurance' };

export function setupProgress(state) {
  const chosen = state.setup?.have?.length ? state.setup.have : ACCOUNTS.filter((a) => a.has(state)).map((a) => a.id);
  const skipped = new Set(state.setup?.skipped || []);
  const items = ACCOUNTS.filter((a) => chosen.includes(a.id)).map((a) => ({ ...a, done: a.has(state), skipped: skipped.has(a.id) }));
  const done = items.filter((a) => a.done).length;
  return { items, done, total: items.length, next: items.find((a) => !a.done && !a.skipped) || null };
}

/** Balances that only you can update (no statement or live price), oldest first. */
export function manualItems(state, today = new Date()) {
  const out = [];
  for (const h of state.holdings) {
    if (!isManual(h)) continue;
    if (/^(cas|demat):/.test(h.importKey || '')) continue; // refreshed by the next statement
    const acc = ACCOUNTS.find((a) => a.id === BY_TYPE[h.type]);
    const every = acc?.every ?? 180;
    const last = lastTouched(h);
    out.push({ kind: 'holding', id: h.id, name: h.name, value: +h.value || 0, last, where: acc?.where || '', every, stale: ageDays(last, today) >= every });
  }
  for (const c of state.cards) {
    out.push({ kind: 'card', id: c.id, name: `${c.name} — amount owed`, value: +c.outstanding || 0, last: c.updatedAt || null, where: ACCOUNTS.find((a) => a.id === 'cards').where, every: 30, stale: ageDays(c.updatedAt, today) >= 30 });
  }
  for (const l of state.liabilities) {
    out.push({ kind: 'loan', id: l.id, name: `${l.name} — outstanding`, value: +l.outstanding || 0, last: l.updatedAt || null, where: ACCOUNTS.find((a) => a.id === 'loans').where, every: 90, stale: ageDays(l.updatedAt, today) >= 90 });
  }
  return out.sort((a, b) => (b.stale - a.stale) || ageDays(b.last, today) - ageDays(a.last, today));
}

/** Last import date per statement source, for "refresh your statement" prompts. */
export function statementAges(state, today = new Date()) {
  const latest = (pred) => state.holdings.filter(pred).map((h) => h.lastImported).filter(Boolean).sort().pop() || null;
  const mf = latest((h) => String(h.importKey || '').startsWith('cas:'));
  const broker = latest((h) => (h.type === 'stock' || h.type === 'etf') && h.lastImported);
  return { mf, mfDays: ageDays(mf, today), broker, brokerDays: ageDays(broker, today) };
}

/** Accounts whose statement for last month has not arrived yet (only ones you have given statements for before). */
/** Money leaving in the next days against what the bank accounts hold; null when the balance is not known well enough. */
export function cashCheck(state, today = new Date(), days = 10) {
  const banks = state.holdings.filter((h) => h.type === 'cash' && ageDays(h.updatedAt, today) <= 35);
  if (!banks.length) return null;
  const items = upcoming(state, days, today).filter((u) => u.kind !== 'maturity' && u.amount > 0), need = items.reduce((a, u) => a + u.amount, 0), have = banks.reduce((a, h) => a + holdingValue(h), 0);
  return { need, have, short: Math.max(0, need - have), items, days };
}

export function missingStatements(state, today) {
  const month = prevMonth(today.slice(0, 7)), names = [];
  for (const a of accounts(state)) {
    const mine = (state.txns || []).filter((t) => t.acct === a.key && t.src === 'stmt').map((t) => t.date).sort();
    if (!mine.length) continue;
    const on = state.settings?.stmtOn?.[a.key];
    const late = a.type === 'card'
      ? !(a.ref.lastBill?.date > `${prevMonth(month)}-31`) || (new Date(today) - new Date(a.ref.lastBill.date)) / 86400000 > 34
      : mine[mine.length - 1].slice(0, 7) < month || (on && on.slice(0, 7) <= month);
    if (late) names.push(a.name);
  }
  return { month, names };
}

const LEVEL_RANK = { critical: 0, serious: 1, warning: 2, info: 3, good: 4 };

/**
 * The short "do this next" list on Home. Each item: {id, level, title, detail, action, label, ...ref}.
 * Actions are names the UI knows: sip-paid, card-paid, premium-paid, open (with tab), setup, update, import-cas, profile.
 */
export function todoList(state, today = new Date(), limit = 6) {
  const out = [];
  const daysAhead = Math.max(3, +state.settings?.remindDaysAhead || 3);
  for (const u of upcoming(state, daysAhead, today)) {
    const level = u.inDays < 0 ? 'critical' : u.inDays <= (u.kind === 'card' ? 3 : 1) ? 'serious' : 'warning';
    const when = u.inDays < 0 ? `${-u.inDays} day${u.inDays === -1 ? '' : 's'} overdue` : u.inDays === 0 ? 'today' : u.inDays === 1 ? 'tomorrow' : `in ${u.inDays} days`;
    const base = { id: `due:${u.kind}:${u.ref.id}`, level, title: u.title, detail: `${when}${u.amount ? ` · ₹${Math.round(u.amount).toLocaleString('en-IN')}` : ''}`, ref: u.ref.id };
    if (u.kind.startsWith('sip')) out.push({ ...base, action: 'sip-paid', label: 'Mark paid' });
    else if (u.kind === 'card') out.push({ ...base, action: 'card-paid', label: 'Paid' });
    else if (u.kind === 'premium') out.push({ ...base, action: 'premium-paid', label: 'Paid' });
    else if (u.kind === 'emi') out.push({ ...base, action: 'emi-paid', label: 'Paid' });
    else if (u.kind === 'custom') out.push({ ...base, action: 'rem-done', label: 'Done' });
    else out.push({ ...base, action: 'open', tab: 'holdings', label: 'View' });
  }

  const cash = cashCheck(state, today);
  if (cash?.short > 0) out.push({ id: 'cash:short', level: 'critical', title: `Add ₹${Math.round(cash.short).toLocaleString('en-IN')} to your bank`, detail: `₹${Math.round(cash.need).toLocaleString('en-IN')} is due in the next ${cash.days} days and your accounts hold ₹${Math.round(cash.have).toLocaleString('en-IN')}.`, action: 'open', tab: 'sips', label: 'See' });
  const cal = state.settings?.calendar;
  if (cal && (cal.sig !== signature(state, today) || ageDays(cal.on, today) > 330)) out.push({ id: 'calendar', level: 'info', title: 'Refresh your phone calendar', detail: 'Your reminders changed since you last added them.', action: 'open', tab: 'sips', label: 'Open' });

  if (!state.holdings.length && !state.cards.length) {
    out.push({ id: 'setup:start', level: 'serious', title: 'Set up your accounts', detail: 'Pick what you have; we walk you through each one. About 5 minutes.', action: 'setup', label: 'Start' });
  } else if (!state.setup?.have?.length && !state.txns?.length) {
    out.push({ id: 'setup:pick', level: 'info', title: 'Add the rest of your accounts', detail: 'Bank, cards, EPF, NPS, FDs. One short step each.', action: 'setup', label: 'Start' });
  }
  for (const f of audit(state, isoDate(today)).findings) out.push(f);

  const ages = statementAges(state, today);
  if (ages.mf && ages.mfDays > 35) out.push({ id: 'stmt:mf', level: 'info', title: 'Refresh mutual funds', detail: `Last statement ${ages.mfDays} days ago. Download the Groww mutual-fund holdings report and pick it.`, action: 'add', label: 'Update' });
  if (ages.broker && ages.brokerDays > 35) out.push({ id: 'stmt:broker', level: 'info', title: 'Refresh stocks', detail: `Last broker report ${ages.brokerDays} days ago.`, action: 'add', label: 'Update' });
  const need = missingStatements(state, isoDate(today));
  const logs = Object.values(state.settings?.lastStatement || {});
  if (need.names.length && !state.audit?.ok?.[`gap:stmts:${need.month}`]) {
    out.push({ id: `gap:stmts:${need.month}`, level: 'warning', title: `Add ${monthLabel(need.month)} statements`, detail: `${need.names.join(', ')}. Pick or share them all at once.`, action: 'add', label: 'Add' });
  } else if (logs.length) {
    const oldest = logs.sort()[0];
    const d = ageDays(oldest, today);
    if (d > 35) out.push({ id: 'stmt:apps', level: 'info', title: "Add last month's statements", detail: `Bank, card, EPF, NPS or policy statement last added ${d} days ago. Each month stays separate.`, action: 'add', label: 'Update' });
  }
  const stale = manualItems(state, today).filter((m) => m.stale);
  if (stale.length) out.push({ id: 'update:balances', level: 'info', title: `Update ${stale.length} balance${stale.length > 1 ? 's' : ''}`, detail: `${stale.slice(0, 3).map((m) => m.name.replace(/ — .*/, '')).join(', ')}${stale.length > 3 ? '…' : ''} · about 2 minutes`, action: 'update', label: 'Update' });

  if (state.holdings.length && !state.txns?.length && !(+state.profile.monthlyIncome > 0)) {
    out.push({ id: 'profile', level: 'info', title: 'Add your monthly income & expenses', detail: 'Unlocks emergency-fund, savings-rate and insurance checks. 30 seconds.', action: 'profile', label: 'Add' });
  }

  // everything lives on this phone only, so a lost phone without a backup means starting again
  const nowIso = isoDate(today), backed = state.settings?.lastBackup, since = backed ? ageDays(backed, today) : 999;
  const changed = recordCount(state) !== (state.settings?.backupSize ?? recordCount(state)); // new statements since the last one
  if (state.holdings.length + (state.txns?.length || 0) >= 3 && (since > 35 || (changed && since >= 1)) && !state.audit?.ok?.[`gap:backup:${nowIso.slice(0, 7)}`]) {
    out.push({ id: 'backup', level: 'warning', title: backed ? 'Save a new backup' : 'Save your first backup', detail: backed ? (changed ? 'You have added data since the last one.' : `The last one is ${since} days old.`) : 'Your data is only on this phone. Without a backup, losing the phone means losing it.', action: 'backup', month: nowIso.slice(0, 7), label: 'Save' });
  }

  // the tax-free limit on long-term gains does not carry over, so mention it while there is time to use it
  if (/-0[1-3]-/.test(nowIso)) {
    const g = gainsView(state, nowIso), id = `gap:gains:${g.fy}`;
    if (g.booked >= 5000 && !state.audit?.ok?.[id]) out.push({ id, level: 'info', title: `Book up to ₹${Math.round(g.booked).toLocaleString('en-IN')} of profit tax-free`, detail: 'This year\'s limit ends on 31 March.', action: 'gains' });
  }
  for (const i of insights(state, today)) {
    if (i.level !== 'critical' && i.level !== 'serious') continue;
    if (/income|expenses|recorded$/i.test(i.title)) continue; // missing details are not urgent: they stay under suggestions
    out.push({ id: `tip:${i.title}`, level: i.level, title: i.title, detail: i.detail, action: 'open', tab: i.tab || 'dashboard', label: 'See' });
  }

  return out.sort((a, b) => LEVEL_RANK[a.level] - LEVEL_RANK[b.level]).slice(0, limit);
}

/** How much is saved, to tell whether anything was added since the last backup. */
export const recordCount = (s) => s.holdings.length + (s.txns?.length || 0) + (s.orders?.length || 0) + (s.cards?.length || 0);
