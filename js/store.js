// State, persistence (localStorage), backup import/export and calendar (.ics) export.
import { isoDate } from './finance.js';

const KEY = 'wealth-os:v1';

export const ASSET_CLASSES = {
  equity: 'Equity',
  debt: 'Debt',
  gold: 'Gold',
  cash: 'Cash & liquid',
  real_estate: 'Real estate',
  alt: 'Alternatives',
};

export const HOLDING_TYPES = {
  mutual_fund: { label: 'Mutual fund', cls: 'equity' },
  stock: { label: 'Stock', cls: 'equity' },
  etf: { label: 'ETF', cls: 'equity' },
  fd: { label: 'Fixed deposit', cls: 'debt' },
  rd: { label: 'Recurring deposit', cls: 'debt' },
  ppf: { label: 'PPF', cls: 'debt' },
  epf: { label: 'EPF / VPF', cls: 'debt' },
  nps: { label: 'NPS', cls: 'equity' },
  bond: { label: 'Bond / debt fund', cls: 'debt' },
  gold: { label: 'Gold (SGB / ETF / physical)', cls: 'gold' },
  cash: { label: 'Savings / liquid fund', cls: 'cash' },
  insurance: { label: 'Insurance policy (ULIP / endowment / term)', cls: 'debt' },
  real_estate: { label: 'Real estate', cls: 'real_estate' },
  crypto: { label: 'Crypto', cls: 'alt' },
  other: { label: 'Other', cls: 'alt' },
};

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

export function emptyState() {
  return {
    version: 1,
    profile: {
      name: '',
      currency: 'INR',
      monthlyIncome: 0,
      monthlyExpenses: 0,
      riskProfile: 'moderate',
      termCover: 0,
      healthCover: 0,
      targetAllocation: { equity: 60, debt: 25, gold: 10, cash: 5, real_estate: 0, alt: 0 },
      tradingCapital: 0,
      tradingRules: [
        'Risk at most 1% of trading capital per trade',
        'Every trade has a stop-loss before entry',
        'Stop trading for the week after 3 losses in a row',
        'No F&O until 6 months of profitable cash trading',
        'Log every trade, with the reason, the same day',
      ],
    },
    holdings: [],
    liabilities: [],
    sips: [],
    goals: [],
    cards: [],
    trades: [],
    journal: [],
    learning: { completed: [], lastDate: null, streak: 0, quiz: {} },
    history: [], // [{date, netWorth, invested}]
    settings: { remindDaysAhead: 3, notifications: false },
    setup: { have: [], skipped: [] }, // guided setup: account kinds you said you have
    txns: [], // [{id, date, desc, amount (+in / -out), cat, acct, src: 'stmt'|'sms'|'hand', note}]
    catRules: {}, // {payee: category} learnt from corrections
    budgets: {}, // {category: monthly limit}
    ledger: { months: {} }, // {'YYYY-MM': {accountKey: {end, added, withdrawn, credits, debits, cats, bill, ...}}}
  };
}

export function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return emptyState();
    return migrate(JSON.parse(raw));
  } catch (e) {
    console.warn('Could not read saved data, starting fresh', e);
    return emptyState();
  }
}

export function migrate(s) {
  const base = emptyState();
  const out = { ...base, ...s };
  out.profile = { ...base.profile, ...(s.profile || {}) };
  out.profile.targetAllocation = { ...base.profile.targetAllocation, ...((s.profile || {}).targetAllocation || {}) };
  out.learning = { ...base.learning, ...(s.learning || {}) };
  out.settings = { ...base.settings, ...(s.settings || {}) };
  out.setup = { ...base.setup, ...(s.setup || {}) };
  for (const k of ['catRules', 'budgets']) if (!out[k] || typeof out[k] !== 'object') out[k] = {};
  out.ledger = s.ledger && typeof s.ledger.months === 'object' ? s.ledger : { months: {} };
  for (const k of ['holdings', 'liabilities', 'sips', 'goals', 'cards', 'trades', 'journal', 'history', 'txns']) {
    if (!Array.isArray(out[k])) out[k] = [];
  }
  out.holdings.forEach((h) => { if (!Array.isArray(h.txns)) h.txns = []; });
  return out;
}

export function save(state) {
  localStorage.setItem(KEY, JSON.stringify(state));
}

export function exportJson(state) {
  return new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
}

export function importJson(text) {
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== 'object' || !parsed.profile) throw new Error('This does not look like a Wealth OS backup.');
  return migrate(parsed);
}

