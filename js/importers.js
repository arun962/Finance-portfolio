// Importers: casparser JSON (CAMS/KFintech and NSDL/CDSL statements), CSV and XLSX holdings reports,
// and broker tradebooks. Pure functions (no DOM), so they run in the browser and in Node tests.
// Nothing personal from a statement (PAN, email, address, mobile) is kept.

import { mergeRows } from './ledger.js';

// ---------- small parsers ----------

/** '₹1,23,456.70', '(500)', '-', '12.5%' -> number (NaN when empty). */
export function num(v) {
  if (typeof v === 'number') return v;
  if (v == null) return NaN;
  let s = String(v).trim();
  if (!s || s === '-' || s === '--') return NaN;
  const neg = /^\(.*\)$/.test(s);
  s = s.replace(/[₹$,%\s]|rs\.?|inr/gi, '').replace(/^\(|\)$/g, '');
  const n = parseFloat(s);
  return neg ? -n : n;
}

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n) => String(n).padStart(2, '0');

/** Many date shapes -> 'YYYY-MM-DD' (Indian day-first order for ambiguous dates). '' when unknown. */
export function toIsoDate(v) {
  if (v == null || v === '') return '';
  if (typeof v === 'number' || /^\d{5}(\.\d+)?$/.test(String(v).trim())) {
    const serial = Number(v);
    if (serial > 20000 && serial < 80000) { // Excel serial date
      const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86400000);
      return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
    }
    return '';
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (m) { const y = m[3].length === 2 ? 2000 + +m[3] : +m[3]; return `${y}-${pad(m[2])}-${pad(m[1])}`; }
  const month = (w) => MONTHS[w.slice(0, 3).toLowerCase()];
  m = s.match(/^(\d{1,2})[-\s/]([A-Za-z]{3,9})[-\s/,]+(\d{2,4})/);
  if (m && month(m[2])) return `${m[3].length === 2 ? 2000 + +m[3] : m[3]}-${pad(month(m[2]))}-${pad(m[1])}`;
  m = s.match(/^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})/);
  if (m && month(m[1])) return `${m[3]}-${pad(month(m[1]))}-${pad(m[2])}`;
  return '';
}

/** RFC-4180-ish CSV (quotes, escaped quotes, CRLF). Detects ; or tab separators too. */
export function parseCsv(text) {
  text = String(text).replace(/^﻿/, '');
  const first = text.split(/\r?\n/, 1)[0] || '';
  const sep = [',', ';', '\t'].map((c) => [c, first.split(c).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c !== ''));
}

// ---------- XLSX (zip + XML), no library ----------

const xmlDecode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d)).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/&amp;/g, '&');

async function inflateRaw(bytes) {
  const ds = new DecompressionStream('deflate-raw');
  const out = new Response(new Blob([bytes]).stream().pipeThrough(ds));
  return new Uint8Array(await out.arrayBuffer());
}

/** Reads the files of a zip archive: returns {name: Uint8Array}. Only names matching `want` are inflated. */
export async function unzip(buf, want = () => true) {
  const b = new Uint8Array(buf);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Not a valid .xlsx file (zip directory not found).');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const files = {};
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = dec.decode(b.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;
    if (!want(name)) continue;
    const lnlen = dv.getUint16(local + 26, true), lxlen = dv.getUint16(local + 28, true);
    const data = b.subarray(local + 30 + lnlen + lxlen, local + 30 + lnlen + lxlen + csize);
    files[name] = method === 0 ? data : await inflateRaw(data);
  }
  return files;
}

const colIndex = (ref) => { let n = 0; for (const ch of ref.replace(/\d+/g, '')) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };

/** First worksheet of an .xlsx as an array of rows (strings/numbers). */
export async function readXlsx(buf) {
  const files = await unzip(buf, (n) => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(n));
  const dec = new TextDecoder();
  const txt = (n) => (files[n] ? dec.decode(files[n]) : '');
  const shared = [];
  for (const si of txt('xl/sharedStrings.xml').match(/<si>[\s\S]*?<\/si>/g) || []) {
    shared.push(xmlDecode((si.match(/<t[^>]*>([\s\S]*?)<\/t>/g) || []).map((t) => t.replace(/<[^>]+>/g, '')).join('')));
  }
  // first sheet in workbook order
  let sheetPath = Object.keys(files).filter((n) => n.startsWith('xl/worksheets/')).sort()[0];
  const firstSheet = txt('xl/workbook.xml').match(/<sheet\b[^>]*r:id="([^"]+)"/);
  if (firstSheet) {
    const rel = txt('xl/_rels/workbook.xml.rels').match(new RegExp(`<Relationship\\b[^>]*Id="${firstSheet[1]}"[^>]*Target="([^"]+)"`)) ||
      txt('xl/_rels/workbook.xml.rels').match(new RegExp(`<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="${firstSheet[1]}"`));
    if (rel) { const t = rel[1].replace(/^\/?xl\//, '').replace(/^\//, ''); if (files[`xl/${t}`]) sheetPath = `xl/${t}`; }
  }
  if (!sheetPath) throw new Error('No worksheet found in the .xlsx file.');
  const rows = [];
  for (const r of txt(sheetPath).match(/<row\b[\s\S]*?<\/row>|<row\b[^>]*\/>/g) || []) {
    const row = [];
    for (const c of r.match(/<c\b[^>]*\/>|<c\b[^>]*>[\s\S]*?<\/c>/g) || []) {
      const ref = (c.match(/\br="([A-Z]+\d+)"/) || [])[1];
      const t = (c.match(/\bt="([^"]+)"/) || [])[1];
      const v = (c.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      let val = '';
      if (t === 's') val = shared[+v] ?? '';
      else if (t === 'inlineStr') val = xmlDecode(((c.match(/<t[^>]*>([\s\S]*?)<\/t>/) || [])[1]) || '');
      else if (t === 'str' || t === 'e') val = xmlDecode(v || '');
      else if (t === 'b') val = v === '1';
      else val = v === undefined ? '' : Number(v);
      const idx = ref ? colIndex(ref) : row.length;
      while (row.length < idx) row.push('');
      row[idx] = typeof val === 'string' ? val.trim() : val;
    }
    if (row.some((x) => x !== '' && x != null)) rows.push(row);
  }
  return rows;
}

// ---------- column detection ----------

const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9%]+/g, ' ').trim();

export const HOLDING_COLUMNS = {
  name: ['stock name', 'scheme name', 'fund name', 'instrument', 'security name', 'company name', 'security', 'scheme', 'name', 'symbol', 'stock'],
  isin: ['isin', 'isin code'],
  qty: ['quantity', 'qty', 'units', 'balance units', 'no of shares', 'shares', 'quantity available', 'holding qty', 'total quantity'],
  avgPrice: ['average buy price', 'avg buy price', 'average price', 'avg price', 'avg cost', 'average cost', 'buy average', 'avg nav', 'average nav'],
  invested: ['buy value', 'invested value', 'invested amount', 'investment value', 'total investment', 'cost value', 'total cost', 'amount invested', 'invested'],
  price: ['closing price', 'ltp', 'last traded price', 'current price', 'market price', 'last price', 'current nav', 'nav', 'close price', 'price'],
  value: ['closing value', 'current value', 'market value', 'present value', 'cur val', 'value at closing', 'current market value', 'value'],
  category: ['category', 'asset class', 'sub category', 'type'],
  folio: ['folio no', 'folio number', 'folio'],
};

export const TRADE_COLUMNS = {
  symbol: ['symbol', 'stock name', 'scrip name', 'scheme name', 'fund name', 'instrument', 'security name', 'name', 'stock', 'scrip', 'scheme'],
  isin: ['isin'],
  date: ['trade date', 'order execution time', 'execution date', 'allotment date', 'transaction date', 'order date', 'date', 'trade time', 'time'],
  side: ['trade type', 'buy sell', 'buy/sell', 'transaction type', 'order type', 'side', 'type'],
  qty: ['quantity', 'qty', 'filled qty', 'executed qty', 'traded qty', 'units', 'units allotted'],
  price: ['price', 'trade price', 'avg price', 'average price', 'execution price', 'rate', 'traded price', 'nav', 'purchase nav'],
  value: ['value', 'trade value', 'amount', 'net amount', 'order value'],
  charges: ['charges', 'total charges', 'brokerage', 'fees'],
  folio: ['folio no', 'folio number', 'folio'],
  orderId: ['trade id', 'order id', 'exchange order id', 'trade no', 'order no'],
};

