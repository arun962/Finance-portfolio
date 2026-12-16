// What needs doing, in plain words: guided-setup catalogue, the "to do" list on Home,
// and the list of balances to refresh in the monthly update. Pure functions (tested).
import { daysBetween, isoDate } from './finance.js';
import { upcoming, insights } from './insights.js';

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

const LEVEL_RANK = { critical: 0, serious: 1, warning: 2, info: 3, good: 4 };

/**
 * The short "do this next" list on Home. Each item: {id, level, title, detail, action, label, ...ref}.
 * Actions are names the UI knows: sip-paid, card-paid, premium-paid, open (with tab), setup, update, import-cas, profile.
 */
export function todoList(state, today = new Date(), limit = 6) {
  const out = [];
  const daysAhead = Math.max(3, +state.settings?.remindDaysAhead || 3);
  for (const u of upcoming(state, daysAhead, today)) {
    const level = u.inDays < 0 ? 'critical' : u.inDays <= 1 ? 'serious' : 'warning';
    const when = u.inDays < 0 ? `${-u.inDays} day${u.inDays === -1 ? '' : 's'} overdue` : u.inDays === 0 ? 'today' : u.inDays === 1 ? 'tomorrow' : `in ${u.inDays} days`;
    const base = { id: `due:${u.kind}:${u.ref.id}`, level, title: u.title, detail: `${when}${u.amount ? ` · ₹${Math.round(u.amount).toLocaleString('en-IN')}` : ''}`, ref: u.ref.id };
    if (u.kind.startsWith('sip')) out.push({ ...base, action: 'sip-paid', label: 'Mark paid' });
    else if (u.kind === 'card') out.push({ ...base, action: 'card-paid', label: 'Paid' });
    else if (u.kind === 'premium') out.push({ ...base, action: 'premium-paid', label: 'Paid' });
    else out.push({ ...base, action: 'open', tab: 'holdings', label: 'View' });
  }

  const prog = setupProgress(state);
  if (!state.holdings.length && !state.cards.length) {
    out.push({ id: 'setup:start', level: 'serious', title: 'Set up your accounts', detail: 'Pick what you have; we walk you through each one. About 5 minutes.', action: 'setup', label: 'Start' });
  } else if (!state.setup?.have?.length) {
    out.push({ id: 'setup:pick', level: 'info', title: 'Add the rest of your accounts', detail: 'EPF, NPS, FDs, RD, savings, insurance, cards… tick what you have; one short step each.', action: 'setup', label: 'Start' });
  } else if (prog.next) {
    out.push({ id: `setup:${prog.next.id}`, level: 'info', title: `Add your ${prog.next.label.toLowerCase()}`, detail: `${prog.done} of ${prog.total} accounts added`, action: 'setup', label: 'Add' });
  }

  const ages = statementAges(state, today);
  if (ages.mf && ages.mfDays > 35) out.push({ id: 'stmt:mf', level: 'info', title: 'Refresh mutual funds', detail: `Last statement ${ages.mfDays} days ago. Download the Groww mutual-fund holdings report and pick it.`, action: 'update', label: 'Update' });
  if (ages.broker && ages.brokerDays > 35) out.push({ id: 'stmt:broker', level: 'info', title: 'Refresh stocks', detail: `Last broker report ${ages.brokerDays} days ago.`, action: 'update', label: 'Update' });
  const logs = Object.values(state.settings?.lastStatement || {});
  if (logs.length) {
    const oldest = logs.sort()[0];
    const d = ageDays(oldest, today);
    if (d > 35) out.push({ id: 'stmt:apps', level: 'info', title: "Add last month's statements", detail: `Bank, card, EPF, NPS or policy statement last added ${d} days ago. Each month stays separate.`, action: 'update', label: 'Update' });
  }
  const stale = manualItems(state, today).filter((m) => m.stale);
  if (stale.length) out.push({ id: 'update:balances', level: 'info', title: `Update ${stale.length} balance${stale.length > 1 ? 's' : ''}`, detail: `${stale.slice(0, 3).map((m) => m.name.replace(/ — .*/, '')).join(', ')}${stale.length > 3 ? '…' : ''} · about 2 minutes`, action: 'update', label: 'Update' });

  if (state.holdings.length && !(+state.profile.monthlyIncome > 0)) {
    out.push({ id: 'profile', level: 'info', title: 'Add your monthly income & expenses', detail: 'Unlocks emergency-fund, savings-rate and insurance checks. 30 seconds.', action: 'profile', label: 'Add' });
  }

  for (const i of insights(state, today)) {
    if (i.level !== 'critical' && i.level !== 'serious') continue;
    if (/income|expenses/i.test(i.title)) continue;
    out.push({ id: `tip:${i.title}`, level: i.level, title: i.title, detail: i.detail, action: 'open', tab: i.tab || 'dashboard', label: 'See' });
  }

  return out.sort((a, b) => LEVEL_RANK[a.level] - LEVEL_RANK[b.level]).slice(0, limit);
}
