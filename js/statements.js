// Reads the statements your apps let you download, on the device, and turns each into month-by-month
// records: bank accounts (YONO / SBI, Canara ai1 and others: PDF, Excel or CSV), credit-card bills
// (SBI Card and others), the EPF member passbook, the NPS transaction statement (Protean / KFintech / CAMS)
// and insurance documents (SBI Life, LIC). Pure functions on positioned text lines (see caspdf.js) or on
// spreadsheet rows, so they are testable in Node.
import { num, toIsoDate } from './importers.js';

// ---------- small helpers ----------
const ym = (iso) => (iso ? iso.slice(0, 7) : '');
const AMOUNT_RE = /^\(?-?(?:₹|Rs\.?|INR)?\s*\d{1,3}(?:,\d{2,3})*(?:\.\d{1,2})?\)?(?:\s*(?:Cr|Dr|CR|DR|C|D))?$|^\(?-?\d+(?:\.\d{1,2})?\)?(?:\s*(?:Cr|Dr|CR|DR|C|D))?$/;
const isAmount = (s) => AMOUNT_RE.test(String(s).trim());
/** '1,234.50 Dr' -> {value: 1234.5, sign: -1}; sign 0 when no marker. */
export function amountOf(s) {
  const t = String(s ?? '').trim();
  if (!t) return null;
  const m = t.match(/(Cr|Dr|CR|DR|C|D)$/);
  const v = num(t.replace(/(Cr|Dr|CR|DR|C|D)$/, ''));
  if (!Number.isFinite(v)) return null;
  return { value: Math.abs(v), sign: m ? (/^c/i.test(m[1]) ? 1 : -1) : v < 0 ? -1 : 0 };
}
const DATE_AT_START = /^(\d{1,2}[-/. ](?:\d{1,2}|[A-Za-z]{3,9})[-/. ,]+\d{2,4}|\d{4}-\d{2}-\d{2})/;
export function dateIn(s) {
  const m = String(s ?? '').trim().match(DATE_AT_START);
  return m ? toIsoDate(m[1].replace(/\s+/g, ' ')) : '';
}

// ---------- positioned text -> segments ----------
/** Split a line into cells where the gap between characters is wider than a normal space. */
export function segments(line) {
  const cs = [...line.chars].sort((a, b) => a.x0 - b.x0);
  if (!cs.length) return [];
  const size = (cs.map((c) => c.h).sort((a, b) => a - b)[Math.floor(cs.length / 2)] || 6) / 0.7;
  const space = 0.18 * size, cell = 0.85 * size;
  const out = [];
  let cur = null;
  for (const c of cs) {
    const gap = cur ? c.x0 - cur.x1 : Infinity;
    if (!cur || gap > cell) { cur = { text: c.text, x0: c.x0, x1: c.x1 }; out.push(cur); continue; }
    cur.text += (gap > space ? ' ' : '') + c.text;
    cur.x1 = c.x1;
  }
  return out;
}
const lineText = (segs) => segs.map((s) => s.text).join('  ');

// ---------- table finding (works for PDF lines and spreadsheet rows) ----------
export const BANK_SPEC = {
  date: /^(txn\.?|tran(saction)?\.?|post(ing)?|value)?\s*date$|^date$/i,
  desc: /description|narration|particulars|details|remarks/i,
  debit: /debit|withdraw|dr\.?\s*amount|^dr$/i,
  credit: /credit|deposit|cr\.?\s*amount|^cr$/i,
  amount: /^amount(\s*\(.*\))?$|^txn\s*amount/i,
  balance: /balance/i,
  ref: /ref|cheque|chq|instrument/i,
};
const NUMERIC_FIELDS = new Set(['debit', 'credit', 'amount', 'balance']);

function matchHeader(cells, spec) {
  const cols = {};
  cells.forEach((c, i) => {
    const t = String(c.text ?? c).replace(/\s+/g, ' ').trim();
    if (!t || t.length > 40) return;
    for (const [field, re] of Object.entries(spec)) {
      if (cols[field] === undefined && re.test(t)) { cols[field] = i; break; }
    }
  });
  return cols;
}

