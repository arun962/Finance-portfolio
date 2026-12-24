// The next year of reminders, for the phone's calendar and for app alerts. Whatever leaves the app (the calendar
// file may sync to Google) says only what kind of thing is due: never an amount, and names only if you ask.
import { clampedDate, isoDate, parseDate } from './finance.js';

const WORD = { sip: 'SIP', card: 'Card bill', emi: 'EMI', premium: 'Insurance premium', maturity: 'Deposit matures', custom: 'Reminder' };
const LEAD = { sip: [1], card: [3, 0], emi: [2], premium: [7, 1], maturity: [7], custom: [1, 0] };
const back = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - n);
export const addMonths = (iso, n) => { const d = parseDate(iso); return isoDate(clampedDate(d.getFullYear(), d.getMonth() + n, d.getDate())); };

/** What repeats: {kind, name, dates in the next `days`}. */
function sources(state, today, days) {
  const end = isoDate(back(today, -days)), now = isoDate(today), out = [];
  const monthly = (day) => Array.from({ length: 14 }, (_, i) => isoDate(clampedDate(today.getFullYear(), today.getMonth() + i, +day)));
  const every = (iso, n) => { const a = []; for (let i = 0; i < 400; i++) { const d = n ? addMonths(iso, n * i) : iso; if (d > end) break; a.push(d); if (!n) break; } return a; };
  const add = (kind, name, key, dates) => out.push({ kind, name, key, dates: dates.filter((d) => d >= now && d <= end) });
  for (const s of state.sips) if (s.active !== false && s.day) add('sip', s.name, `${s.id}:${s.day}`, monthly(s.day).filter((d) => d.slice(0, 7) !== s.lastPaid));
  for (const c of state.cards) if (c.dueDay) add('card', c.name, `${c.id}:${c.dueDay}`, monthly(c.dueDay).filter((d) => !(c.lastBill?.settled && c.lastBill.dueDate === d)));
  for (const l of state.liabilities) if (l.emiDay) add('emi', l.name, `${l.id}:${l.emiDay}`, monthly(l.emiDay).filter((d) => d.slice(0, 7) !== l.lastPaid));
  for (const h of state.holdings) {
    if (h.premiumDue) add('premium', h.name, `${h.id}:${h.premiumDue.slice(+h.premiumFreq === 1 ? 8 : 5)}:${h.premiumFreq || 12}`, every(h.premiumDue, +h.premiumFreq || 12));
    if (h.maturityDate) add('maturity', h.name, `${h.id}:${h.maturityDate}`, [h.maturityDate]);
  }
  for (const r of state.reminders || []) if (r.date) add('custom', r.name, `${r.id}:${r.name}:${+r.every === 1 ? r.date.slice(8) : r.date}:${r.every || 0}`, every(r.date, +r.every || 0));
  return out;
}

/** Changes when the calendar on the phone no longer matches the app. */
export const signature = (state, today = new Date()) => sources(state, today, 366).map((x) => `${x.kind}|${x.key}`).sort().join(';');

/** [{on: alert day, items: [{kind, name, due, again}]}], oldest first. */
export function plan(state, today = new Date(), days = 366) {
  const now = isoDate(today), by = {};
  for (const x of sources(state, today, days)) for (const due of x.dates) for (const n of LEAD[x.kind]) {
    const on = isoDate(back(parseDate(due), n));
    if (on >= now) (by[on] ||= []).push({ kind: x.kind, name: x.name, due });
  }
  return Object.keys(by).sort().map((on) => ({ on, items: by[on] }));
}

const day = (iso) => parseDate(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
/** 'Card bill due 5 Jan, 2 SIPs due 3 Jan' */
export function wording(e, names = false) {
  const by = {};
  for (const i of e.items) (by[`${i.kind}|${i.due}${names ? `|${i.name}` : ''}`] ||= []).push(i);
  return Object.values(by).map((l) => {
    const w = names ? `${WORD[l[0].kind]}: ${l[0].name}` : l.length > 1 && l[0].kind === 'sip' ? `${l.length} SIPs` : l.length > 1 ? `${l.length} × ${WORD[l[0].kind].toLowerCase()}` : WORD[l[0].kind];
    return `${w} ${l[0].kind === 'maturity' ? 'on' : 'due'} ${l[0].due === e.on ? 'today' : day(l[0].due)}`;
  }).join(', ');
}

const ics = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
/** Lines over 75 bytes must be folded, or some calendars drop the event. */
const fold = (line) => { const out = []; let cur = '', n = 0; for (const ch of line) { const b = new TextEncoder().encode(ch).length; if (n + b > 73) { out.push(cur); cur = ' '; n = 1; } cur += ch; n += b; } return [...out, cur].join('\r\n'); };

/**
 * A year of 9 am events on the day to act. Timed, single events: phone calendars alert for these by themselves,
 * while alarms written inside all-day repeating events are often dropped on import.
 */
export function buildIcs(state, today = new Date(), names = false) {
  const list = plan(state, today);
  if (state.txns?.some((t) => t.src === 'stmt')) for (let i = 0; i < 13; i++) {
    const on = isoDate(new Date(today.getFullYear(), today.getMonth() + i, 3));
    if (on > isoDate(today)) list.push({ on, id: 'statements', text: "add last month's statements" });
  }
  const stamp = `${new Date().toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`;
  const events = list.sort((a, b) => (a.on < b.on ? -1 : 1)).flatMap((e) => { const d = e.on.replace(/-/g, ''), t = `Wealth OS: ${e.text || wording(e, names)}`; return [
    'BEGIN:VEVENT', `UID:${e.id || 'due'}-${d}@wealth-os`, `DTSTAMP:${stamp}`, `DTSTART:${d}T090000`, `DTEND:${d}T091500`, `SUMMARY:${ics(t)}`, 'DESCRIPTION:Open Wealth OS to see the details and tick it off.',
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${ics(t)}`, 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT']; });
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Wealth OS//EN', 'CALSCALE:GREGORIAN', ...events, 'END:VCALENDAR', ''].map(fold).join('\r\n');
}

// ---------- app alerts ----------
const BOX = 'wealth-os-remind', KEY = 'plan.json';
/** Leave the next two months of alerts where the service worker can read them: days and kinds only, no names or amounts. */
export async function publish(state, on) {
  if (!('caches' in globalThis)) return;
  if (!on) { await caches.delete(BOX); return; }
  const box = await caches.open(BOX);
  await box.put(KEY, new Response(JSON.stringify(plan(state, new Date(), 60).map((e) => ({ on: e.on, text: wording(e) })))));
}
