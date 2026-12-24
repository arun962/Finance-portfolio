// Ruled tables inside a page picture. A table with thirty narrow columns cannot be read a line at a time, so its
// ruling is found first and every cell is then recognised on its own, enlarged.

/** Ruled rows of a page: [{y0, y1, cells: [{x0, x1}]}] in pixels, rows with fewer than `min` cells left out. */
export function ruledRows({ data, width: W, height: H }, min = 6) {
  const ink = new Uint8Array(W * H);
  for (let i = 0; i < ink.length; i++) ink[i] = data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2] < 520 ? 1 : 0;
  const lineY = [];
  for (let y = 1; y < H - 1; y++) {
    let run = 0, gap = 0, best = 0;
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (ink[i] || ink[i - W] || ink[i + W]) { run += gap + 1; gap = 0; if (run > best) best = run; } else if (++gap > 3) { run = 0; gap = 0; }
    }
    if (best > W * 0.35) lineY.push(y);
  }
  const group = (a) => a.reduce((g, v) => { const l = g[g.length - 1]; if (l && v - l[1] <= 2) l[1] = v; else g.push([v, v]); return g; }, []);
  const ys = group(lineY), rows = [];
  for (let k = 0; k + 1 < ys.length; k++) {
    const y0 = ys[k][1] + 1, y1 = ys[k + 1][0] - 1, h = y1 - y0;
    if (h < 8 || h > H * 0.4) continue;
    const xs = [];
    for (let x = 1; x < W - 1; x++) {
      let n = 0;
      for (let y = y0; y <= y1; y++) { const i = y * W + x; if (ink[i] || ink[i - 1] || ink[i + 1]) n++; }
      if (n >= (h + 1) * 0.95) xs.push(x);
    }
    const v = group(xs), cells = [];
    for (let j = 0; j + 1 < v.length; j++) if (v[j + 1][0] - v[j][1] > 6) cells.push({ x0: v[j][1] + 1, x1: v[j + 1][0] - 1 });
    rows.push({ y0, y1, cells });
  }
  return rows.some((r) => r.cells.length >= min) ? rows.filter((r) => r.cells.length > 1) : [];
}

/** The box around the ink of one cell, ruling excluded, or null when the cell is empty. */
export function inkBox({ data, width: W, height: H }) {
  let x0 = W, x1 = -1, y0 = H, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; if (data[i] + data[i + 1] + data[i + 2] < 420) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } }
  return x1 < x0 || (x1 - x0 < 2 && y1 - y0 < 2) ? null : { x0, x1, y0, y1 };
}

/** A lone "0", which recognition tends to miss: one rounded shape, hollow all the way down its middle. */
export function isZero({ data, width: W }, b) {
  const w = b.x1 - b.x0 + 1, h = b.y1 - b.y0 + 1;
  if (w / h > 0.95 || w / h < 0.4 || h < 6) return false;
  const dark = (x, y) => { const i = (Math.round(y) * W + Math.round(x)) * 4; return data[i] + data[i + 1] + data[i + 2] < 420; };
  const cx = b.x0 + (w - 1) / 2;
  for (let q = 0.3; q <= 0.7; q += 0.05) {
    const y = b.y0 + (h - 1) * q;
    if (dark(cx, y)) return false;
    let l = false, r = false;
    for (let x = b.x0; x < cx; x++) if (dark(x, y)) l = true;
    for (let x = Math.ceil(cx); x <= b.x1; x++) if (dark(x, y)) r = true;
    if (!l || !r) return false;
  }
  return true;
}

const NAV = /\b[nwmhk][ao][vyw]\b/i;
/** Where the NAV / Units heading row starts its pairs, or -1. Small print turns "NAV" into "WAV" or "NAY". */
export function navStart(cells) {
  const hits = cells.filter((c) => NAV.test(c.text)).length, units = cells.filter((c) => /unit/i.test(c.text)).length;
  return hits + units >= 4 && hits >= 1 ? cells.findIndex((c) => NAV.test(c.text)) : -1;
}