/** Rows from a spreadsheet/CSV: find the header row, return [{date, desc, debit, credit, amount, balance}] as strings. */
export function tableFromRows(rows, spec = BANK_SPEC) {
  for (let r = 0; r < Math.min(rows.length, 60); r++) {
    const cols = matchHeader(rows[r].map((x) => ({ text: String(x ?? '') })), spec);
    if (cols.date === undefined || (cols.balance === undefined && cols.amount === undefined && cols.debit === undefined)) continue;
    if (Object.keys(cols).length < 3) continue;
    const out = [];
    for (const row of rows.slice(r + 1)) {
      const rec = Object.fromEntries(Object.entries(cols).map(([f, i]) => [f, String(row[i] ?? '').trim()]));
      if (!toIsoDate(rec.date)) {
        if (out.length && rec.desc && !rec.balance && !rec.debit && !rec.credit && !rec.amount) out[out.length - 1].desc += ` ${rec.desc}`;
        continue;
      }
      out.push(rec);
    }
    return { header: rows[r], rows: out };
  }
  return null;
}

/** PDF lines: find a header line, map cells to columns by position (numbers by right edge, text by left edge). */
export function tableFromLines(pages, spec = BANK_SPEC) {
  let cols = null;
  const out = [];
  for (const lines of pages) {
    for (let i = 0; i < lines.length; i++) {
      const segs = segments(lines[i]);
      // a header may be split over two lines ("Txn" / "Date"): try the line alone, then merged with the next
      const tryHeader = (cand) => {
        const m = matchHeader(cand, spec);
        return m.date !== undefined && (m.balance !== undefined || m.debit !== undefined || m.amount !== undefined) && Object.keys(m).length >= 3 ? m : null;
      };
      let hm = tryHeader(segs);
      if (!hm && i + 1 < lines.length && lines[i].baseline - lines[i + 1].baseline < 14) {
        const merged = mergeHeaderLines(segs, segments(lines[i + 1]));
        hm = tryHeader(merged);
        if (hm) { cols = withSinks(hm, merged); i++; continue; }
      }
      if (hm) { cols = withSinks(hm, segs); continue; }
      if (!cols) continue;
      const rec = assign(segs, cols);
      if (!dateIn(rec.date)) {
        const onlyText = segs.every((s) => !isAmount(s.text));
        if (out.length && onlyText && rec.desc && !/^(page|opening|closing|total|statement|this is)/i.test(rec.desc)) out[out.length - 1].desc += ` ${rec.desc}`;
        continue;
      }
      out.push(rec);
    }
  }
  return cols ? { rows: out } : null;
}
function withSinks(hm, cells) {
  const used = new Set(Object.values(hm));
  const cols = Object.fromEntries(Object.entries(hm).map(([f, k]) => [f, cells[k]]));
  cells.forEach((c, k) => { if (!used.has(k)) cols[`_${k}`] = c; });
  return cols;
}
function mergeHeaderLines(a, b) {
  const all = [...a.map((s) => ({ ...s })), ...b.map((s) => ({ ...s }))].sort((p, q) => p.x0 - q.x0);
  const merged = [];
  for (const s of all) {
    const prev = merged[merged.length - 1];
    if (prev && s.x0 < prev.x1 + 2) { prev.text = `${prev.text} ${s.text}`; prev.x1 = Math.max(prev.x1, s.x1); } else merged.push(s);
  }
  return merged;
}
function assign(segs, cols) {
  const fields = Object.entries(cols);
  const rec = {};
  for (const s of segs) {
    const numeric = isAmount(s.text);
    const isDate = !!dateIn(s.text);
    if (isDate && rec.date) continue; // value date column
    let best = null, bestD = Infinity;
    for (const [f, c] of fields) {
      const isNum = NUMERIC_FIELDS.has(f);
      const sink = f === 'ref' || f.startsWith('_'); // columns we read past (reference, branch code, value date...)
      if (!sink && (f === 'date' ? !isDate : numeric !== isNum)) continue;
      const d = isNum ? Math.abs(s.x1 - c.x1) : (s.x0 >= c.x0 - 6 ? s.x0 - c.x0 : Infinity);
      if (d < bestD) { bestD = d; best = f; }
    }
    if (!best) { if (!numeric) best = 'desc'; else continue; }
    if (best.startsWith('_') || (NUMERIC_FIELDS.has(best) && rec[best])) continue;
    rec[best] = rec[best] ? `${rec[best]} ${s.text}` : s.text;
  }
  return rec;
}


// ---------- headerless fallback: dated lines + running balance ----------
const ANY_DATE = /(\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{1,2}[\s-][A-Za-z]{3,9}[\s-,]+\d{2,4}|\d{4}-\d{2}-\d{2})/;
const AMT_G = /(?<![\d,.\/-])((?:\d{1,3}(?:,\d{2,3})+|\d+)\.\d{2})(?!\d)\s*(Cr|Dr|CR|DR)?/g;
const CREDIT_WORDS = /\b(BY\s|CR\b|CREDIT|SALARY|INT\.?\s*PD|INTEREST|REFUND|DEPOSIT|REVERSAL|CASHBACK|DIVIDEND)/i;