function matchScore(cell, synonyms) {
  const c = norm(cell);
  if (!c) return 0;
  let best = 0;
  for (const s of synonyms) {
    const n = norm(s);
    if (c === n) best = Math.max(best, 3);
    else if (c.startsWith(n + ' ') || c.endsWith(' ' + n)) best = Math.max(best, 2);
    else if (n.length > 3 && c.includes(n)) best = Math.max(best, 1);
  }
  return best;
}

/** Map each field to a column index (or -1). Greedy: best matches first, one column per field. */
export function detectColumns(header, spec) {
  const cands = [];
  for (const [field, syns] of Object.entries(spec)) {
    header.forEach((h, i) => { const s = matchScore(h, syns); if (s) cands.push({ field, i, s, pri: syns.findIndex((x) => norm(x) === norm(h)) }); });
  }
  cands.sort((a, b) => b.s - a.s || (a.pri < 0) - (b.pri < 0) || a.pri - b.pri);
  const map = Object.fromEntries(Object.keys(spec).map((k) => [k, -1]));
  const used = new Set();
  for (const c of cands) if (map[c.field] === -1 && !used.has(c.i)) { map[c.field] = c.i; used.add(c.i); }
  return map;
}

/** Reports often start with title/client rows. Find the header row: the row (in the first 40) that best matches. */
export function findHeaderRow(rows, spec) {
  let best = { idx: 0, score: -1 };
  rows.slice(0, 40).forEach((r, idx) => {
    const m = detectColumns(r.map(String), spec);
    const score = Object.values(m).filter((x) => x >= 0).length;
    if (score > best.score) best = { idx, score };
  });
  return best.idx;
}

/** Holdings table or tradebook? */
export function detectTableKind(rows) {
  const h = findHeaderRow(rows, HOLDING_COLUMNS), t = findHeaderRow(rows, TRADE_COLUMNS);
  const hm = detectColumns(rows[h].map(String), HOLDING_COLUMNS), tm = detectColumns(rows[t].map(String), TRADE_COLUMNS);
  const tradeish = tm.side >= 0 && (tm.price >= 0 || tm.value >= 0) && tm.qty >= 0 && tm.date >= 0;
  const holdingish = hm.qty >= 0 && (hm.avgPrice >= 0 || hm.invested >= 0 || hm.value >= 0);
  if (tradeish && !(holdingish && hm.avgPrice >= 0 && tm.side < 0)) return { kind: 'trades', headerIdx: t, mapping: tm };
  return { kind: 'holdings', headerIdx: h, mapping: hm };
}

// ---------- classification ----------

export function classify(name, hint = '') {
  const s = `${name} ${hint}`.toLowerCase();
  const isMf = /\bfund\b|scheme|direct plan|regular plan|growth|idcw|dividend option|\bplan\b/.test(s) || /^inf/i.test(hint);
  let assetClass = 'equity';
  if (/gold|silver/.test(s)) assetClass = 'gold';
  else if (/liquid|overnight|money market/.test(s)) assetClass = 'cash';
  else if (/debt|gilt|bond|corporate|banking (and|&) psu|short (term|duration)|medium (term|duration)|dynamic bond|credit risk|floater|treasury|g-?sec|sdl|ultra short|low duration|fixed maturity/.test(s)) assetClass = 'debt';
  let type = isMf ? 'mutual_fund' : 'stock';
  if (/\betf\b|bees\b/.test(s)) type = assetClass === 'gold' ? 'gold' : 'etf';
  return { type, assetClass };
}

// ---------- casparser JSON ----------

