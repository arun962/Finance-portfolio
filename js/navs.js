// Mutual-fund prices from the public AMFI list published with this site. Matching happens on the phone.
import { toIsoDate } from './importers.js';

/** AMFI's text file -> [[code, name, nav, date, isin, isin2]]; funds without a price in the last year are dropped. */
export function parseAmfi(text) {
  const out = [];
  let ix = { code: 0, i1: 1, i2: 2, name: 3, plan: -1, option: -1, nav: 4, date: 5 };
  const isin = (x) => (/^IN[A-Z0-9]{10}$/.test((x || '').trim()) ? x.trim() : '');
  for (const line of String(text).split(/\r?\n/)) {
    const c = line.split(';').map((x) => x.trim());
    if (/^scheme code$/i.test(c[0])) { // the columns have changed before, so find them by heading
      const at = (re) => c.findIndex((h) => re.test(h));
      ix = { code: 0, i1: at(/payout|growth/i), i2: at(/reinvest/i), name: at(/scheme name/i), plan: at(/^plan$/i), option: at(/^option$/i), nav: at(/net asset value|^nav$/i), date: at(/^date$/i) };
      continue;
    }
    if (!/^\d+$/.test(c[0])) continue;
    const nav = +c[ix.nav], date = toIsoDate(c[ix.date]);
    if (!(nav > 0) || !date) continue;
    const extra = [c[ix.plan], c[ix.option]].filter((x) => x && x !== '-' && !c[ix.name].toLowerCase().includes(x.toLowerCase()));
    out.push([c[0], [c[ix.name], ...extra].join(' - '), nav, date, isin(c[ix.i1]), isin(c[ix.i2])]);
  }
  const newest = out.reduce((a, f) => (f[3] > a ? f[3] : a), '');
  return out.filter((f) => new Date(newest) - new Date(f[3]) < 365 * 86400000);
}

const nameKey = (n) => [...new Set(String(n).toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-z0-9]+/g, ' ').split(' ').filter((w) => w && !['fund', 'plan', 'option', 'the', 'scheme'].includes(w)))].sort().join(' ');

export function navIndex(funds) {
  const code = new Map(), isin = new Map(), name = new Map();
  for (const f of funds) {
    code.set(f[0], f);
    for (const i of [f[4], f[5]]) if (i) isin.set(i, f);
    const k = nameKey(f[1]); name.set(k, name.has(k) ? null : f); // two funds, one name: never guess
  }
  return { funds, find: (h) => code.get(String(h.schemeCode || '')) || isin.get(h.isin) || name.get(nameKey(h.name)) || null };
}

/** Put the newest price on every mutual fund that can be matched with certainty. Never replaces a newer price. */
export function applyNavs(state, index) {
  let updated = 0, unmatched = 0;
  for (const h of state.holdings) {
    if (h.type !== 'mutual_fund' || !(+h.units > 0)) continue;
    const f = index.find(h);
    if (!f) { unmatched++; continue; }
    h.schemeCode = f[0];
    if (!h.navDate || f[3] >= h.navDate) { h.price = f[2]; h.navDate = f[3]; updated++; }
  }
  return { updated, unmatched };
}

export function searchFunds(index, q, limit = 15) {
  const w = q.toLowerCase().split(/\s+/).filter(Boolean), out = [];
  for (const f of index.funds) { const n = f[1].toLowerCase(); if (w.every((x) => n.includes(x))) { out.push(f); if (out.length >= limit) break; } }
  return out;
}