/** Find rows that start with a date and end with amounts; decide in/out from how the balance moves. */
export function txnsFromText(pages) {
  return rowsFromTexts(pages.flatMap((lines) => lines.map((l) => segments(l).map((x) => x.text).join(' '))));
}
/** The same reading for plain text lines (also used for statement text the user pastes). */
export function rowsFromTexts(texts) {
  const rows = [];
  for (const raw of texts) {
    const text = String(raw).replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const dm = text.slice(0, 22).match(ANY_DATE);
    const amts = [...text.matchAll(AMT_G)].map((m) => ({ v: amountOf(m[1]).value, mark: m[2] || '' }));
    if (dm && dm.index <= 6 && toIsoDate(dm[1].replace(/\s+/g, ' ')) && amts.length) {
      let rest = text.slice(dm.index + dm[0].length).trim();
      const dm2 = rest.slice(0, 22).match(ANY_DATE); // a second date column (value date)
      if (dm2 && dm2.index === 0 && toIsoDate(dm2[1].replace(/\s+/g, ' '))) rest = rest.slice(dm2[0].length).trim();
      const firstAmt = rest.search(new RegExp(AMT_G.source));
      const desc = (firstAmt >= 0 ? rest.slice(0, firstAmt) : rest).trim();
      rows.push({ date: toIsoDate(dm[1].replace(/\s+/g, ' ')), desc, amts });
    } else if (rows.length && !amts.length && !/^(page|opening|closing|total|statement|this is|date|account|branch|ifsc|customer|generated)/i.test(text) && text.length < 90) {
      rows[rows.length - 1].desc += ` ${text}`;
    }
  }
  if (!rows.length) return [];
  // chronological order for the balance chain
  const newestFirst = rows.length > 1 && rows[0].date > rows[rows.length - 1].date;
  const chron = newestFirst ? [...rows].reverse() : rows;
  const out = [];
  let prev = null;
  for (const r of chron) {
    const a = r.amts;
    const balance = a.length >= 2 ? a[a.length - 1] : null;
    const amt = a.length >= 2 ? a[a.length - 2] : a[0];
    let sign = 0;
    if (balance && prev != null) { const d = balance.v - prev; sign = Math.abs(Math.abs(d) - amt.v) < 0.011 ? (d > 0 ? 1 : -1) : 0; }
    if (!sign && amt.mark) sign = /^c/i.test(amt.mark) ? 1 : -1;
    if (!sign) sign = CREDIT_WORDS.test(r.desc) ? 1 : -1;
    out.push({ date: r.date, desc: r.desc, debit: sign < 0 ? String(amt.v) : '', credit: sign > 0 ? String(amt.v) : '', balance: balance ? String(balance.v) : '' });
    if (balance) prev = balance.v;
  }
  return out;
}

/** Share of rows whose amount matches the change in running balance (1 = perfectly consistent). */
export function chainScore(txns) {
  const ts = txns.filter((t) => t.balance != null);
  if (ts.length < 2) return 0;
  const chron = ts[0].date > ts[ts.length - 1].date ? [...ts].reverse() : ts;
  let ok = 0;
  for (let i = 1; i < chron.length; i++) if (Math.abs(chron[i].balance - chron[i - 1].balance - chron[i].amount) < 0.011) ok++;
  return ok / (chron.length - 1);
}
const maskSample = (pages) => pages.flatMap((p) => p).slice(0, 45).map((l) => segments(l).map((x) => x.text).join(' | ').replace(/\d{9,}/g, (m) => '•'.repeat(m.length - 4) + m.slice(-4))).filter(Boolean);