const D = (x) => (x == null || x === '' ? 0 : +x);
const INFLOW = new Set(['PURCHASE', 'PURCHASE_SIP', 'SWITCH_IN', 'SWITCH_IN_MERGER', 'GIFT_IN', 'TRANSMISSION_IN']);
const OUTFLOW = new Set(['REDEMPTION', 'SWITCH_OUT', 'SWITCH_OUT_MERGER', 'GIFT_OUT', 'TRANSMISSION_OUT']);

/**
 * Turn one scheme's CAS transactions into Wealth OS txns + FIFO cost of the units still held.
 * txn.amount > 0 = money in (purchase), < 0 = money back (redemption, dividend payout).
 */
export function casTransactions(transactions) {
  const txns = [];
  const lots = []; // {units, cost}
  for (const t of transactions || []) {
    const units = D(t.units), amount = Math.abs(D(t.amount)), type = t.type, date = toIsoDate(t.date);
    if (INFLOW.has(type) && units > 0) {
      txns.push({ date, amount, units });
      lots.push({ units, cost: amount });
    } else if ((OUTFLOW.has(type) || (type === 'REVERSAL' && units < 0)) && units !== 0) {
      let left = Math.abs(units);
      while (left > 1e-9 && lots.length) {
        const lot = lots[0];
        const take = Math.min(left, lot.units);
        lot.cost -= (lot.cost / lot.units) * take;
        lot.units -= take;
        left -= take;
        if (lot.units <= 1e-9) lots.shift();
      }
      txns.push({ date, amount: -amount, units: -Math.abs(units) });
    } else if (type === 'STAMP_DUTY_TAX' && amount) {
      txns.push({ date, amount, units: 0 });
      if (lots.length) lots[lots.length - 1].cost += amount;
    } else if (type === 'DIVIDEND_PAYOUT' && amount) {
      txns.push({ date, amount: -amount, units: 0 });
    } else if ((type === 'DIVIDEND_REINVEST' || type === 'BONUS') && units > 0) {
      lots.push({ units, cost: type === 'DIVIDEND_REINVEST' ? amount : 0 });
      if (type === 'DIVIDEND_REINVEST') { txns.push({ date, amount: -amount, units: 0 }, { date, amount, units }); }
    }
  }
  return { txns, remainingCost: lots.reduce((s, l) => s + l.cost, 0) };
}