export function download(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

// ---------- Calendar export ----------

const icsEscape = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
const icsDate = (d) => isoDate(d).replace(/-/g, '');

/** Monthly rule that falls back to the month's last day when `day` does not exist (e.g. 31st in April). */
function monthlyRule(day) {
  if (day <= 28) return `RRULE:FREQ=MONTHLY;BYMONTHDAY=${day}`;
  const days = [];
  for (let d = 28; d <= day; d++) days.push(d);
  return `RRULE:FREQ=MONTHLY;BYMONTHDAY=${days.join(',')};BYSETPOS=-1`;
}

function event({ id, title, description, start, day, alarmDays = 1 }) {
  const end = new Date(start.getTime() + 86400000);
  return [
    'BEGIN:VEVENT',
    `UID:${id}@wealth-os`,
    `DTSTAMP:${icsDate(new Date())}T000000Z`,
    `DTSTART;VALUE=DATE:${icsDate(start)}`,
    `DTEND;VALUE=DATE:${icsDate(end)}`,
    monthlyRule(day),
    `SUMMARY:${icsEscape(title)}`,
    `DESCRIPTION:${icsEscape(description)}`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${icsEscape(title)}`,
    `TRIGGER:-P${alarmDays}D`,
    'END:VALARM',
    'END:VEVENT',
  ].join('\r\n');
}

/** Builds one .ics with recurring SIP dates and card due dates; import into Google/Apple/Outlook calendar. */
export function buildIcs(state) {
  const today = new Date();
  const events = [];
  for (const s of state.sips.filter((x) => x.active !== false)) {
    const start = new Date(today.getFullYear(), today.getMonth(), Math.min(s.day, 28));
    events.push(event({
      id: `sip-${s.id}`,
      title: `SIP: ${s.name} (${state.profile.currency} ${s.amount})`,
      description: `Keep ${s.amount} in the bank account before the debit. Mark it paid in Wealth OS.`,
      start,
      day: s.day,
      alarmDays: 2,
    }));
  }
  for (const c of state.cards) {
    if (!c.dueDay) continue;
    const start = new Date(today.getFullYear(), today.getMonth(), Math.min(c.dueDay, 28));
    events.push(event({
      id: `card-${c.id}`,
      title: `Pay ${c.name} credit card bill (in full)`,
      description: 'Pay the TOTAL amount due, not the minimum due, to avoid 36-45% p.a. interest.',
      start,
      day: c.dueDay,
      alarmDays: 3,
    }));
  }
  if (state.txns?.some((t) => t.src === 'stmt')) events.push(event({
    id: 'statements',
    title: "Add last month's statements to Wealth OS",
    description: 'Share the bank and card PDFs to Wealth OS, or pick them all together under Add.',
    start: new Date(today.getFullYear(), today.getMonth(), 3), day: 3, alarmDays: 0,
  }));
  return new Blob(
    ['BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Wealth OS//EN\r\nCALSCALE:GREGORIAN\r\n' + events.join('\r\n') + '\r\nEND:VCALENDAR\r\n'],
    { type: 'text/calendar' },
  );
}

// ---------- Demo data ----------

export function demoState() {
  const s = emptyState();
  const y = new Date().getFullYear();
  s.profile = {
    ...s.profile,
    name: 'Demo',
    monthlyIncome: 150000,
    monthlyExpenses: 65000,
    termCover: 10000000,
    healthCover: 1000000,
    tradingCapital: 100000,
  };
  const h = (o) => ({ id: uid(), txns: [], ...o });
  s.holdings = [
    h({ name: 'Nifty 50 Index Fund (Direct, Growth)', type: 'mutual_fund', assetClass: 'equity', units: 2150.5, price: 245.3, invested: 420000, schemeCode: '', startDate: `${y - 3}-01-05` }),
    h({ name: 'Flexi Cap Fund (Direct, Growth)', type: 'mutual_fund', assetClass: 'equity', units: 3100, price: 92.4, invested: 240000, startDate: `${y - 2}-04-10` }),
    h({ name: 'Nifty Midcap 150 Index Fund', type: 'mutual_fund', assetClass: 'equity', units: 5200, price: 21.8, invested: 90000, startDate: `${y - 1}-06-10` }),
    h({ name: 'EPF', type: 'epf', assetClass: 'debt', units: 0, price: 0, value: 380000, invested: 330000, startDate: `${y - 5}-04-01` }),
    h({ name: 'PPF', type: 'ppf', assetClass: 'debt', units: 0, price: 0, value: 210000, invested: 180000, startDate: `${y - 4}-04-01` }),
    h({ name: 'Gold ETF', type: 'gold', assetClass: 'gold', units: 900, price: 98.5, invested: 62000, startDate: `${y - 2}-01-01` }),
    h({ name: 'Emergency fund (liquid fund + savings)', type: 'cash', assetClass: 'cash', units: 0, price: 0, value: 240000, invested: 240000, startDate: `${y - 1}-01-01` }),
  ];
  s.holdings.forEach((x) => x.txns.push({ date: x.startDate, amount: x.invested, units: x.units || 0 }));
  s.liabilities = [{ id: uid(), name: 'Car loan', outstanding: 280000, rate: 9.2, emi: 11500 }];
  s.sips = [
    { id: uid(), name: 'Nifty 50 Index Fund', holdingId: s.holdings[0].id, amount: 15000, day: 5, stepUpPct: 10, active: true, lastPaid: null },
    { id: uid(), name: 'Flexi Cap Fund', holdingId: s.holdings[1].id, amount: 10000, day: 10, stepUpPct: 10, active: true, lastPaid: null },
    { id: uid(), name: 'Nifty Midcap 150', holdingId: s.holdings[2].id, amount: 5000, day: 15, stepUpPct: 0, active: true, lastPaid: null },
  ];
  s.goals = [
    { id: uid(), name: 'Emergency fund (6 months)', target: 390000, targetYear: y + 1, inflation: 0, expectedReturn: 6.5, saved: 240000, monthly: 10000, priority: 'high' },
    { id: uid(), name: 'House down payment', target: 2500000, targetYear: y + 6, inflation: 6, expectedReturn: 10, saved: 300000, monthly: 15000, priority: 'medium' },
    { id: uid(), name: 'Retirement', target: 40000000, targetYear: y + 25, inflation: 6, expectedReturn: 11, saved: 900000, monthly: 20000, priority: 'high' },
  ];
  s.cards = [
    { id: uid(), name: 'Cashback card', bank: 'Bank A', limit: 200000, outstanding: 32000, statementDay: 18, dueDays: 20, dueDay: 7, annualFee: 500, feeWaiverSpend: 200000, spendYTD: 145000, rewards: 'online:5, utilities:5, other:1' },
    { id: uid(), name: 'Travel card', bank: 'Bank B', limit: 300000, outstanding: 110000, statementDay: 2, dueDays: 18, dueDay: 20, annualFee: 2500, feeWaiverSpend: 300000, spendYTD: 90000, rewards: 'travel:6, dining:3, other:1.5' },
  ];
  s.trades = [
    { id: uid(), date: `${y}-09-02`, exitDate: `${y}-09-10`, symbol: 'ABC', side: 'long', qty: 50, entry: 500, stop: 480, exit: 538, fees: 120, strategy: 'Breakout', notes: 'Followed plan' },
    { id: uid(), date: `${y}-09-15`, exitDate: `${y}-09-18`, symbol: 'XYZ', side: 'long', qty: 40, entry: 820, stop: 795, exit: 795, fees: 110, strategy: 'Pullback', notes: 'Stop hit, OK' },
    { id: uid(), date: `${y}-10-03`, exitDate: `${y}-10-21`, symbol: 'PQR', side: 'long', qty: 100, entry: 210, stop: 200, exit: 232, fees: 90, strategy: 'Breakout', notes: '' },
    { id: uid(), date: `${y}-11-11`, exitDate: '', symbol: 'LMN', side: 'long', qty: 30, entry: 1300, stop: 1255, exit: '', fees: 0, strategy: 'Trend', notes: 'Open' },
  ];
  s.journal = [
    { id: uid(), date: `${y}-11-01`, type: 'thesis', title: 'Why index funds are my core', body: 'Low cost, no manager risk. Core = 70% of equity in Nifty 50 + Midcap 150. Satellite = flexi cap.', tags: 'core, index' },
    { id: uid(), date: `${y}-11-20`, type: 'review', title: 'Monthly review', body: 'Equity is above target after the rally. Direct next 3 months of new money to debt instead of selling.', tags: 'rebalance' },
  ];
  const nw = [1.02, 1.06, 1.05, 1.1, 1.14, 1.13, 1.19, 1.24, 1.23, 1.29, 1.35, 1.39];
  const now = new Date();
  s.history = nw.map((v, i) => ({ date: isoDate(new Date(now.getFullYear(), now.getMonth() - (11 - i), 1)), netWorth: Math.round(v * 1e6) }));
  return s;
}