// ---------- spending categories ----------
export const CATEGORIES = [
  ['Income', /salary|sal\s*cr|neft.*(pvt|ltd|limited|technolog)|interest\s*(cr|credit|paid)|int\.?pd|dividend|refund|cashback|reversal/i],
  ['Investments', /groww|zerodha|upstox|kuvera|coin\b|mutual\s*fund|\bmf\b|sip\b|nps|pran|ppf|\brd\s|recurring|bse\s*star|nsdl|cdsl|indian\s*clearing|iccl/i],
  ['Card payments', /sbi\s*card|cardspay|credit\s*card|\bcred\b|card\s*payment|bbps.*card|payment\s*received|thank\s*you/i],
  ['EMI & loans', /\bemi\b|loan|bajaj\s*fin|home\s*fin/i],
  ['Insurance', /\blic\b|sbi\s*life|insurance|premium|policy/i],
  ['Rent & housing', /\brent\b|maintenance|society|nobroker/i],
  ['Bills & recharges', /electric|bescom|tneb|msedcl|water|gas\b|airtel|jio|vodafone|\bvi\b|bsnl|recharge|broadband|dth|tata\s*play|bill\s*pay|bbps/i],
  ['Groceries', /bigbasket|blinkit|zepto|instamart|dmart|grocer|more\s*retail|reliance\s*(fresh|smart)|supermarket|kirana/i],
  ['Food & dining', /swiggy|zomato|restaurant|cafe|hotel|food|dine|pizza|domino|kfc|mcdonald|starbucks/i],
  ['Shopping', /amazon|flipkart|myntra|ajio|meesho|nykaa|tata\s*cliq|croma|decathlon|ikea|store|mart\b|retail/i],
  ['Travel & fuel', /uber|ola\b|rapido|irctc|makemytrip|goibibo|indigo|air\s*india|redbus|petrol|fuel|hpcl|iocl|bpcl|indian\s*oil|fastag|metro/i],
  ['Health', /pharma|apollo|medplus|hospital|clinic|diagnost|1mg|pharmeasy|netmeds/i],
  ['Entertainment', /netflix|hotstar|prime\s*video|spotify|youtube|bookmyshow|pvr|inox|sony\s*liv|zee5/i],
  ['Cash withdrawals', /\batm\b|cash\s*w|nfs\s*cash|cwdr/i],
  ['Transfers & UPI', /upi|imps|neft|rtgs|transfer|trf/i],
];
export function categorize(desc, isCredit = false) {
  const d = String(desc || '');
  for (const [cat, re] of CATEGORIES) {
    if (cat === 'Income' && !isCredit) continue;
    if (re.test(d)) return cat;
  }
  return isCredit ? 'Money in (other)' : 'Other';
}
/** Categories that are not spending: money moved into investments, card bills (counted on the card), loans repaid stay in. */
export const NOT_SPENDING = new Set(['Investments', 'Card payments', 'Own transfer']);

// ---------- bank statements ----------
/** rows: [{date, desc, debit, credit, amount, balance}] -> month-by-month summary. */
export function bankFromRows(rows) {
  const txns = [];
  for (const r of rows) {
    const date = dateIn(r.date) || toIsoDate(r.date);
    if (!date) continue;
    let amt = 0;
    const dr = amountOf(r.debit), cr = amountOf(r.credit);
    if (dr && dr.value) amt = -dr.value;
    else if (cr && cr.value) amt = cr.value;
    else if (r.amount) { const a = amountOf(r.amount); if (a) amt = a.sign >= 0 && !/dr|withdraw/i.test(r.desc || '') ? (a.sign === 0 ? a.value : a.value * a.sign) : -a.value; }
    const bal = amountOf(r.balance);
    if (!amt && !bal) continue;
    const desc = String(r.desc || '').replace(/\s+/g, ' ').trim();
    txns.push({ date, desc, amount: amt, balance: bal ? bal.value * (bal.sign < 0 ? -1 : 1) : null, cat: categorize(desc, amt > 0) });
  }
  // statements list oldest first or newest first; work oldest first (keep same-day order as printed)
  if (txns.length > 1 && txns[0].date > txns[txns.length - 1].date) txns.reverse();
  const months = {};
  for (const t of txns) {
    const m = (months[ym(t.date)] ||= { credits: 0, debits: 0, cats: {}, end: null, endDate: '' });
    if (t.amount > 0) m.credits += t.amount; else m.debits += -t.amount;
    if (t.amount < 0) m.cats[t.cat] = (m.cats[t.cat] || 0) - t.amount;
    else m.cats[t.cat] = (m.cats[t.cat] || 0); // keep the key for money-in categories at 0 spend
    if (t.balance != null && t.date >= m.endDate) { m.end = t.balance; m.endDate = t.date; }
    if (t.amount > 0) (m.incomeCats ||= {})[t.cat] = (m.incomeCats[t.cat] || 0) + t.amount;
  }
  for (const m of Object.values(months)) for (const k of Object.keys(m.cats)) if (!m.cats[k]) delete m.cats[k];
  const last = txns[txns.length - 1];
  return { txns, months, current: last && last.balance != null ? { value: last.balance, date: last.date } : null };
}