/** Returns {source, period, items: [holding-like], skipped: [...], warnings: [...]}. */
export function parseCasparser(json) {
  const data = typeof json === 'string' ? JSON.parse(json) : json;
  const warnings = [...(data.parse_warnings || [])];
  const items = [];
  const skipped = [];
  const period = data.statement_period ? `${data.statement_period.from} – ${data.statement_period.to}` : '';

  if (Array.isArray(data.folios)) {
    for (const f of data.folios) {
      for (const s of f.schemes || []) {
        const units = D(s.close);
        const v = s.valuation || {};
        if (!(units > 0.0001)) { skipped.push(`${s.scheme} (fully redeemed)`); continue; }
        const { txns, remainingCost } = casTransactions(s.transactions);
        const invested = D(v.cost) > 0 ? D(v.cost) : remainingCost;
        const cls = classify(s.scheme, `${s.type || ''} ${s.isin || ''}`);
        if (s.type === 'DEBT' && cls.assetClass === 'equity') cls.assetClass = 'debt';
        items.push({
          importKey: `cas:${s.isin || s.amfi || s.scheme}:${String(f.folio).replace(/\s/g, '')}`,
          name: s.scheme.replace(/\s+/g, ' ').trim(),
          type: 'mutual_fund', assetClass: cls.assetClass,
          units, price: D(v.nav), value: D(v.value), invested,
          isin: s.isin || '', schemeCode: s.amfi || '', navDate: toIsoDate(v.date),
          folio: f.folio, amc: f.amc,
          txns, startDate: txns[0]?.date || '',
          note: /regular/i.test(s.scheme) || (s.advisor && !/direct/i.test(s.advisor) && /^ARN/i.test(s.advisor)) ? 'Regular plan (distributor commission)' : '',
        });
      }
    }
    return { source: `${data.file_type || 'CAMS/KFintech'} statement`, period, items, skipped, warnings };
  }

  if (Array.isArray(data.accounts)) {
    for (const a of data.accounts) {
      const acct = `${a.type || ''}:${a.dp_id || ''}${a.client_id || ''}`;
      const broker = (a.name || '').replace(/\s*\(.*\)\s*/, '').trim();
      for (const e of a.equities || []) {
        const cls = classify(e.name || e.symbol || '', e.isin);
        items.push({
          importKey: `demat:${e.isin}:${acct}`,
          name: e.symbol ? `${e.symbol} · ${e.name || ''}`.trim() : (e.name || e.isin),
          type: cls.type === 'mutual_fund' ? 'stock' : cls.type, assetClass: cls.assetClass,
          units: D(e.num_shares), price: D(e.price), value: D(e.value), invested: null,
          isin: e.isin, navDate: toIsoDate(data.statement_period?.to), account: broker, txns: [],
          note: 'Buy cost not in the depository statement: import your broker holdings report for it',
        });
      }
      for (const m of a.mutual_funds || []) {
        const cls = classify(m.name || '', `${m.type || ''} ${m.isin}`);
        items.push({
          importKey: `demat:${m.isin}:${acct}`,
          name: m.name || m.isin, type: 'mutual_fund', assetClass: cls.assetClass,
          units: D(m.balance), price: D(m.nav), value: D(m.value), invested: m.total_cost != null ? D(m.total_cost) : null,
          isin: m.isin, schemeCode: m.amfi || '', navDate: toIsoDate(data.statement_period?.to), account: broker, txns: [],
        });
      }
      for (const bd of a.bonds || []) {
        items.push({
          importKey: `demat:${bd.isin}:${acct}`, name: bd.name || bd.isin, type: 'bond', assetClass: 'debt',
          units: D(bd.num_bonds), price: D(bd.market_price), value: D(bd.value), invested: null, isin: bd.isin, account: broker, txns: [],
        });
      }
    }
    if (data.nps && Array.isArray(data.nps.schemes)) {
      const ac = { E: 'equity', C: 'debt', G: 'debt', A: 'alt' };
      for (const s of data.nps.schemes) {
        items.push({
          importKey: `nps:${s.scheme}`, name: `NPS · ${s.scheme}`, type: 'nps', assetClass: ac[s.asset_class] || (/scheme e\b/i.test(s.scheme) ? 'equity' : 'debt'),
          units: D(s.units), price: D(s.nav), value: D(s.value), invested: null, navDate: toIsoDate(data.statement_period?.to), txns: [],
          note: 'Enter your total NPS contributions as "invested" for an accurate gain',
        });
      }
    }
    return { source: `${data.file_type || 'NSDL/CDSL'} depository statement`, period, items, skipped, warnings };
  }
  throw new Error('This JSON is not casparser output (expected "folios" or "accounts").');
}

// ---------- holdings tables (Groww, Zerodha Console, Kuvera, ...) ----------

export function holdingsFromTable(rows, headerIdx, mapping, sourceName = 'report') {
  const get = (r, k) => (mapping[k] >= 0 ? r[mapping[k]] : '');
  const items = [], skipped = [];
  for (const r of rows.slice(headerIdx + 1)) {
    const name = String(get(r, 'name') || '').trim();
    const qty = num(get(r, 'qty'));
    if (!name || /^(total|grand total|net)/i.test(name)) continue;
    if (!(qty > 0)) { skipped.push(name); continue; }
    const avg = num(get(r, 'avgPrice'));
    let invested = num(get(r, 'invested'));
    if (!Number.isFinite(invested) && Number.isFinite(avg)) invested = avg * qty;
    let price = num(get(r, 'price'));
    let value = num(get(r, 'value'));
    if (!Number.isFinite(price) && Number.isFinite(value)) price = value / qty;
    if (!Number.isFinite(value) && Number.isFinite(price)) value = price * qty;
    const isin = String(get(r, 'isin') || '').trim().toUpperCase();
    const cls = classify(name, `${get(r, 'category') || ''} ${isin}`);
    items.push({
      importKey: `table:${isin || name.toLowerCase()}${mapping.folio >= 0 && get(r, 'folio') ? ':' + String(get(r, 'folio')).replace(/\s/g, '') : ''}`,
      name, type: cls.type, assetClass: cls.assetClass, units: qty,
      price: Number.isFinite(price) ? price : 0, value: Number.isFinite(value) ? value : 0,
      invested: Number.isFinite(invested) ? invested : null, isin, account: sourceName, txns: [],
    });
  }
  return { source: sourceName, items, skipped, warnings: [] };
}

