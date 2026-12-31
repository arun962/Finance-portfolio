// Capital gains on shares and equity funds: what was booked, what is waiting, and how much more can be booked
// inside the yearly tax-free limit. Units are sold oldest first (FIFO), the way funds and demat accounts do it.
import { holdingValue, hasCost } from './insights.js';
import { fyStart, fyLabel } from './analytics.js';
import { addMonths } from './remind.js';

// Listed shares and equity-oriented funds. Checked for 2026-27; review after each Budget.
export const RULES = { checked: '2026-04-01', long: 12.5, short: 20, months: 12 };
/** Long-term gains up to this are free, for all shares and equity funds together. */
export const limitFor = (fy) => (fy >= '2024-04-01' ? 125000 : 100000);
const r2 = (n) => Math.round(n * 100) / 100;
const KINDS = ['mutual_fund', 'stock', 'etf'];
const ELSS = /\belss\b|tax\s?saver|tax\s?saving|long term equity fund|tax relief/i;
const UNSURE = /multi.?asset|balanced|hybrid|equity savings|arbitrage|asset allocat|fund of funds?|\bfof\b|overseas|international|global|nasdaq|s&p|\bus\b|world|children|retirement|solution/i;

const nameKey = (n) => String(n || '').toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-z0-9]+/g, ' ').split(' ').filter((w) => w && !['fund', 'plan', 'option', 'growth', 'the', 'scheme', 'ltd', 'limited'].includes(w)).join(' ');
const folioKey = (f) => String(f || '').replace(/\D/g, '').replace(/^0+/, '').slice(0, 10);

/** 'equity' (the rules above), 'other' (taxed another way), or 'ask' when the name does not settle it. */
export function taxKind(state, key, x) {
  const set = state.settings?.taxKinds?.[key];
  if (set) return set;
  if (x.type === 'stock') return 'equity';
  if (UNSURE.test(x.name)) return 'ask';
  return x.assetClass === 'equity' ? 'equity' : 'other';
}

// ---------- order history ----------
const same = (a, b) => a.date === b.date && a.side === b.side && Math.abs(a.units - b.units) < 0.0006 && Math.abs(a.price - b.price) < 0.011 && (a.isin && b.isin ? a.isin === b.isin : nameKey(a.name) === nameKey(b.name)) && folioKey(a.folio) === folioKey(b.folio);
/** The rows not stored yet. Two equal purchases on one day are both kept; the same file twice adds nothing. */
export function newOrders(state, rows) {
  const left = [...(state.orders || [])];
  return rows.filter((r) => { const i = left.findIndex((o) => same(o, r)); if (i < 0) return true; left.splice(i, 1); return false; });
}
export function addOrders(state, rows, newId) {
  const add = newOrders(state, rows);
  state.orders = [...(state.orders || []), ...add.map((r) => ({ id: newId(), ...r }))].sort((a, b) => (a.date < b.date ? -1 : 1));
  return add.length;
}
/** Orders grouped by what they are for, each tied to the holding it belongs to when there is one. */
export function orderGroups(state, orders = state.orders || []) {
  const groups = new Map();
  for (const o of orders) {
    const mine = state.holdings.filter((h) => KINDS.includes(h.type) && ((o.isin && h.isin ? h.isin === o.isin : nameKey(h.name) === nameKey(o.name)) || h.orderNames?.includes(nameKey(o.name))));
    const f = folioKey(o.folio), fits = mine.filter((h) => !f || !folioKey(h.folio) || folioKey(h.folio) === f);
    const h = (f && fits.find((x) => folioKey(x.folio) === f)) || fits.find((x) => !x.ledger?.length) || fits[0] || null;
    const key = h ? h.id : `o:${o.isin || nameKey(o.name)}`;
    if (!groups.has(key)) groups.set(key, { key, holding: h, name: h?.name || o.name, type: h?.type || o.kind, assetClass: h?.assetClass || o.assetClass, rows: [] });
    groups.get(key).rows.push(o);
  }
  return [...groups.values()];
}

const alike = (a, b) => { const A = new Set(nameKey(a).split(' ')), B = new Set(nameKey(b).split(' ')), both = [...A].filter((w) => B.has(w)).length; return both / (A.size + B.size - both); };
/**
 * Make investments follow the order history: what you still hold but never added becomes a holding, and holdings whose
 * purchases added up before take in newer orders. A fund that may already be there under another name is asked about.
 */