// ---------- labelled values ("Total Amount Due   12,345.00", or the value under the label) ----------
export function labelled(pages, re, want = 'amount') {
  const ok = (t) => (want === 'date' ? dateIn(t) || toIsoDate(t) : isAmount(t) && amountOf(t));
  for (const lines of pages) {
    for (let i = 0; i < lines.length; i++) {
      const segs = segments(lines[i]);
      for (let k = 0; k < segs.length; k++) {
        const m = segs[k].text.match(re);
        if (!m) continue;
        // value in the same cell after the label ("Payment Due Date : 05 Jan 2027")
        const rest = segs[k].text.slice(m.index + m[0].length).replace(/^[\s:.\-–=]+/, '')
          .replace(want === 'date' ? /^$/ : /^(\([^)]*\)\s*)?(as\s+on|as\s+of)\s+\S+\s*[:\-]?\s*/i, '').replace(/^(₹|Rs\.?|INR)\s*/i, '');
        if (rest && ok(rest)) return want === 'date' ? (dateIn(rest) || toIsoDate(rest)) : amountOf(rest);
        // in the next cell(s) on the same line
        for (const s of segs.slice(k + 1, k + 3)) { const t = s.text.replace(/^[:\s]+/, '').replace(/^(₹|Rs\.?|INR)\s*/i, ''); if (ok(t)) return want === 'date' ? (dateIn(t) || toIsoDate(t)) : amountOf(t); }
        // directly below, overlapping the label horizontally
        for (const nxt of lines.slice(i + 1, i + 3)) {
          for (const s of segments(nxt)) {
            if (s.x1 < segs[k].x0 - 4 || s.x0 > segs[k].x1 + 4) continue;
            const t = s.text.replace(/^(₹|Rs\.?|INR)\s*/i, '');
            if (ok(t)) return want === 'date' ? (dateIn(t) || toIsoDate(t)) : amountOf(t);
          }
        }
      }
    }
  }
  return null;
}
const pagesText = (pages) => pages.map((ls) => ls.map((l) => lineText(segments(l))).join('\n')).join('\n');

// ---------- credit-card bills ----------
const CARD_TXN_RE = /^(\d{1,2}[\s\-/](?:[A-Za-z]{3}|\d{1,2})[\s\-/]\d{2,4})\s+(.+?)\s+((?:₹\s*)?[\d,]+\.\d{2})\s*(Cr|CR|C|Dr|DR|D|M)?$/;
export function parseCard(pages) {
  const text = pagesText(pages);
  const total = labelled(pages, /total\s+(amount\s+)?due|total\s+outstanding|closing\s+balance/i);
  const min = labelled(pages, /min(imum)?\.?\s+(amount\s+)?due/i);
  const due = labelled(pages, /(payment\s+)?due\s+date|pay\s+by/i, 'date');
  const stmt = labelled(pages, /statement\s+date|bill(ing)?\s+date/i, 'date');
  const limit = labelled(pages, /(total\s+)?credit\s+limit/i);
  const last4 = (text.match(/(?:x{4,}|\*{4,}|X{4,})[\sX*x-]*(\d{4})\b/) || text.match(/card\s*(?:no|number)\.?\s*:?\s*[\dXx* -]{6,}?(\d{4})\b/i) || [])[1] || '';
  const txns = [];
  for (const lines of pages) for (const l of lines) {
    const t = lineText(segments(l)).replace(/\s{2,}/g, ' ').trim();
    const m = t.match(CARD_TXN_RE);
    if (!m || /\d[\d,]*\.\d{2}\b/.test(m[2]) || /\b\d{1,2}[\s\-/][A-Za-z]{3}[\s\-/]\d{2,4}\b/.test(m[2])) continue; // a summary row, not a transaction
    const date = toIsoDate(m[1]);
    if (!date) continue;
    const a = amountOf(m[3]);
    const credit = /^c/i.test(m[4] || '') || /payment\s+received|thank\s*you|refund|reversal|cashback/i.test(m[2]);
    txns.push({ date, desc: m[2].trim(), amount: credit ? a.value : -a.value, cat: credit ? (/payment|thank/i.test(m[2]) ? 'Card payments' : 'Refunds') : categorize(m[2]) });
  }
  const statementDate = stmt || (txns.length ? txns.map((t) => t.date).sort().pop() : '');
  const cats = {};
  let spend = 0, paid = 0;
  for (const t of txns) {
    if (t.amount < 0) { spend += -t.amount; cats[t.cat] = (cats[t.cat] || 0) - t.amount; } else if (t.cat === 'Card payments') paid += t.amount;
  }
  const bill = total ? total.value * (total.sign < 0 ? -1 : 1) : null;
  return {
    kind: 'card', last4, txns,
    summary: { bill, minDue: min?.value ?? null, dueDate: due || '', statementDate, limit: limit?.value ?? null, spend, paid },
    months: statementDate ? { [ym(statementDate)]: { bill, minDue: min?.value ?? null, dueDate: due || '', spend, paid, cats } } : {},
    current: bill != null ? { value: bill, date: statementDate } : null,
  };
}