// ---------- tradebooks -> round-trip trades ----------

export function tradesFromTable(rows, headerIdx, mapping) {
  const get = (r, k) => (mapping[k] >= 0 ? r[mapping[k]] : '');
  const fills = [];
  const warnings = [];
  for (const r of rows.slice(headerIdx + 1)) {
    const symbol = String(get(r, 'symbol') || '').trim().toUpperCase();
    const sideRaw = String(get(r, 'side') || '').trim().toLowerCase();
    const qty = Math.abs(num(get(r, 'qty')));
    let price = num(get(r, 'price'));
    if (!Number.isFinite(price) && Number.isFinite(num(get(r, 'value'))) && qty) price = Math.abs(num(get(r, 'value'))) / qty;
    const date = toIsoDate(get(r, 'date'));
    const side = /^(b|buy|purchase)/.test(sideRaw) ? 'buy' : /^(s|sell|sale)/.test(sideRaw) ? 'sell' : '';
    if (!symbol || !side || !(qty > 0) || !Number.isFinite(price)) continue;
    if (/cancel|reject/.test(String(r.join(' ')).toLowerCase())) continue;
    fills.push({ symbol, side, qty, price, date, charges: num(get(r, 'charges')) || 0, raw: String(get(r, 'date')) });
  }
  fills.sort((a, b) => a.date.localeCompare(b.date) || a.raw.localeCompare(b.raw));
  const pos = {};
  const trades = [];
  for (const f of fills) {
    let p = pos[f.symbol];
    if (!p) p = pos[f.symbol] = { qty: 0, side: '', inQty: 0, inVal: 0, outQty: 0, outVal: 0, start: '', fees: 0 };
    if (p.qty === 0) Object.assign(p, { side: f.side === 'buy' ? 'long' : 'short', inQty: 0, inVal: 0, outQty: 0, outVal: 0, start: f.date, fees: 0 });
    const opening = (p.side === 'long' && f.side === 'buy') || (p.side === 'short' && f.side === 'sell');
    p.fees += f.charges;
    if (opening) { p.qty += f.qty; p.inQty += f.qty; p.inVal += f.qty * f.price; continue; }
    const closeQty = Math.min(f.qty, p.qty);
    p.qty -= closeQty; p.outQty += closeQty; p.outVal += closeQty * f.price;
    if (p.qty === 0) {
      trades.push(mkTrade(f.symbol, p, f.date));
      const extra = f.qty - closeQty; // flipped direction
      if (extra > 0) Object.assign(p, { qty: extra, side: f.side === 'buy' ? 'long' : 'short', inQty: extra, inVal: extra * f.price, outQty: 0, outVal: 0, start: f.date, fees: 0 });
    }
  }
  for (const [symbol, p] of Object.entries(pos)) if (p.qty > 0) trades.push(mkTrade(symbol, p, '', true));
  if (!fills.length) warnings.push('No buy/sell rows recognised. Check the column mapping.');
  return { source: 'tradebook', items: trades, skipped: [], warnings };
}

function mkTrade(symbol, p, exitDate, open = false) {
  const entry = p.inVal / p.inQty;
  const t = {
    importKey: `trade:${symbol}:${p.start}:${p.inQty}:${entry.toFixed(4)}`,
    date: p.start, symbol, side: p.side, qty: open ? p.qty : p.inQty, entry: +entry.toFixed(4), stop: '',
    exit: open ? '' : +(p.outVal / p.outQty).toFixed(4), exitDate: open ? '' : exitDate,
    fees: +p.fees.toFixed(2), strategy: '', notes: open ? 'Imported (open position)' : 'Imported from tradebook',
  };
  if (open && p.outQty > 0) t.notes = `Imported (open, ${p.outQty} already closed)`;
  return t;
}

