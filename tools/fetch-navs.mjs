// Runs in the GitHub build, never on your phone: downloads AMFI's public price list for every mutual fund
// and publishes it with the site. The app then takes the whole list, so nobody sees which funds you hold.
import { writeFileSync } from 'node:fs';
import { parseAmfi } from '../js/navs.js';
const out = process.argv[2] || 'navs.json', site = process.argv[3];
const get = async (u) => { const r = await fetch(u, { signal: AbortSignal.timeout(40000), redirect: 'follow' }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.text(); };
for (const u of ['https://portal.amfiindia.com/spages/NAVAll.txt', 'https://www.amfiindia.com/spages/NAVAll.txt']) {
  try {
    const text = await get(u), funds = parseAmfi(text);
    if (funds.length < 1000) {
      const ls = text.split(/\r?\n/);
      console.log(`NAVs sample (${text.length} chars, ${ls.length} lines):`, JSON.stringify([...ls.slice(0, 4), ...ls.filter((l) => /^\d{5,6}/.test(l)).slice(0, 4)].map((l) => l.slice(0, 220))));
      throw new Error(`only ${funds.length} funds read`);
    }
    writeFileSync(out, JSON.stringify({ funds }));
    console.log(`NAVs: ${funds.length} funds from ${u}`); process.exit(0);
  } catch (e) { console.warn(`NAVs: ${u} failed: ${e.message}`); }
}
try { writeFileSync(out, await get(`${site}navs.json`)); console.warn('::warning::NAVs: kept the list already published'); } catch { writeFileSync(out, '{"funds":[]}'); console.warn('::warning::NAVs: no list available'); }