// ---------- EPF member passbook ----------
const WAGE_MONTH_RE = /^([A-Za-z]{3})[-\s/]?(\d{4})\b|^(\d{2})[-/]?(\d{4})\b/;
const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
export function parseEpf(pages) {
  const text = pagesText(pages);
  const memberId = (text.match(/\b([A-Z]{5}\d{10,17})\b/) || [])[1] || '';
  let emp = 0, er = 0, pension = 0, seen = false;
  const months = {};
  const lastNums = (segs) => segs.filter((s) => isAmount(s.text)).map((s) => amountOf(s.text).value);
  for (const lines of pages) for (const l of lines) {
    const segs = segments(l);
    const t = lineText(segs);
    const nums = lastNums(segs);
    if (nums.length < 2) continue;
    const last3 = () => (nums.length >= 3 ? nums.slice(-3) : [...nums.slice(-2), 0]);
    if (/closing\s+balance/i.test(t) || /^\s*OB\b|opening\s+balance/i.test(t)) { [emp, er, pension] = last3(); seen = true; continue; }
    if (/int\.?\s*updated|interest\s+(credited|updated)/i.test(t)) { const [a, b] = last3(); emp += a; er += b; continue; }
    if (/total\s+(contribution|withdrawal|transfer)/i.test(t)) continue;
    const wm = t.trim().match(WAGE_MONTH_RE);
    if (!wm || nums.length < 3) continue;
    const y = +(wm[2] || wm[4]), m = wm[1] ? MON[wm[1].toLowerCase()] : +wm[3];
    if (!m || y < 1990) continue;
    const txDate = dateIn(segs[1]?.text) || '';
    const isDr = /\bDR\b|withdraw|claim|settle|transfer\s*out/i.test(t);
    const [e, r, p] = nums.slice(-3);
    const key = ym(txDate) || `${y}-${String(m).padStart(2, '0')}`;
    if (isDr) { emp -= e; er -= r; } else { emp += e; er += r; pension += p; }
    const rec = (months[key] ||= { added: 0, withdrawn: 0, employee: 0, employer: 0, pension: 0 });
    if (isDr) rec.withdrawn += e + r; else { rec.added += e + r; rec.employee += e; rec.employer += r; rec.pension += p; }
    rec.end = emp + er;
    seen = true;
  }
  const keys = Object.keys(months).sort();
  return {
    kind: 'epf', memberId, months,
    summary: { balance: emp + er, employee: emp, employer: er, pension, from: keys[0] || '', to: keys[keys.length - 1] || '' },
    current: seen ? { value: emp + er, date: keys.length ? `${keys[keys.length - 1]}-28` : '' } : null,
  };
}