/** Every executed buy and sell, for working out capital gains. */
export function ordersFromTable(rows, headerIdx, map) {
  const items = [], warnings = [];
  const get = (r, k) => (map[k] >= 0 ? r[map[k]] : undefined), header = (rows[headerIdx] || []).map(norm);
  const nameAt = header.findIndex((h) => /^(stock|scheme|fund|company|security) name$/.test(h)); // a full name says more than a symbol
  let unread = 0;
  for (const r of rows.slice(headerIdx + 1)) {
    const name = String((nameAt >= 0 && r[nameAt]) || get(r, 'symbol') || '').replace(/\s+/g, ' ').trim(), units = Math.abs(num(get(r, 'qty'))), date = toIsoDate(get(r, 'date'));
    const sideRaw = String(get(r, 'side') || '').toLowerCase().trim(), text = r.join(' ').toLowerCase();
    if (!name || !(units > 0) || /cancel|reject|fail|pending/.test(text)) continue;
    if (/\d(ce|pe)$|fut$/i.test(name.replace(/\s/g, '')) || /\b(f&o|futures|options)\b/.test(text)) continue; // not capital gains
    const side = /^s$|sell|sale|redeem|redemption|switch.?out|withdraw|stp.?out|swp/.test(sideRaw) ? 'sell' : /^b$|buy|purchase|\bsip\b|invest|switch.?in|allot|lump|stp/.test(sideRaw) ? 'buy' : '';
    let price = num(get(r, 'price')); const value = Math.abs(num(get(r, 'value')));
    if (!(price > 0)) price = value / units;
    if (!side || !date || !(price > 0)) { unread++; continue; }
    const isin = String(get(r, 'isin') || '').trim().toUpperCase(), cls = classify(name, isin);
    items.push({ date, side, units, price, name, isin, folio: String(get(r, 'folio') || '').trim(), kind: cls.type, assetClass: cls.assetClass });
  }
  if (unread) warnings.push(`${unread} row${unread > 1 ? 's' : ''} had no clear date, price or buy/sell, and will be left out.`);
  if (!items.length) warnings.push('No buy or sell rows recognised. Check the column choices.');
  return { source: 'orders', items, skipped: [], warnings, unread, funds: items.filter((i) => i.kind === 'mutual_fund').length > items.length / 2 };
}

// ---------- merge into state ----------

/**
 * Find an existing holding for an imported item:
 * 1. the same import key (re-importing the same source updates it);
 * 2. the same shares from another source: a broker report and a depository statement describe the same demat
 *    holding, and a broker's MF report the same folio as the CAMS/KFintech statement. Matched by ISIN (or name
 *    for MF reports without ISIN), only when exactly one candidate exists. Different folios / demat accounts of
 *    the same fund are never merged;
 * 3. a holding added by hand, by ISIN, scheme code or name.
 */
export function findMatch(holdings, item) {
  const keysOf = (h) => [h.importKey, ...(h.altKeys || [])].filter(Boolean);
  const byKey = holdings.find((h) => keysOf(h).includes(item.importKey));
  if (byKey) return byKey;
  // one folio of its own: the same fund held elsewhere (say, in Groww) is separate money unless the units agree
  const sameMoney = (h) => !item.ownFolio || !+h.units || Math.abs(+h.units - item.units) <= item.units * 0.02;
  const n = (s) => norm(s).replace(/\b(direct|plan|growth|option|fund|ltd|limited)\b/g, '').replace(/\s+/g, ' ').trim();
  const src = (k) => String(k || '').split(':')[0];
  const itemSrc = src(item.importKey);
  const sameShares = (h) => {
    const hs = keysOf(h).map(src);
    if (itemSrc === 'table') return hs.includes('demat') || hs.includes('cas');
    if (itemSrc === 'demat' || itemSrc === 'cas') return hs.includes('table') && !hs.includes(itemSrc);
    return false;
  };
  const cross = holdings.filter((h) => h.importKey && sameShares(h) && sameMoney(h) &&
    ((item.isin && h.isin === item.isin) || (!item.isin && item.type === 'mutual_fund' && n(h.name) === n(item.name))));
  if (cross.length === 1) return cross[0];
  const free = holdings.filter((h) => !h.importKey && sameMoney(h));
  return (item.isin && free.find((h) => h.isin && h.isin === item.isin)) ||
    (item.schemeCode && free.find((h) => h.schemeCode && String(h.schemeCode) === String(item.schemeCode))) ||
    free.find((h) => n(h.name) === n(item.name)) || null;
}

