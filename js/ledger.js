// Month-by-month ledger. Every account keeps one record per calendar month: what it was worth at the end
// of that month, what you put in or took out, and (for bank accounts and cards) money in, spending and
// categories. A statement for a month replaces that month's record, so importing the same month twice
// never adds it up twice; months are never summed into each other.
import { holdingValue } from './insights.js';
import { NOT_SPENDING } from './statements.js';
import { monthFlows } from './money.js';

export const ym = (iso) => String(iso || '').slice(0, 7);
export const monthLabel = (m, long = false) => {
  const [y, mo] = m.split('-').map(Number);
  return new Date(y, mo - 1, 1).toLocaleDateString('en-IN', { month: long ? 'long' : 'short', year: 'numeric' });
};
export const prevMonth = (m) => { const [y, mo] = m.split('-').map(Number); const d = new Date(y, mo - 2, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };

export function ensureLedger(state) {
  if (!state.ledger || typeof state.ledger !== 'object') state.ledger = { months: {} };
  if (!state.ledger.months) state.ledger.months = {};
  return state.ledger;
}

/** Every account the ledger knows: holdings (assets), cards and loans (owed). */
export function accounts(state) {
  return [
    ...state.holdings.map((h) => ({ key: `h:${h.id}`, name: h.name, type: h.type, owed: false, value: holdingValue(h), ref: h })),
    ...state.cards.map((c) => ({ key: `c:${c.id}`, name: c.name || c.bank || 'Card', type: 'card', owed: true, value: +c.outstanding || 0, ref: c })),
    ...state.liabilities.map((l) => ({ key: `l:${l.id}`, name: l.name, type: 'loan', owed: true, value: +l.outstanding || 0, ref: l })),
  ];
}

/** Record today's value of every account as this month's closing value (earlier months are left alone). */
export function snapshotMonth(state, todayIso) {
  const L = ensureLedger(state);
  const m = ym(todayIso);
  const rec = (L.months[m] ||= {});
  for (const a of accounts(state)) {
    const e = (rec[a.key] ||= {});
    // a statement dated later than today's live value (should not happen) wins; otherwise the live value is the latest
    if (e.src === 'statement' && e.date > todayIso) continue;
    e.end = Math.round(a.value * 100) / 100;
    e.date = todayIso;
    e.src ||= 'snapshot';
  }
  return L;
}

/**
 * Store a parsed statement against one account. parsed.months: {'YYYY-MM': {...}} as statements.js returns.
 * A month already in the ledger for this account is replaced, not added to.
 */
export function applyStatement(state, key, parsed) {
  const L = ensureLedger(state);
  const months = Object.keys(parsed.months || {}).sort();
  for (const m of months) {
    const p = parsed.months[m];
    const rec = (L.months[m] ||= {});
    const keep = rec[key] || {};
    const e = { src: 'statement', date: p.endDate || p.statementDate || `${m}-28` };
    if (p.statementDate) e.stmtDate = p.statementDate;
    for (const k of ['end', 'added', 'withdrawn', 'interest', 'credits', 'debits', 'cats', 'incomeCats', 'bill', 'minDue', 'dueDate', 'spend', 'paid']) if (p[k] != null) e[k] = p[k];
    if (parsed.kind === 'card' && p.bill != null) e.end = p.bill;
    if (parsed.itemised) e.itemised = true; // its transactions live in state.txns
    // flows-only statements, and ones older than the figure we already have, keep that figure
    if (keep.end != null && (e.end == null || (keep.src === 'statement' && keep.date > e.date))) { e.end = keep.end; if (keep.date > e.date) e.date = keep.date; }
    rec[key] = e;
  }
  return months;
}

/**
 * Join a new statement's rows ({date, type, amount}) to an account's history: days the statement covers are replaced;
 * on its first and last day, rows only the earlier statement had are kept when that one reaches further.
 */
export function mergeRows(old = [], rows) {
  if (!rows.length) return old;
  const ds = rows.map((c) => c.date).sort(), from = ds[0], to = ds[ds.length - 1], left = [...rows];
  const before = old.some((c) => c.date < from), after = old.some((c) => c.date > to);
  const kept = old.filter((c) => {
    if (c.date < from || c.date > to) return true;
    const i = left.findIndex((r) => r.date === c.date && r.type === c.type && Math.abs(r.amount - c.amount) < 0.011);
    if (i >= 0) { left.splice(i, 1); return false; }
    return (before && c.date === from) || (after && c.date === to);
  });
  return [...kept, ...rows].sort((a, b) => (a.date < b.date ? 1 : -1));
}

/** Money put in during a month, from the joined history: a later statement that covers only part of it cannot lower it. */
export function refreshAdded(state, key, rows, months) {
  const L = ensureLedger(state);
  for (const m of months || []) {
    const byDay = {};
    for (const c of rows || []) if (c.type === 'in' && ym(c.date) === m) { const k = /after charges/i.test(c.what || '') ? 'net' : 'gross'; (byDay[c.date] ||= { net: 0, gross: 0 })[k] += c.amount; }
    const sum = Object.values(byDay).reduce((a, d) => a + (d.gross || d.net), 0); // one premium told by two documents counts once
    if (sum > 0 && L.months[m]?.[key]) L.months[m][key].added = Math.round(sum * 100) / 100;
  }
}

/** Sorted list of months that have any record, plus the current month. */
export function ledgerMonths(state, todayIso) {
  const L = ensureLedger(state);
  const set = new Set(Object.keys(L.months));
  for (const t of state.txns || []) set.add(ym(t.date));
  if (todayIso) set.add(ym(todayIso));
  return [...set].sort();
}

/** The last known closing value of an account at or before month m. */
function endAt(L, key, m) {
  const ms = Object.keys(L.months).filter((x) => x <= m).sort().reverse();
  for (const x of ms) {
    const e = L.months[x][key];
    if (e && e.end != null) return { end: e.end, month: x };
  }
  return null;
}

/** Money put into / taken out of a holding in month m, from its imported transactions when no statement says. */
function flowsFromTxns(h, m) {
  let added = 0, withdrawn = 0;
  for (const t of h?.txns || []) {
    if (ym(t.date) !== m) continue;
    if (+t.amount > 0) added += +t.amount; else withdrawn += -(+t.amount);
  }
  return { added, withdrawn };
}

const add = (into, from) => { for (const [k, v] of Object.entries(from || {})) into[k] = (into[k] || 0) + v; return into; };

export const CARD_BILL = 'Credit card bill';
/** Everything the Monthly page shows for one month. */
export function monthView(state, m) {
  const L = ensureLedger(state);
  const p = prevMonth(m);
  const rec = L.months[m] || {};
  const rows = [];
  let nw = 0, nwPrev = 0, nwKnown = false, prevKnown = false;
  let putIn = 0, takenOut = 0, ownPutIn = 0, hasBank = (state.txns || []).some((t) => t.src !== 'hand' && t.acct.startsWith('h:') && t.date.startsWith(m));
  // like-for-like: only accounts with a figure in both months count towards the change
  let cashChange = 0, growth = 0;
  let likeCur = 0, likePrev = 0, likeNet = 0, newlyTracked = 0, likeCount = 0, complete = true;
  const spendCats = {}, incomeCats = {};
  let moneyIn = 0, bankInvested = 0;
  const bills = [];
  for (const a of accounts(state)) {
    const e = rec[a.key];
    const cur = endAt(L, a.key, m);
    const prev = endAt(L, a.key, p);
    const sign = a.owed ? -1 : 1;
    if (cur) { nw += sign * cur.end; nwKnown = true; } else complete = false;
    if (prev) { nwPrev += sign * prev.end; prevKnown = true; }
    if (cur && prev) { likeCur += sign * cur.end; likePrev += sign * prev.end; likeCount++; } else if (cur) newlyTracked += sign * cur.end;
    let added = 0, withdrawn = 0;
    const isBank = a.type === 'cash';
    if (!a.owed && !isBank) {
      if (e && (e.added != null || e.withdrawn != null)) { added = +e.added || 0; withdrawn = +e.withdrawn || 0; } else ({ added, withdrawn } = flowsFromTxns(a.ref, m));
      putIn += added; takenOut += withdrawn;
      if (a.type !== 'epf' && a.type !== 'insurance') ownPutIn += added; // PF leaves before your pay arrives; a premium is already in spending
      if (cur && prev) likeNet += added - withdrawn;
    }
    if (isBank && e && !e.itemised) {
      if (e.cats) hasBank = true;
      add(incomeCats, e.incomeCats);
      moneyIn += Object.entries(e.incomeCats || {}).filter(([k]) => !/transfer/i.test(k)).reduce((s, [, v]) => s + v, 0);
      for (const [k, v] of Object.entries(e.cats || {})) {
        if (k === 'Investments') bankInvested += v;
        if (!NOT_SPENDING.has(k)) spendCats[k] = (spendCats[k] || 0) + v;
      }
    }
    if (a.type === 'card' && e) {
      if (!e.itemised) add(spendCats, e.cats);
      if (e.bill != null) bills.push({ name: a.name, bill: e.bill, minDue: e.minDue, dueDate: e.dueDate, spend: e.spend, paid: e.paid });
    }
    const change = cur && prev ? sign * (cur.end - prev.end) : null;
    if (change != null) { if (isBank || a.owed) cashChange += change; else growth += change - added + withdrawn; }
    rows.push({
      key: a.key, name: a.name, type: a.type, owed: a.owed,
      end: cur ? cur.end : null, carried: cur ? cur.month !== m : false,
      prevEnd: prev ? prev.end : null,
      change, added, withdrawn,
      growth: change != null && !a.owed && !isBank ? change - added + withdrawn : null,
      src: e?.src || (cur ? 'carried' : ''),
    });
  }
  const flows = monthFlows(state, m);
  add(spendCats, flows.spendCats); add(incomeCats, flows.incomeCats);
  moneyIn += flows.moneyIn; bankInvested += flows.invested;
  // a card bill paid from the bank is not spending when the card's own purchases are here; without them it is all there is to go by
  const cardSeen = (state.txns || []).some((t) => t.acct.startsWith('c:') && (t.date.startsWith(m) || t.date.startsWith(p))) || [m, p].some((x) => Object.entries(L.months[x] || {}).some(([k, e]) => k.startsWith('c:') && (e.cats || e.spend)));
  const cardPaid = cardSeen ? 0 : (state.txns || []).reduce((a, t) => (t.date.startsWith(m) && t.amount < 0 && t.cat === 'Card payments' && !t.acct.startsWith('c:') ? a - t.amount : a), 0);
  if (cardPaid) spendCats[CARD_BILL] = cardPaid;
  const spending = Object.values(spendCats).reduce((s, v) => s + v, 0);
  // purchases in your order history that the bank side does not show (paid from the broker's wallet, or not recognised)
  const bought = Math.max(0, (state.orders || []).reduce((a, o) => (o.date.startsWith(m) ? a + (o.side === 'buy' ? 1 : -1) * o.units * o.price : a), 0));
  const invested = Math.max(hasBank ? bankInvested : ownPutIn || bankInvested, Math.round(bought * 100) / 100); // money that left your bank for investments
  return {
    month: m,
    netWorth: nwKnown ? nw : null,
    prevNetWorth: prevKnown ? nwPrev : null,
    change: likeCount ? likeCur - likePrev : null,
    putIn, takenOut, invested,
    putInLike: likeNet,
    growth: likeCount ? growth : null, // investments only: a fuller bank account is not growth
    cashChange: likeCount ? cashChange : null,
    newlyTracked: likeCount ? newlyTracked : 0,
    complete,
    moneyIn, spending,
    savedPct: moneyIn > 0 ? (moneyIn - spending) / moneyIn : null,
    spendCats: Object.entries(spendCats).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]),
    incomeCats,
    bills,
    rows,
  };
}

/** Month-end net worth for every month on record (carrying each account's last value forward). */
export function netWorthByMonth(state, todayIso) {
  return ledgerMonths(state, todayIso).map((m) => { const v = monthView(state, m); return { month: m, netWorth: v.netWorth, complete: v.complete }; })
    .filter((x) => x.netWorth != null);
}