export function syncOrders(state, newId, added = []) {
  const fresh = new Set(added), out = { made: [], updated: [], ask: [] };
  const known = orderGroups(state), withOrders = new Set(known.map((g) => g.holding).filter(Boolean));
  for (const g of known) {
    const f = fifo(g.rows, { share: g.type === 'stock' }), held = f.lots.reduce((a, l) => a + l.units, 0), cost = r2(f.lots.reduce((a, l) => a + l.units * l.cost, 0)), last = g.rows[g.rows.length - 1];
    const h = g.holding;
    if (h?.fromOrders) {
      if (f.over > 0.0005) continue;
      if (held < 0.0005) { state.holdings = state.holdings.filter((x) => x !== h); continue; }
      if (Math.abs(h.units - held) > 0.0005) { h.units = r2(held * 1000) / 1000; h.invested = cost; out.updated.push(h.name); }
      if (h.type !== 'mutual_fund' && last.date >= (h.navDate || '')) { h.price = last.price; h.navDate = last.date; }
      continue;
    }
    if (h) {
      const news = g.rows.filter((r) => fresh.has(r)), old = g.rows.filter((r) => !fresh.has(r)), upto = old.reduce((a, r) => (r.date > a ? r.date : a), '');
      if (!news.length || !old.length || news.some((r) => r.date <= upto) || !historyOf(h, old)?.ok || historyOf(h, g.rows)?.ok) continue;
      const before = fifo(old, { share: h.type === 'stock' }), was = before.lots.reduce((a, l) => a + l.units, 0);
      if (before.over > 0.0005 || f.over > 0.0005 || Math.abs(was - h.units) > 0.02) continue;
      h.units = r2(held * 1000) / 1000; h.invested = cost; out.updated.push(h.name);
      continue;
    }
    if (f.over > 0.0005 || held < 0.0005) continue;
    const free = state.holdings.filter((x) => KINDS.includes(x.type) && !withOrders.has(x) && !(g.rows[0].isin && x.isin && g.rows[0].isin !== x.isin));
    const twin = free.filter((x) => Math.abs(x.units - held) <= Math.max(0.002, held * 0.0002) && alike(x.name, g.name) >= 0.3);
    if (twin.length === 1) { (twin[0].orderNames ||= []).push(nameKey(g.name)); withOrders.add(twin[0]); continue; }
    const like = free.filter((x) => alike(x.name, g.name) >= 0.5).sort((a, b) => alike(b.name, g.name) - alike(a.name, g.name))[0];
    if (like && !(state.settings.separate || []).includes(nameKey(g.name))) { out.ask.push({ name: g.name, key: nameKey(g.name), like: like.name, id: like.id }); continue; }
    const made = { id: newId(), name: g.name, type: KINDS.includes(g.type) ? g.type : 'mutual_fund', assetClass: g.assetClass || 'equity', units: r2(held * 1000) / 1000, price: last.price, value: 0, invested: cost, isin: g.rows[0].isin || '', schemeCode: '', navDate: last.date, startDate: '', txns: [], fromOrders: true };
    state.holdings.push(made); withOrders.add(made); out.made.push(made.name);
  }
  return out;
}

// ---------- oldest units first ----------
/** rows: [{date, side, units, price (per unit), folio}]. `opening`: units already there at the start, bought on unknown days. */
export function fifo(rows, { opening = null, share = false } = {}) {
  const lots = [], sales = [];
  let over = 0;
  for (const f of new Set([...rows.map((r) => folioKey(r.folio)), ...(rows.length ? [] : [''])])) {
    const mine = [];
    if (opening?.units > 0.0005) mine.push({ date: opening.date, units: opening.units, cost: null, before: true });
    const byDay = {};
    for (const r of rows) if (folioKey(r.folio) === f) (byDay[r.date] ||= []).push(r);
    for (const d of Object.keys(byDay).sort()) {
      const sum = (s) => byDay[d].filter((r) => r.side === s).reduce((a, r) => ({ units: a.units + r.units, value: a.value + r.units * r.price }), { units: 0, value: 0 });
      const buy = sum('buy'), sell = sum('sell');
      // shares bought and sold the same day never reach the demat account: that is trading income, not a capital gain
      const day = share ? Math.min(buy.units, sell.units) : 0, buyAt = buy.units ? buy.value / buy.units : 0, sellAt = sell.units ? sell.value / sell.units : 0;
      if (buy.units - day > 0.0005) mine.push({ date: d, units: buy.units - day, cost: buyAt });
      let need = sell.units - day;
      while (need > 0.0005 && mine.length) {
        const l = mine[0], u = Math.min(need, l.units);
        const known = l.cost != null;
        sales.push({ date: d, buyDate: l.date, before: !!l.before, units: u, price: sellAt, gain: known ? r2(u * (sellAt - l.cost)) : null, long: isLong(l.date, d) ? true : l.before ? null : false });
        l.units -= u; need -= u;
        if (l.units < 0.0005) mine.shift();
      }
      if (need > 0.0005) over += need;
    }
    lots.push(...mine);
  }
  return { lots: lots.sort((a, b) => (a.date < b.date ? -1 : 1)), sales, over };
}
export const isLong = (bought, on) => on > addMonths(bought, RULES.months);