const number = (t) => { const s = String(t).replace(/\s/g, ''), m = s.match(/^(\()?-?[\d,]*\.?\d+\)?$/); return m ? (/^[-(]/.test(s) ? -1 : 1) * +s.replace(/[(),-]/g, '') : null; };
const OUT = /^(PR|AF|SF|PW|BCD|GCD|PCD|LD|ADM|SUR|CDA)$/, IN = /^(RP|TP|DEP|BON|LRI|FP|NB)$/;

/**
 * SBI Life's "Transaction cum unit statement": each fund has a NAV and a Units column, each row is one transaction.
 * Units left = opening balance and every later row; what cannot be read is counted, never guessed.
 */
export function unitTable(rows, dateIn) {
  const h = rows.findIndex((r) => navStart(r.cells) >= 0);
  if (h < 0) return null;
  const mid = (c) => (c.x0 + c.x1) / 2, head = rows[h].cells, funds = [];
  const start = navStart(head);
  head.forEach((c, i) => {
    if (i < start || (i - start) % 2 || !head[i + 1]) return; // NAV and Units take turns
    const at = (c.x0 + head[i + 1].x1) / 2;
    const name = rows.slice(0, h).map((r) => r.cells.find((x) => x.x0 <= at && x.x1 >= at)?.text || '').filter((t) => /[A-Za-z]{3}/.test(t)).pop() || '';
    funds.push({ name: name.replace(/\s+/g, ' ').trim() || `Fund ${funds.length + 1}`, nav: mid(c), units: mid(head[i + 1]), left: c.x0 });
  });
  if (!funds.length) return null;
  const first = funds[0].left, txns = [];
  const col = (re) => { const c = rows.slice(0, h + 1).flatMap((r) => r.cells).find((x) => mid(x) < first && x.x1 <= first + 2 && re.test(x.text)); return c ? mid(c) : null; };
  const amountX = col(/^amount/i), chargeX = col(/^charges?$/i);
  const dp = (t) => (String(t).match(/\.(\d+)/) || ['', ''])[1].length, slack = (t) => 0.51 * 10 ** -Math.max(2, dp(t)); // rounding in print; "99.9" is 99.90
  let printed = null, lost = 0;
  for (const r of rows.slice(h + 1)) {
    const lead = r.cells.filter((c) => mid(c) < first), date = lead.map((c) => dateIn(c.text.replace(/\s/g, ''))).find(Boolean), all = r.cells.map((c) => c.text).join(' ');
    if (!date) { if (/value|total/i.test(all)) printed = r.cells.map((c) => number(c.text)).filter((x) => x > 0).pop() ?? printed; else if (r.cells.length >= head.length - 1 && r.cells.filter((c) => c.ink).length > funds.length) lost++; continue; }
    const code = lead.map((c) => c.text.replace(/[^A-Za-z]/g, '').toUpperCase()).find((t) => /^[A-Z]{2,3}$/.test(t)) || '';
    const near = (x) => { const c = x == null ? null : lead.find((k) => k.x0 <= x && k.x1 >= x); return c ? number(c.text) : null; };
    const amount = amountX != null ? near(amountX) : lead.map((c) => number(c.text)).filter((x) => x != null).pop() ?? null, charge = near(chargeX);
    const get = (x) => { const c = r.cells.find((k) => k.x0 <= x && k.x1 >= x); return !c || !c.text || c.doubt ? { v: null, blank: !c || !c.ink } : { v: number(c.text), blank: false, slack: slack(c.text) }; };
    txns.push({ date, code, amount, charge, parts: funds.map((f) => ({ nav: get(f.nav), units: get(f.units) })) });
  }
  if (!txns.length) return null;
  // a price moves little within one statement, so a lost decimal point shows
  funds.forEach((f, i) => {
    const navs = txns.map((t) => t.parts[i].nav).filter((n) => n.v > 0), typical = navs.map((n) => n.v).sort((a, b) => a - b)[Math.floor((navs.length - 1) / 2)];
    for (const n of navs) for (const k of [10, 100, 1000, 10000, 100000]) if (n.v / typical > 5 && Math.abs(n.v / k / typical - 1) < 0.25) { n.v /= k; break; }
  });
  const signed = txns.some((t) => t.parts.some((p) => p.units.v < 0));
  let unread = lost, unclear = false;
  const bad = new Set(), left = funds.map(() => 0);
  for (const t of txns) {
    const sign = signed || t.code === 'OP' || IN.test(t.code) ? 1 : OUT.test(t.code) || t.amount < 0 ? -1 : null;
    let sum = 0, moved = false, miss = false, room = 0;
    t.parts.forEach((p, i) => {
      if (p.units.v == null && !p.units.blank) { miss = true; bad.add(i); return; }
      if (!p.units.v) return;
      moved = true; if (sign == null) unclear = true;
      left[i] = t.code === 'OP' ? p.units.v : left[i] + (sign ?? 1) * p.units.v;
      if (p.nav.v > 0) { sum += p.units.v * p.nav.v; room += p.units.slack * p.nav.v + p.nav.slack * Math.abs(p.units.v); } else if (!p.nav.blank) miss = true;
    });
    // the amount of a transaction is what its units cost: this proves the row was read right
    const a = Math.abs(t.amount || 0), g = Math.abs(t.charge || 0);
    t.proved = moved && [a, g, a - g].some((x) => x > 0 && Math.abs(Math.abs(sum) - x) <= Math.max(0.05, room, x * 0.0005));
    // units without a readable amount, or an amount without units, prove nothing
    if (miss || (t.code === 'OP' ? !moved && t.parts.some((p) => !p.units.blank && p.units.v == null) : !t.proved && (moved || t.amount || t.amount == null))) unread++;
  }
  const held = funds.map((f, i) => ({ name: f.name, units: Math.round(left[i] * 1e5) / 1e5, nav: txns.map((t) => t.parts[i].nav.v).filter((v) => v > 0).pop() || 0 })).filter((f) => Math.abs(f.units) > 0.001).map((f) => ({ ...f, value: Math.round(f.units * f.nav * 100) / 100 }));
  // the closing table under the transactions prints value, NAV and units: three figures that prove each other
  const closing = [];
  for (const r of rows.slice(h + 1)) {
    if (r.cells.length >= head.length - 1 || r.cells.some((c) => dateIn(c.text.replace(/\s/g, '')))) continue;
    const n = r.cells.map((c) => ({ v: number(c.text), slack: slack(c.text) })).filter((x) => x.v > 0);
    let hit = null;
    for (const v of n) for (const x of n) for (const y of n) if (!hit && v !== x && x !== y && v !== y && v.v > 100 && x.v !== 1 && y.v !== 1 && x.v !== 100 && y.v !== 100 && Math.abs(v.v - x.v * y.v) <= x.slack * y.v + y.slack * x.v + 0.01) hit = [v, x, y];
    if (!hit) continue;
    const off = (f, u, p) => Math.abs(f.units - u) / u + Math.abs(f.nav - p) / p, [v, x, y] = hit;
    const ways = [[x.v, y.v], [y.v, x.v]].flatMap(([u, p]) => (held.length ? held : [{ name: 'Fund', units: u, nav: Math.min(x.v, y.v) }]).map((f) => ({ f, u, p, d: off(f, u, p) }))).sort((q, w) => q.d - w.d)[0];
    const from = funds.map((f, i) => ({ f, nav: txns.map((t) => t.parts[i].nav.v).filter((q) => q > 0).pop() || 0 })).sort((q, w) => Math.abs(q.nav - ways.p) - Math.abs(w.nav - ways.p))[0];
    closing.push({ name: ways.d < 0.5 && held.length ? ways.f.name : from.f.name, units: ways.u, nav: ways.p, value: Math.round(v.v * 100) / 100 });
  }
  // one of the three misread: the printed value still stands if the transactions lead to nearly the same
  let loose = false;
  const at = rows.findIndex((r, i) => i > h && r.cells.some((c) => /(investment|fund)\s+value/i.test(c.text)));
  if (!closing.length && at > 0 && held.length === 1) {
    const f = held[0], v = rows.slice(at, at + 4).map((r) => number(r.cells[0].text)).find((x) => x > 100);
    if (v && f.value && Math.abs(v / f.value - 1) < 0.15) { closing.push({ ...f, value: Math.round(v * 100) / 100, nav: Math.round(v / f.units * 1e4) / 1e4 }); loose = true; }
  }
  const total = Math.round(held.reduce((a, f) => a + f.value, 0) * 100) / 100, date = txns.map((t) => t.date).sort().pop();
  const opened = txns.some((t) => t.code === 'OP');
  return { closing, loose, hasCharges: chargeX != null, funds: held, total, date, printed, opened, unread, unclear, badFunds: [...bad].map((i) => funds[i].name), txns: txns.map(({ parts, ...t }) => t) };
}