/** Preview rows: [{item, match, action: 'new'|'update'}]. */
export function planImport(state, parsed, kind) {
  if (kind === 'trades') {
    const keys = new Set(state.trades.map((t) => t.importKey).filter(Boolean));
    return parsed.items.map((item) => ({ item, match: null, action: keys.has(item.importKey) ? 'skip' : 'new' }));
  }
  return parsed.items.map((item) => {
    const match = findMatch(state.holdings, item);
    return { item, match, action: match ? 'update' : 'new' };
  });
}

/** Apply selected preview rows to state (mutates). Returns counts. */
export function applyImport(state, plan, kind, newId) {
  let added = 0, updated = 0;
  for (const row of plan) {
    if (!row.selected || row.action === 'skip') continue;
    const it = row.item;
    if (kind === 'trades') { state.trades.push({ id: newId(), ...it }); added++; continue; }
    if (row.match) {
      const h = row.match;
      delete h.fromOrders; // the broker's own figures take over
      if (!h.importKey) h.importKey = it.importKey;
      else if (h.importKey !== it.importKey && !(h.altKeys || []).includes(it.importKey)) h.altKeys = [...(h.altKeys || []), it.importKey];
      if (it.opening && (!h.opening || it.opening.date <= h.opening.date)) h.opening = it.opening;
      // last year's statement adds its purchases, but must not put last year's units and value back
      const known = h.unitsDate || (it.ledger ? (h.ledger || []).map((r) => r.date).sort().pop() : '') || '';
      if (it.navDate && known && it.navDate < known) { h.ledger = mergeRows(h.ledger, it.ledger || []); updated++; continue; }
      if (it.navDate) h.unitsDate = it.navDate;
      Object.assign(h, {
        units: it.units, price: it.price, value: it.units > 0 && it.price > 0 ? 0 : it.value,
        navDate: it.navDate || h.navDate, isin: it.isin || h.isin, schemeCode: it.schemeCode || h.schemeCode,
        lastImported: new Date().toISOString().slice(0, 10),
      });
      if (it.invested != null) { h.invested = it.invested; h.costUnknown = false; }
      if (it.ledger?.length) { // this file replaces what an earlier one said about the same dates
        h.ledger = mergeRows(h.ledger, it.ledger);
      }
      if (it.txns && it.txns.length) { h.txns = it.txns; h.startDate = it.startDate || h.startDate; }
      updated++;
    } else {
      const invested = it.invested != null ? it.invested : it.value; // unknown cost: assume value (gain shows 0 until known)
      state.holdings.push({
        id: newId(), name: it.name, type: it.type, assetClass: it.assetClass, units: it.units, price: it.price,
        value: it.units > 0 && it.price > 0 ? 0 : it.value, invested, schemeCode: it.schemeCode || '', isin: it.isin || '',
        navDate: it.navDate || '', importKey: it.importKey, startDate: it.startDate || '',
        txns: it.txns && it.txns.length ? it.txns : [], lastImported: new Date().toISOString().slice(0, 10),
        costUnknown: it.invested == null, ...(it.navDate ? { unitsDate: it.navDate } : {}), ...(it.opening ? { opening: it.opening } : {}),
        ...(it.ledger?.length ? { folio: it.folio, ledger: [...it.ledger].sort((a, b) => (a.date < b.date ? 1 : -1)) } : {}),
      });
      added++;
    }
  }
  return { added, updated };
}