/** Purchase history of one holding, from whichever source adds up to the units held today. */
export function historyOf(h, orders) {
  const fromTxns = (after) => (h.txns || []).filter((t) => +t.units && t.date > after).map((t) => ({ date: t.date, side: t.units > 0 ? 'buy' : 'sell', units: Math.abs(t.units), price: Math.abs(t.amount / t.units), folio: '' }));
  const led = (h.ledger || []).filter((r) => r.units > 0 && r.type !== 'charge').map((r) => ({ date: r.date, side: r.type === 'out' ? 'sell' : 'buy', units: r.units, price: r.amount / r.units, folio: '' }));
  const tries = [];
  const consider = (rows, opening, src) => {
    if (!rows.length && !opening) return;
    const last = rows.reduce((a, r) => (r.date > a ? r.date : a), opening?.date || '');
    for (const more of [[], fromTxns(last)]) {
      const f = fifo([...rows, ...more], { opening, share: h.type === 'stock' }), held = f.lots.reduce((a, l) => a + l.units, 0);
      tries.push({ ...f, src, held, first: rows.reduce((a, r) => (!a || r.date < a ? r.date : a), ''), ok: f.over < 0.0005 && Math.abs(held - h.units) <= Math.max(0.02, h.units * 0.0002) });
      if (!more.length) break;
    }
  };
  if (h.opening || led.length) consider(led, h.opening || null, 'statement');
  if (orders?.length) consider(orders.map((o) => ({ ...o, folio: h.folio ? '' : o.folio })), null, 'orders');
  consider(fromTxns(''), null, 'typed');
  if (!tries.some((t) => t.ok) && orders?.length && hasCost(h) && h.units > 0) {
    const rows = orders.map((o) => ({ ...o, folio: '' })), net = rows.reduce((a, o) => a + (o.side === 'buy' ? o.units : -o.units), 0), plain = fifo(rows, { share: h.type === 'stock' });
    const cost = plain.lots.reduce((a, l) => a + l.units * l.cost, 0), k = h.units / net;
    if (h.type === 'stock' && !(plain.over > 0.0005) && k > 1.05 && Math.abs(k * 20 - Math.round(k * 20)) < 0.01 && Math.abs(cost - h.invested) <= h.invested * 0.01) {
      // same money, more shares: a split or bonus
      tries.push({ ...plain, lots: plain.lots.map((l) => ({ ...l, units: l.units * k, cost: l.cost / k })), src: 'orders', held: h.units, first: rows[0].date, ok: true, split: k });
    } else if (h.units - net > 0.0005) {
      // the file starts after your first purchase: the older units carry the rest of what you paid
      const n = tries.length; consider(rows, { date: rows.reduce((a, r) => (!a || r.date < a ? r.date : a), ''), units: h.units - net }, 'orders');
      const t = tries[n], late = t?.lots.filter((l) => !l.before).reduce((a, l) => a + l.units * l.cost, 0);
      if (t?.ok && h.invested - late <= 0 && t.lots.some((l) => l.before)) t.ok = false;
      if (t) t.older = true;
    }
  }
  const best = tries.find((t) => t.ok) || tries.sort((a, b) => Math.abs(a.held - h.units) - Math.abs(b.held - h.units))[0];
  if (!best) return null;
  // units from before the first statement: their cost is what is left of the total cost
  const old = best.lots.filter((l) => l.before), oldUnits = old.reduce((a, l) => a + l.units, 0);
  if (best.ok && old.length && hasCost(h)) {
    const rest = h.invested - best.lots.filter((l) => !l.before).reduce((a, l) => a + l.units * l.cost, 0);
    if (rest > 0) old.forEach((l) => { l.cost = rest / oldUnits; });
  }
  return best;
}

/** Selling from the oldest unit on: the steps that are long-term, unlocked and of known cost. */
function sellable(h, lots, today) {
  const locked = ELSS.test(h.name), price = +h.price, out = [];
  for (const l of lots) {
    if (l.cost == null || !isLong(l.date, today) || (locked && today <= addMonths(l.date, 36))) break;
    out.push({ units: l.units, each: price - l.cost });
  }
  return out;
}
/** The fewest units, oldest first, that book up to `room` of gain. */
export function harvest(h, lots, today, room = Infinity) {
  let units = 0, gain = 0, best = { units: 0, gain: 0 };
  const whole = h.type === 'stock' || h.type === 'etf', step = whole ? 1 : 1000;
  for (const s of sellable(h, lots, today)) {
    const full = s.units * s.each;
    if (s.each > 0 && gain + full >= room) {
      const u = Math.floor((units + (room - gain) / s.each) * step) / step, g = gain + (u - units) * s.each;
      if (u > 0 && g > best.gain) best = { units: u, gain: g };
      return { units: best.units, gain: r2(best.gain), value: r2(best.units * h.price) };
    }
    units += s.units; gain += full;
    if (gain > best.gain) best = { units, gain };
  }
  return { units: r2(best.units * 1000) / 1000, gain: r2(best.gain), value: r2(best.units * h.price) };
}

