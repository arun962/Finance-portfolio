// A single mutual-fund folio's Statement of Account, as SBI Mutual Fund (CAMS) issues it and YONO downloads it:
// a "Summary of holdings" table (cost, units, NAV, value) and the transactions of each scheme.
import { segments, figures, times, dateIn } from './statements.js';
import { classify, toIsoDate } from './importers.js';

const CODE = /^([A-Z]{0,3}\d{1,4}[A-Z]{0,3})\s+(?=\S)/; // CAMS puts its scheme code first: "L103G SBI ..."
const tidy = (n) => n.replace(CODE, '').replace(/\s+/g, ' ').trim();
const same = (n) => tidy(n).toLowerCase().replace(/\b(plan|option|growth|fund)\b|[^a-z0-9]/g, '');

export function parseFolio(pages) {
  const L = pages.flatMap((p) => (Array.isArray(p) ? p : p.lines)).map((l) => { const segs = segments(l); return { segs, text: segs.map((s) => s.text).join('  ') }; }).filter((l) => l.segs.length);
  const all = L.map((l) => l.text).join('\n');
  const folio = (all.match(/folio\s*(?:number|no\.?)\s*[:\-]?\s*([\d/ ]{5,})/i) || [])[1]?.replace(/\s/g, '') || '';
  const per = all.match(/statement\s+period\s+(\S+)\s+to\s+(\S+)/i);
  const warnings = [], held = [], sections = new Map();
  let part = '', cur = null, total = null;
  for (let i = 0; i < L.length; i++) {
    const { segs, text } = L[i];
    if (/summary\s+of\s+holdings/i.test(text)) { part = 'summary'; continue; }
    if (/^(financial\s+transactions?\s*$|sip\s+registration)/i.test(text.trim())) { part = /^fin/i.test(text.trim()) ? 'txns' : ''; continue; }
    const f = figures(segs).map((x) => x.v);
    if (part === 'summary') {
      if (/^total\b/i.test(text.trim())) { if (f.length >= 2) total = { cost: f[0], value: f[f.length - 1] }; part = ''; continue; }
      const words = segs.filter((g) => /[A-Za-z]{3}/.test(g.text) && !dateIn(g.text)), navDate = segs.map((g) => dateIn(g.text)).find(Boolean);
      if (f.length >= 3 && navDate) {
        let hit = null;
        for (let u = 0; u < f.length && !hit; u++) for (let n = u + 1; n < f.length && !hit; n++) for (let v = n + 1; v < f.length && !hit; v++) if (f[u] > 0 && f[n] > 0 && times(f[v], f[u], f[n])) hit = { units: f[u], nav: f[n], value: f[v], cost: u > 0 ? f[u - 1] : null };
        if (!hit && f.length >= 4) { const k = f.slice(-4); hit = { cost: k[0], units: k[1], nav: k[2], value: k[3] }; if (hit.units > 0) warnings.push(`Units × NAV does not match the value for ${tidy(words.map((g) => g.text).join(' '))}. Compare it with the statement.`); }
        if (hit) held.push({ raw: words.map((g) => g.text).join(' '), navDate, ...hit });
      } else if (!f.length && held.length && words.length && segs[0].x0 < 60 && !/scheme\s+name|amount|^#/i.test(text)) held[held.length - 1].raw += ` ${text}`; // a long name wraps
      continue;
    }
    const isin = text.match(/ISIN\s*(?:code)?\s*[:\-]?\s*(INF[A-Z0-9]{9})/i);
    if (isin) {
      const raw = segs.map((g) => g.text).join(' ').replace(/ISIN.*/i, '').trim(), key = (raw.match(CODE) || [])[1] || same(raw);
      cur = sections.get(key) || { key, raw, isin: isin[1].toUpperCase(), open: null, rows: [] };
      sections.set(key, cur); part = 'txns'; continue;
    }
    if (part !== 'txns' || !cur) continue;
    if (/opening\s+balance/i.test(text)) { if (cur.open == null) cur.open = f[f.length - 1] ?? 0; continue; }
    const date = dateIn(segs[0].text), last = cur.rows[cur.rows.length - 1];
    if (!date) { if (/stamp\s+duty/i.test(text) && last && !last.duty && f.length) { last.duty = f[f.length - 1]; } continue; }
    if (f.length < 3) continue;
    const bal = f[f.length - 1], units = f[f.length - 2], prev = last ? last.bal : cur.open ?? 0;
    if (!f.slice(1, -2).some((n) => times(f[0], units, n))) continue; // registration notes and the like
    const what = segs.slice(1).filter((g) => /[A-Za-z]{3}/.test(g.text)).map((g) => g.text).join(' ') || segs[0].text.replace(/^\S+\s*/, '');
    cur.rows.push({ date, what, amount: Math.abs(f[0]), units: Math.abs(units), bal, out: bal < prev - 0.0005, duty: 0 });
  }
  const skipped = [], items = [];
  for (const h of held) {
    const name = tidy(h.raw), code = (h.raw.match(CODE) || [])[1];
    if (!(h.units > 0.0001)) { skipped.push(`${name} (no units left)`); continue; }
    const sec = sections.get(code) || [...sections.values()].find((s) => same(s.raw) === same(h.raw)) || null;
    const rows = sec?.rows || [], end = rows.length ? rows[rows.length - 1].bal : null;
    const from = toIsoDate(per?.[1]), upto = toIsoDate(per?.[2]), earlier = upto && upto < h.navDate && new Date(h.navDate) - new Date(upto) > 7 * 864e5; // rows of an older period, summary of today
    const open = rows.length ? Math.max(0, Math.round((rows[0].bal + (rows[0].out ? 1 : -1) * rows[0].units) * 1000) / 1000) : sec?.open;
    if (end != null && !earlier && Math.abs(end - h.units) > 0.01) warnings.push(`${name}: the transactions end at ${end} units but the summary shows ${h.units}; a row may have been missed.`);
    const money = (r) => Math.round((r.amount + (r.out ? 0 : r.duty)) * 100) / 100;
    items.push({
      importKey: `cas:${sec?.isin || code || name}:${folio}`, name, type: 'mutual_fund', assetClass: classify(name, sec?.isin || 'INF').assetClass,
      units: h.units, price: h.nav, value: h.value, invested: h.cost > 0 ? h.cost : null, isin: sec?.isin || '', schemeCode: '', navDate: h.navDate, folio,
      // a yearly return is only true when the history starts from zero units
      txns: rows.length && sec.open === 0 ? rows.map((r) => ({ date: r.date, amount: r.out ? -money(r) : money(r), units: r.out ? -r.units : r.units })) : [],
      ledger: rows.map((r) => ({ date: r.date, what: r.what, amount: money(r), type: r.out ? 'out' : 'in', units: r.units })),
      opening: open != null && (from || rows[0]?.date) ? { date: from || rows[0].date, units: open } : null,
      startDate: '', ownFolio: true, note: /regular/i.test(name) ? 'Regular plan (distributor commission)' : '',
    });
  }
  const sum = (k) => held.reduce((a, h) => a + (h[k] || 0), 0);
  if (total && (Math.abs(sum('value') - total.value) > 1 || Math.abs(sum('cost') - total.cost) > 1)) warnings.push(`The funds read add up to ₹${sum('value').toFixed(2)}, but the statement's total is ₹${total.value.toFixed(2)}. A fund may be missing.`);
  return { source: /\bSBI\b/.test(all) ? 'SBI Mutual Fund statement' : 'Mutual fund folio statement', period: per ? `${per[1]} to ${per[2]}` : '', items, skipped, warnings };
}