// ---------- NPS transaction statement ----------
export function parseNps(pages) {
  const text = pagesText(pages);
  const pran = (text.match(/PRAN\s*[:\-]?\s*(\d{12})/i) || [])[1] || '';
  const value = labelled(pages, /value\s+of\s+(your\s+)?holdings?(\s*\([^)]*\))?(\s+as\s+on\s+[\w-]+)?|current\s+valuation|total\s+holding\s+value|investment\s+value|total\s+value/i);
  const contrib = labelled(pages, /total\s+contributions?/i);
  const asOn = (text.match(/as\s+on\s+(\d{1,2}[-/ ][A-Za-z0-9]{2,9}[-/ ]\d{2,4})/i) || [])[1];
  const months = {};
  const seen = new Set();
  let inContrib = false, sawContrib = false;
  for (const lines of pages) for (const l of lines) {
    const segs = segments(l);
    const t = lineText(segs);
    if (/contribution.*(details|summary)|details\s+of\s+contribution/i.test(t)) { inContrib = sawContrib = true; continue; }
    if (/transaction\s+details|scheme\s*[-:]|withdrawal\/?\s*redemption details|holding\s+details/i.test(t) && !/contribution/i.test(t)) inContrib = false;
    const date = dateIn(segs[0]?.text);
    if (!date) continue;
    const nums = segs.filter((s) => isAmount(s.text)).map((s) => amountOf(s.text).value);
    if (!nums.length) continue;
    if (sawContrib && !inContrib) continue; // the statement has a contribution table: count only that
    if (!inContrib && !/contribution|voluntary|by\s+contr/i.test(t)) continue;
    if (!inContrib && nums.length >= 3) continue; // per-scheme rows (amount, NAV, units) would double count
    const amt = nums[nums.length - 1];
    const k = `${date}:${amt}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const rec = (months[ym(date)] ||= { added: 0 });
    rec.added += amt;
  }
  const date = toIsoDate(asOn) || '';
  if (value && date) (months[ym(date)] ||= { added: 0 }).end = value.value;
  return { kind: 'nps', pran, months, summary: { value: value?.value ?? null, contributions: contrib?.value ?? null, date }, current: value ? { value: value.value, date } : null };
}

// ---------- insurance documents (SBI Life unit statement / receipt, LIC premium statement) ----------
export function parseInsurance(pages) {
  const text = pagesText(pages);
  const insurer = /sbi\s*life/i.test(text) ? 'SBI Life' : /life\s+insurance\s+corporation|\bLIC\b/.test(text) ? 'LIC' : '';
  const policyNo = (text.match(/policy\s*(?:no|number)\.?\s*[:\-]?\s*([A-Z0-9]{6,})/i) || [])[1] || '';
  const fund = labelled(pages, /(total\s+)?fund\s+value|surrender\s+value|policy\s+value/i);
  const asOn = labelled(pages, /(as\s+on|valuation\s+date|statement\s+date|nav\s+date)/i, 'date');
  const nextDue = labelled(pages, /(next\s+)?(premium\s+)?due\s+date|next\s+due/i, 'date');
  const sumAssured = labelled(pages, /sum\s+assured/i);
  const premium = labelled(pages, /(installment|instalment|modal)?\s*premium(\s+amount)?/i);
  const paid = [];
  const seen = new Set();
  for (const lines of pages) for (const l of lines) {
    const segs = segments(l);
    const t = lineText(segs);
    const date = dateIn(segs[0]?.text);
    if (!date || !/premium|renewal|receipt|paid|due/i.test(text)) continue;
    const nums = segs.filter((s) => isAmount(s.text) && !dateIn(s.text)).map((s) => amountOf(s.text).value).filter((v) => v >= 100);
    if (!nums.length || /fund\s+value|nav|units/i.test(t)) continue;
    const k = `${date}:${nums[0]}`;
    if (seen.has(k)) continue;
    seen.add(k);
    paid.push({ date, amount: nums[0] });
  }
  const months = {};
  for (const p of paid) (months[ym(p.date)] ||= { added: 0 }).added += p.amount;
  if (fund && asOn) (months[ym(asOn)] ||= { added: 0 }).end = fund.value;
  return {
    kind: 'insurance', insurer, policyNo, months, premiums: paid,
    summary: { fundValue: fund?.value ?? null, date: asOn || '', nextDue: nextDue || '', sumAssured: sumAssured?.value ?? null, premium: premium?.value ?? null },
    current: fund ? { value: fund.value, date: asOn || '' } : null,
  };
}

// ---------- detection and the one entry point ----------
export function detectKind(text) {
  if (/CAMSCASWS|KFINCASWS|consolidated\s+account\s+(statement|summary)/i.test(text) && /folio/i.test(text)) return 'cas';
  if (/consolidated\s+account\s+statement/i.test(text) && /\b(NSDL|CDSL)\b/.test(text)) return 'cas';
  if (/total\s+(amount\s+)?due/i.test(text) && /min(imum)?\.?\s+(amount\s+)?due/i.test(text)) return 'card';
  if (/provident\s+fund|EPFO|member\s+passbook/i.test(text) && /(wage|contribution|employee\s+share|ee\s+share)/i.test(text)) return 'epf';
  if (/\bPRAN\b/i.test(text) && /(NPS|national\s+pension|tier\s*-?\s*i)/i.test(text)) return 'nps';
  if (/policy\s*(no|number)/i.test(text) && /(premium|fund\s+value|surrender|sum\s+assured)/i.test(text)) return 'insurance';
  if (/balance/i.test(text) && /(debit|withdraw|credit|deposit|narration|particulars)/i.test(text)) return 'bank';
  const dated = text.split('\n').filter((l) => /^\s*\d{1,2}[-/. ][A-Za-z0-9]{1,9}[-/. ,]+\d{2,4}\b/.test(l) && /\d\.\d{2}\s*(Cr|Dr|CR|DR)?\s*$/.test(l)).length;
  if (dated >= 3 && /(account|a\/c|statement|savings|bank)/i.test(text)) return 'bank';
  return 'unknown';
}
export const KIND_LABEL = { bank: 'Bank statement', card: 'Credit-card bill', epf: 'EPF passbook', nps: 'NPS statement', insurance: 'Insurance policy document', cas: 'Mutual-fund statement (CAS)', unknown: 'Statement not recognised' };

/** Bank name and account last 4 digits from the statement header, for matching to your accounts. */
export function bankIdentity(text) {
  const bank = /state\s+bank\s+of\s+india|\bSBI\b|YONO/i.test(text) ? 'SBI' : /canara/i.test(text) ? 'Canara Bank' : /hdfc/i.test(text) ? 'HDFC Bank' : /icici/i.test(text) ? 'ICICI Bank' : /axis/i.test(text) ? 'Axis Bank' : '';
  const last4 = (text.match(/a\/?c(?:count)?\.?\s*(?:no|number|num)\.?\s*[:\-]?\s*[X*x\d\s]*?(\d{4})\b/i) || text.match(/(?:x{3,}|\*{3,})(\d{4})\b/i) || [])[1] || '';
  return { bank, last4 };
}

/** Parse positioned PDF pages (array of line arrays). */
export function parseStatementPages(pages) {
  pages = pages.map((p) => (Array.isArray(p) ? p : p.lines));
  const text = pagesText(pages);
  const kind = detectKind(text);
  let out;
  if (kind === 'card') out = parseCard(pages);
  else if (kind === 'epf') out = parseEpf(pages);
  else if (kind === 'nps') out = parseNps(pages);
  else if (kind === 'insurance') out = parseInsurance(pages);
  else if (kind === 'bank') {
    const tbl = tableFromLines(pages);
    let best = tbl ? bankFromRows(tbl.rows) : { txns: [], months: {}, current: null };
    let how = 'table';
    // second opinion that does not depend on header names; keep whichever agrees better with the running balance
    const alt = bankFromRows(txnsFromText(pages));
    if (alt.txns.length && (!best.txns.length || chainScore(alt.txns) > chainScore(best.txns) + 0.05)) { best = alt; how = 'lines'; }
    out = { kind: 'bank', ...best, how };
    out.consistency = chainScore(out.txns);
    if (!out.txns.length) out.sample = maskSample(pages);
  } else out = { kind, months: {}, sample: maskSample(pages) };
  if (kind === 'card') {
    const id = bankIdentity(text);
    out.issuer = /sbi\s*card/i.test(text) ? 'SBI Card' : id.bank;
  }
  if (kind === 'bank') Object.assign(out, bankIdentity(text));
  out.warnings = warningsFor(out);
  return out;
}

/** Parse spreadsheet / CSV rows (bank statements exported as Excel). */
export function parseStatementRows(rows, nameHint = '') {
  const tbl = tableFromRows(rows);
  if (!tbl) return null;
  const head = rows.slice(0, 25).map((r) => r.join(' ')).join('\n') + ' ' + nameHint;
  const out = { kind: 'bank', ...bankFromRows(tbl.rows), ...bankIdentity(head) };
  out.warnings = warningsFor(out);
  return out;
}

function warningsFor(p) {
  const w = [];
  if (p.kind === 'unknown') w.push('This PDF was not recognised as a bank statement, card bill, EPF passbook, NPS statement or policy document.');
  if (p.sample && !p.sample.length) w.push('This PDF has no readable text; it is probably a scanned image. Download the statement again as a text PDF (not a photo or scan).');
  if (p.kind === 'bank' && !p.txns?.length) w.push('No transactions were recognised. Copy its text and paste it instead.');
  if (p.kind === 'bank' && p.txns?.length && p.consistency != null && p.txns.length > 2 && p.consistency < 0.8) w.push(`The running balance doesn't fully agree with the amounts read (${Math.round(p.consistency * 100)}% of rows match), so some rows may be misread. Check the totals below before saving.`);
  if (p.kind === 'bank' && p.txns?.length && !p.current) w.push('No running balance column was found, so the closing balance is unknown; enter it by hand.');
  if (p.kind === 'card' && p.summary.bill == null) w.push('The total amount due was not found on this bill; enter it by hand.');
  if (p.kind === 'epf' && !p.current) w.push('No balance rows were recognised in this passbook.');
  if (p.kind === 'nps' && !p.current) w.push('The holding value was not found; enter it from the NPS app.');
  if (p.kind === 'insurance' && !p.current && !p.premiums?.length) w.push('Neither a fund value nor premium payments were found in this document.');
  return w;
}

/** HTML table saved with an .xls name (some bank "Excel" downloads) -> rows. Needs a DOMParser (browser). */
export function rowsFromHtml(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return [...doc.querySelectorAll('tr')].map((tr) => [...tr.querySelectorAll('th,td')].map((td) => td.textContent.replace(/\s+/g, ' ').trim()));
}