export function gainsView(state, today) {
  const groups = orderGroups(state), byId = new Map(groups.map((g) => [g.key, g])), fy = fyStart(today), items = [], sold = [], strangers = [];
  for (const h of state.holdings) {
    if (!KINDS.includes(h.type) || !(+h.units > 0) || !(+h.price > 0)) continue;
    const kind = taxKind(state, h.id, h), hist = historyOf(h, byId.get(h.id)?.rows);
    const it = { h, kind, status: !hist ? 'none' : hist.ok ? 'ok' : 'gap', held: hist?.held, long: 0, short: 0, unknown: 0, est: false, next: null, older: !!hist?.ok && !!hist.older, first: hist?.first, split: hist?.split, stale: !!h.fromOrders && h.type !== 'mutual_fund' };
    if (hist?.ok) {
      for (const l of hist.lots) {
        const lt = isLong(l.date, today);
        if (l.cost == null || (l.before && !lt)) { it.unknown += l.units; continue; }
        const g = l.units * (h.price - l.cost);
        if (l.before) it.est = true;
        if (lt) it.long += g; else { it.short += g; it.next ||= { date: addMonths(l.date, RULES.months), units: l.units, gain: r2(g) }; }
      }
      it.long = r2(it.long); it.short = r2(it.short); it.lots = hist.lots; it.can = kind === 'equity' ? harvest(h, hist.lots, today) : { units: 0, gain: 0, value: 0 };
    }
    if (hist && hist.over < 0.0005) for (const s of hist.sales) sold.push({ ...s, name: h.name, key: h.id, kind });
    items.push(it);
  }
  for (const g of groups) {
    if (g.holding && items.some((i) => i.h === g.holding)) continue;
    const f = fifo(g.rows, { share: g.type === 'stock' }), kind = taxKind(state, g.key, g);
    if (f.over > 0.0005) { strangers.push({ name: g.name, why: 'more was sold than bought, so older orders are missing' }); continue; }
    for (const s of f.sales) sold.push({ ...s, name: g.name, key: g.key, kind });
    if (f.lots.reduce((a, l) => a + l.units, 0) > 0.01) strangers.push({ name: g.name, why: 'still held in the order file but not in your investments' });
  }
  const other = +state.settings?.otherGains?.[fy] || 0, year = (from) => {
    const list = sold.filter((s) => fyStart(s.date) === from), eq = list.filter((s) => s.kind === 'equity' && s.gain != null && s.long != null);
    return { fy: from, label: fyLabel(from), list, long: r2(eq.filter((s) => s.long).reduce((a, s) => a + s.gain, 0) + (from === fy ? other : 0)), short: r2(eq.filter((s) => !s.long).reduce((a, s) => a + s.gain, 0)), unclear: list.filter((s) => s.kind === 'ask' || s.gain == null || s.long == null).length };
  };
  const now = year(fy), limit = limitFor(fy), net = now.long + Math.min(0, now.short); // a short-term loss comes off long-term gains, never the other way round
  const room = r2(Math.max(0, limit - net));
  const plan = [];
  let left = room;
  for (const i of items.filter((x) => x.can?.gain > 0).sort((a, b) => b.can.gain / b.can.value - a.can.gain / a.can.value)) { // most gain for the least selling first
    if (left < 1) break;
    const p = harvest(i.h, i.lots, today, left);
    if (p.gain >= 1) { plan.push({ h: i.h, est: i.est, ...p }); left -= p.gain; }
  }
  return {
    fy, label: fyLabel(fy), until: `${+fy.slice(0, 4) + 1}-03-31`, limit, room, other, now, plan, booked: r2(plan.reduce((a, p) => a + p.gain, 0)), items, strangers,
    tax: r2(Math.max(0, net - limit) * RULES.long / 100 + Math.max(0, now.short) * RULES.short / 100),
    past: [...new Set(sold.map((s) => fyStart(s.date)))].filter((x) => x < fy).sort().reverse().map(year),
    has: items.some((i) => i.status === 'ok') || sold.length > 0,
    rulesOld: fy > RULES.checked, value: items.reduce((a, i) => a + holdingValue(i.h), 0),
  };
}
