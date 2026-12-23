// Mutual-fund prices from the public AMFI list published with this site. Matching happens on the phone.
import { toIsoDate } from './importers.js';

/** AMFI's text file -> [[code, name, nav, date, isin, isin2]]; funds without a price in the last year are dropped. */
export function parseAmfi(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    const c = line.split(';');
    if (c.length < 6 || !/^\d+$/.test(c[0].trim())) continue;
    const nav = +c[4], date = toIsoDate(c[5]);
    if (!(nav > 0) || !date) continue;
    const isin = (x) => (/^IN[A-Z0-9]{10}$/.test(x.trim()) ? x.trim() : '');
    out.push([c[0].trim(), c[3].trim(), nav, date, isin(c[1]), isin(c[2])]);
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
