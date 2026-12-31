// Reads the statements your apps let you download, on the device, and turns each into month-by-month
// records: bank accounts (YONO / SBI, Canara ai1 and others: PDF, Excel or CSV), credit-card bills
// (SBI Card and others), the EPF member passbook, the NPS transaction statement (Protean / KFintech / CAMS)
// and insurance documents (SBI Life, LIC). Pure functions on positioned text lines (see caspdf.js) or on
// spreadsheet rows, so they are testable in Node.
import { disguise } from './layout.js';
import { unitTable } from './grid.js';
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

// (unit tables read from pictures live in grid.js)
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
// shown on screen and often copied out for help, so it never holds real names or figures
const maskSample = (pages) => (pages.some((p) => p.length || p.table) ? disguise(pages).split('\n') : []);

// ---------- spending categories ----------
export const CATEGORIES = [
  ['Refunds', /refund|cashback|reversal|\breversed\b/i],
  ['Interest', /\binterest\b|\bint\.?\s*[-:]?\s*(cr|credit(ed)?|pd|paid|earned)\b|\bsb\s*int\b|\bsbint\b/i],
  ['Income', /salary|sal\s*cr|neft.*(pvt|ltd|limited|technolog)|dividend/i],
  ['Entertainment', /netflix|hotstar|prime\s*video|spotify|youtube|bookmyshow|\bpvr\b|\binox\b|sony\s*liv|zee5/i],
  ['Investments', /fixed\s*dep|\bfd\s*(a\/?c|open|book|\d)|e-?tdr|e-?stdr|\bstdr\b|sovereign\s*gold|\bsgb\b|digi\s*gold|sukanya|groww|next\s*billion|sbi\s*mf|sbimf|cams\s*pay|stock\s*brok|securities\s+(ltd|limited|pvt)|indmoney|zerodha|upstox|kuvera|\bcoin\b|mutual\s*fund|\bmf\b|\bsip\b|\bnps\b|\bpran\b|\bppf\b|\brd\s|recurring\s*dep|bse\s*star|\bnsdl\b|\bcdsl\b|indian\s*clearing|\biccl\b/i],
  ['Card payments', /sbi\s*card|cardspay|credit\s*card|\bcred\b|card\s*payment|bbps.*card|payment\s*received|thank\s*you/i],
  ['EMI & loans', /\bemi\b|loan|bajaj\s*fin|home\s*fin/i],
  ['Insurance', /\blic\b|sbi\s*life|insurance|premium|policy/i],
  ['Rent & housing', /\brent\b|maintenance|society|nobroker/i],
  ['Bills & recharges', /electric|bescom|tneb|msedcl|water|\bgas\b|airtel|\bjio(?!\s*mart)|vodafone|\bvi\b|bsnl|recharge|broadband|dth|tata\s*play|bill\s*pay|bbps/i],
  ['Groceries', /bigbasket|blinkit|zepto|instamart|dmart|jio\s*mart|grocer|more\s*retail|reliance\s*(fresh|smart)|supermarket|kirana/i],
  ['Food & dining', /swiggy|zomato|restaurant|cafe|hotel|food|dine|pizza|domino|kfc|mcdonald|starbucks/i],
  ['Shopping', /amazon|flipkart|myntra|ajio|meesho|nykaa|tata\s*cliq|croma|decathlon|ikea|store|mart\b|retail/i],
  ['Travel & fuel', /uber|\bola\b|rapido|irctc|makemytrip|goibibo|indigo|air\s*india|redbus|petrol|fuel|hpcl|iocl|bpcl|indian\s*oil|fastag|metro/i],
  ['Health', /pharma|apollo|medplus|hospital|clinic|diagnost|1mg|pharmeasy|netmeds/i],
  ['Education', /\b(school|college|tuition|university|course\w*|exam|udemy|coursera)\b/i],
  ['Cash withdrawals', /\batm\b|cash\s*w|nfs\s*cash|cwdr/i],
  ['Bank charges', /\b(chrgs?|chgs?|charges?|penal(ty)?|late\s*(payment\s*)?fee|annual\s*fee|gst|igst|cgst|sgst|surcharge|min(imum)?\s*bal\w*)\b/i],
  ['Transfers & UPI', /upi|imps|neft|rtgs|transfer|trf/i],
];
export function categorize(desc, isCredit = false) {
  const d = String(desc || '');
  for (const [cat, re] of CATEGORIES) {
    if (['Income', 'Interest', 'Refunds'].includes(cat) && !isCredit) continue;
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
const pagesText = (pages) => pages.map((ls) => [...ls.map((l) => lineText(segments(l))), ...(ls.table || []).flatMap((r) => r.cells.map((c) => c.text)).filter((t) => /[A-Za-z]{3}/.test(t))].join('\n')).join('\n');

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
    months: statementDate ? { [ym(statementDate)]: { bill, minDue: min?.value ?? null, dueDate: due || '', statementDate, spend, paid, cats } } : {},
    current: bill != null ? { value: bill, date: statementDate } : null,
  };
}

// ---------- EPF member passbook ----------
const WAGE_MONTH_RE = /^([A-Za-z]{3})[-\s/]?(\d{4})\b|^(\d{2})[-/]?(\d{4})\b/;
const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
export function parseEpf(pages) {
  const text = pagesText(pages);
  const memberId = (text.match(/\b([A-Z]{5}\d{10,17})\b/) || [])[1] || '';
  let emp = 0, er = 0, pension = 0, seen = false, open = null, upto = '';
  const months = {}, rows = [];
  const inRow = (t) => toIsoDate((t.match(/\b\d{1,2}[-/.]\d{1,2}[-/.]\d{4}\b/) || [])[0] || '');
  const lastNums = (segs) => segs.filter((s) => isAmount(s.text)).map((s) => amountOf(s.text).value);
  for (const lines of pages) for (const l of lines) {
    const segs = segments(l);
    const t = lineText(segs);
    const nums = lastNums(segs);
    if (nums.length < 2) continue;
    const last3 = () => (nums.length >= 3 ? nums.slice(-3) : [...nums.slice(-2), 0]);
    const isOpen = /^\s*OB\b|opening\s+balance/i.test(t);
    if (isOpen || /closing\s+balance/i.test(t)) {
      [emp, er, pension] = last3(); seen = true;
      if (isOpen) { open ??= emp + er; if (inRow(t) > upto) upto = inRow(t); }
      continue;
    }
    if (/int\.?\s*updated|interest\s+(credited|updated)/i.test(t)) {
      const [a, b] = last3(), date = inRow(t); emp += a; er += b; seen = true;
      if (date > upto) upto = date;
      if (a + b > 0) rows.push({ date: date || rows[rows.length - 1]?.date || '', type: 'interest', amount: a + b, what: 'Interest credited' });
      continue;
    }
    if (/total\s+(contribution|withdrawal|transfer)/i.test(t)) continue;
    const wm = t.trim().match(WAGE_MONTH_RE);
    if (!wm || nums.length < 3) continue;
    const y = +(wm[2] || wm[4]), m = wm[1] ? MON[wm[1].toLowerCase()] : +wm[3];
    if (!m || y < 1990) continue;
    const date = dateIn(segs[1]?.text) || `${y}-${String(m).padStart(2, '0')}-28`;
    const isDr = /\bDR\b|withdraw|claim|settle|transfer\s*out/i.test(t);
    const [e, r, p] = nums.slice(-3);
    if (isDr) { emp -= e; er -= r; } else { emp += e; er += r; pension += p; }
    const rec = (months[ym(date)] ||= { added: 0, withdrawn: 0, employee: 0, employer: 0, pension: 0 });
    if (isDr) rec.withdrawn += e + r; else { rec.added += e + r; rec.employee += e; rec.employer += r; rec.pension += p; }
    if (e + r > 0) rows.push({ date, type: isDr ? 'out' : 'in', amount: e + r, what: isDr ? 'Withdrawn or moved out' : 'Your and your employer\'s share' });
    seen = true;
  }
  // month-end balances in date order: the yearly interest is printed last but belongs to 31 March
  const dated = rows.filter((c) => c.date).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  let bal = open ?? 0;
  for (const c of dated) {
    bal += c.type === 'out' ? -c.amount : c.amount;
    const rec = (months[ym(c.date)] ||= { added: 0, withdrawn: 0, employee: 0, employer: 0, pension: 0 });
    if (c.type === 'interest') rec.interest = (rec.interest || 0) + c.amount;
    rec.end = Math.round(bal * 100) / 100;
  }
  const keys = Object.keys(months).sort(), date = dated[dated.length - 1]?.date || '';
  if (keys.length) months[keys[keys.length - 1]].end = emp + er;
  return {
    kind: 'epf', memberId, months, rows: dated, interestUpto: upto,
    summary: { balance: emp + er, employee: emp, employer: er, pension, interest: rows.filter((c) => c.type === 'interest').reduce((a, c) => a + c.amount, 0), from: keys[0] || '', to: keys[keys.length - 1] || '' },
    current: seen ? { value: emp + er, date } : null,
  };
}

// ---------- NPS transaction statement ----------
// Headings on these statements wrap over several lines and sit away from their figures, so the figures are
// recognised by their arithmetic: units x NAV = value, and gain = (value - contributed) + withdrawn.
const LONG_DATE = '(\\d{1,2}[-/ ]+[A-Za-z]{3,9}[-/ ,]+\\d{4}|\\d{1,2}[-/]\\d{1,2}[-/]\\d{4}|[A-Za-z]{3,9} +\\d{1,2},? +\\d{4})';
const readDate = (t) => toIsoDate(String(t || '').replace(/\s*-\s*/g, '-').replace(/\s+/g, ' ').trim());
/** Every figure with decimals in a cell, with its sign; percentages and codes like (50009) are left out. */
export function figures(segs) {
  const out = [];
  for (const g of segs) {
    if (/^[-–]$/.test(g.text.trim())) { out.push({ v: 0, x: (g.x0 + g.x1) / 2, x0: g.x0 }); continue; }
    for (const m of g.text.replace(/\b\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\b/g, ' ').matchAll(/(\(\s*)?(-\s*)?(\d[\d,]*\.\d+|(?<![\d.])\.\d+)(?![\d.]*\s*%)/g)) {
      out.push({ v: (m[1] || m[2] ? -1 : 1) * +m[3].replace(/,/g, ''), x: (g.x0 + g.x1) / 2, x0: g.x0 });
    }
  }
  return out;
}
const isProduct = (v, u, n) => Math.abs(v - u * n) <= Math.max(0.6, Math.abs(v) * 0.002);
const schemeClass = (name) => (/SCHEME\s*-?\s*E\b|equity/i.test(name) ? 'equity' : /SCHEME\s*-?\s*A\b|alternat/i.test(name) ? 'alt'
  : /SCHEME\s*-?\s*(C|G|CG|SG)\b|corporate|govt|government|\bbond/i.test(name) ? 'debt' : '');

function npsSchemes(L) {
  const start = L.findIndex((l) => /scheme\s*wise\s*summary/i.test(l.text));
  const stop = L.findIndex((l, i) => i > start && /contribution\s*\/?\s*redemption\s+details|transaction\s+details/i.test(l.text));
  const from = Math.max(0, start), S = L.slice(from, stop > 0 ? stop : undefined);
  const rows = S.map((l, i) => ({ i, f: l.date ? [] : figures(l.segs) })).filter((r) => r.f.length && r.f.some((x) => x.v));
  const build = (A, C, v, u, nav, checked) => {
    const n = v.f.length, cols = v.f.map((x) => x.x), left = v.f[0].x0, gap = n > 1 ? cols[1] - cols[0] : 160;
    const names = cols.map(() => []);
    for (const l of S.slice(start < 0 ? Math.max(0, A.i - 5) : 1, A.i)) for (const g of l.segs) {
      const x = (g.x0 + g.x1) / 2;
      if (x < Math.min(left, cols[0]) - gap / 2) continue;
      const k = cols.reduce((best, cx, j) => (Math.abs(cx - x) < Math.abs(cols[best] - x) ? j : best), 0);
      if (Math.abs(cols[k] - x) <= gap * 0.6) names[k].push(g.text);
    }
    const near = S.slice(A.i, C.i + 3).map((l) => l.segs.filter((g) => g.x1 < left).map((g) => g.text).join(' ')).join(' ');
    return { schemes: cols.map((_, k) => ({ name: names[k].join(' ').replace(/\s+/g, ' ').trim(), units: u.f[k].v, nav: nav.f[k].v || (u.f[k].v ? v.f[k].v / u.f[k].v : 0), value: v.f[k].v })), label: near, checked };
  };
  // one column per scheme: three rows (value, units, NAV)
  for (let a = 0; a < rows.length; a++) for (let b = a + 1; b < Math.min(rows.length, a + 5); b++) for (let c = b + 1; c < Math.min(rows.length, a + 6); c++) {
    const [A, B, C] = [rows[a], rows[b], rows[c]], n = A.f.length;
    if (B.f.length !== n || C.f.length !== n) continue;
    for (const [v, u, nav] of [[A, B, C], [B, A, C], [C, A, B]]) {
      if (!v.f.every((x, k) => isProduct(x.v, u.f[k].v, nav.f[k].v))) continue;
      return build(A, C, v, u, nav, true);
    }
  }
  // one line per scheme
  const flat = [];
  rows.forEach(({ i, f }) => {
    const x = f.map((y) => y.v);
    for (let k = 0; k + 2 < x.length; k++) for (const [v, u, nav] of [[x[k + 2], x[k], x[k + 1]], [x[k], x[k + 1], x[k + 2]]]) {
      if (!(v > 0 && u > 0 && nav > 0) || !isProduct(v, u, nav)) continue;
      const own = S[i].segs.filter((g) => /[A-Za-z]{3}/.test(g.text)).map((g) => g.text).join(' ');
      if (!/scheme|fund|tier|pension|equity|bond|govt/i.test(own)) return;
      flat.push({ name: own, units: u, nav, value: v }); return;
    }
  });
  if (flat.length) return { schemes: flat, label: '', checked: true };
  // figures that do not multiply out: go by the row labels, and have the person check them
  const by = (re) => rows.find((r) => re.test(S[r.i].text));
  const u = by(/total\s+units/i), nav = by(/NAV\s+as\s+on/i), v = by(/scheme\s*wise\s+value|value\s+of\s+your|E\s*=\s*U/i);
  if (u && nav && v && u.f.length === v.f.length && nav.f.length === v.f.length) return build(v, nav, v, u, nav, false);
  return { schemes: [], label: '', checked: false };
}

export function parseNps(pages) {
  const text = pagesText(pages);
  const L = pages.flat().map((l) => { const segs = segments(l); return { segs, text: lineText(segs) }; }).filter((l) => l.segs.length);
  L.forEach((l, i) => { // a narrow date column can break "11-Apr-" / "2026"
    l.date = dateIn(l.segs[0].text);
    const nx = L[i + 1]?.segs[0];
    if (!l.date && /^\d{1,2}-[A-Za-z]{3}-?$/.test(l.segs[0].text.trim()) && nx && /^\d{4}$/.test(nx.text.trim())) l.date = readDate(`${l.segs[0].text.trim().replace(/-$/, '')}-${nx.text.trim()}`);
  });
  const pran = (text.match(/(?:PRAN|Permanent\s+Retirement\s+Account\s+(?:No|Number))\.?\s*(?:\(PRAN\))?[\s:'\-]*(\d{12})/i) || [])[1] || '';
  const tier = /tier\s*-?\s*(II|2)\b/i.test((text.match(/statement[^\n]*tier\s*-?\s*(?:II|I|2|1)\b/i) || text.match(/tier\s*-?\s*(?:II|I|2|1)\b/i) || [''])[0]) ? 'II' : 'I';

  const found = npsSchemes(L);
  const schemes = found.schemes.filter((x) => x.value > 0).map((x) => ({ ...x, cls: schemeClass(x.name) }));
  const schemeTotal = Math.round(schemes.reduce((a, x) => a + x.value, 0) * 100) / 100;

  // Investment summary: value, (number), contributed, withdrawn, gain; possibly spread over two or three lines
  let sum = null;
  const s0 = Math.max(0, L.findIndex((l) => /investment\s+summary/i.test(l.text)));
  for (let w = 1; w <= 3 && !sum; w++) for (let i = s0; i + w <= Math.min(L.length, s0 + 45) && !sum; i++) {
    if (L.slice(i, i + w).some((l) => l.date)) continue;
    const f = L.slice(i, i + w).flatMap((l) => figures(l.segs)).sort((a, b) => a.x - b.x).map((x) => x.v);
    for (let k = 0; k + 3 < f.length; k++) if (f[k] > 0 && f[k + 1] > 0 && f[k + 2] >= 0 && Math.abs(f[k + 3] - (f[k] - f[k + 1] + f[k + 2])) < 1) { sum = { value: f[k], contributions: f[k + 1], withdrawn: f[k + 2], gain: f[k + 3] }; break; }
  }
  const value = schemeTotal || sum?.value || labelled(pages, /value\s+of\s+(your\s+)?holdings?(\s*\([^)]*\))?(\s+as\s+on\s+[\w-]+)?|current\s+valuation|total\s+holding\s+value|investment\s+value|total\s+value/i)?.value || null;
  const contributions = sum?.contributions ?? labelled(pages, /total\s+contributions?/i)?.value ?? null;

  // rows: the contribution table when there is one, else the per-scheme ledger
  const contribs = [], charges = [];
  let part = '', sawTable = false, closing = '';
  const push = (date, what, amount) => { if (amount) contribs.push({ date, what: what.replace(/\s+/g, ' ').trim(), amount: Math.round(amount * 100) / 100 }); };
  const ledger = [];
  L.forEach((l, i) => {
    if (!l.date) {
      if (/contribution\s*\/?\s*redemption\s+details|details\s+of\s+contribution|contribution\s+details/i.test(l.text)) { part = 'table'; sawTable = true; }
      else if (/transaction\s+details/i.test(l.text)) part = 'ledger';
      return;
    }
    let f = figures(l.segs).map((x) => x.v), words = l.segs.map((g) => g.text).join(' ').replace(DATE_AT_START, '');
    for (let k = i + 1; k < Math.min(L.length, i + 3) && !L[k].date; k++) { // the rest of a row that wrapped
      if (/details|summary|\bdate\b/i.test(L[k].text)) break;
      if (!f.length) f = figures(L[k].segs).map((x) => x.v);
      words += ` ${L[k].segs.filter((g) => /[A-Za-z]/.test(g.text)).map((g) => g.text).join(' ')}`;
    }
    if (/closing\s+balance/i.test(words)) { closing = l.date; return; }
    if (!f.length || /opening\s+balance/i.test(words)) return;
    const out = /withdraw|redempt|exit|refund|switch\s*out/i.test(words) ? -1 : 1;
    const what = (l.segs.slice(1).find((g) => /[A-Za-z]{3}/.test(g.text))?.text || words).trim();
    if (part === 'table') { push(l.date, what, out * Math.abs(f[f.length - 1])); return; }
    if (/billing|charge|trustee|reimburse/i.test(words)) { charges.push({ date: l.date, what, amount: Math.abs(f[0]) }); return; }
    if (/contribution|voluntary|withdraw|redempt/i.test(words)) ledger.push({ date: l.date, what, f, out });
  });
  if (!sawTable || !contribs.length) for (const r of ledger) {
    let tot = 0, hit = false;
    for (let k = 0; k + 2 < r.f.length; k++) if (isProduct(r.f[k], r.f[k + 2], r.f[k + 1])) { tot += Math.abs(r.f[k]); hit = true; k += 2; }
    push(r.date, r.what, r.out * (hit ? tot : Math.abs(r.f[r.f.length - 1])));
  }

  const navOn = (found.label.match(new RegExp(`NAV\\s+as\\s+on\\s+${LONG_DATE}`, 'i')) || text.match(new RegExp(`NAV\\s+as\\s+on\\s+${LONG_DATE}`, 'i')) || [])[1];
  const asOn = (text.match(new RegExp(`as\\s+on\\s*${LONG_DATE}`, 'i')) || [])[1];
  const made = (text.match(new RegExp(`(?:generation|statement)\\s+date\\s*:?\\s*${LONG_DATE}`, 'i')) || [])[1];
  const date = readDate(navOn) || closing || readDate(asOn) || readDate(made) || '';
  const months = {};
  for (const c of contribs) { const r = (months[ym(c.date)] ||= { added: 0 }); if (c.amount > 0) r.added = Math.round((r.added + c.amount) * 100) / 100; else r.withdrawn = (r.withdrawn || 0) - c.amount; }
  if (value && date) (months[ym(date)] ||= { added: 0 }).end = value;
  return {
    kind: 'nps', pran, tier, months, schemes, contribs, charges,
    verified: !!(schemes.length && found.checked && (!sum || Math.abs(schemeTotal - sum.value) <= Math.max(1, sum.value * 0.003))),
    clash: !!(schemes.length && !found.checked) || !!(schemes.length && sum && Math.abs(schemeTotal - sum.value) > Math.max(1, sum.value * 0.003)),
    summary: { value, contributions, withdrawn: sum?.withdrawn ?? null, date },
    current: value ? { value, date } : null,
    ...(value && contribs.length ? {} : { sample: maskSample(pages) }),
  };
}

// ---------- insurance documents (SBI Life / LIC: unit statement, premium certificate, receipt) ----------
// No insurer publishes these layouts, so nothing here depends on one: a fund is any row where units x NAV = value,
// and a transaction is any dated row where units x NAV = amount and the running units move by those units.
export const times = (v, u, n) => Math.abs(Math.abs(v) - Math.abs(u * n)) <= (Math.abs(v) > 100 ? Math.max(0.6, Math.abs(v) * 0.001) : 0.06);
const fundClass = (n) => (/bond|money\s*market|gilt|debt|corporate|discontinu|liquid/i.test(n) ? 'debt' : 'equity');
const fundIn = (t) => {
  const m = String(t).match(/([A-Z][A-Za-z0-9&/+.' -]*?\bfund\b(?:\s*[-–]?\s*(?:III|II|I|\d)\b)?)/i);
  const n = m ? m[1].replace(/^.*?(?:fund\s+name|name\s+of\s+(?:the\s+)?fund|scheme)\s*[:\-]?\s*/i, '').replace(/\s+/g, ' ').trim() : '';
  return !n || n.length < 7 || /^(total|net|your|the|closing|opening|current|allocated)?\s*fund$/i.test(n) || /fund\s+(value|management|name)/i.test(String(t).slice(m.index, m.index + m[0].length + 12)) ? '' : n;
};
/** The figure that belongs to a label: later in its cell, in the next cells, or underneath it. */
function figureNear(L, re) {
  for (let i = 0; i < L.length; i++) for (let k = 0; k < L[i].segs.length; k++) {
    const g = L[i].segs[k], m = g.text.match(re);
    if (!m) continue;
    const inCell = figures([{ ...g, text: g.text.slice(m.index + m[0].length) }]);
    if (inCell.length) return inCell[0].v;
    const next = L[i].segs.slice(k + 1, k + 4), stop = next.findIndex((x) => /[A-Za-z]{4}/.test(x.text));
    const beside = figures(stop < 0 ? next : next.slice(0, stop));
    if (beside.length) return beside[0].v;
    for (const l of L.slice(i + 1, i + 4)) {
      const under = figures(l.segs.filter((x) => x.x1 >= g.x0 - 6 && x.x0 <= g.x1 + 6));
      if (under.length) return under[0].v;
    }
  }
  return null;
}

/**
 * LIC's "Statement of Product Value" for a market-linked policy: one column per fund and a Total column, with units,
 * NAV and value on separate rows, then the cover and all premiums paid since the start.
 */
function parseProductValue(pages, text) {
  const L = pages.flat().map((l) => segments(l)).filter((g) => g.length);
  const label = (g) => g.map((x) => x.text).join(' ');
  const nums = (g) => g.slice(1).filter((x) => /^-?[\d,]+(\.\d+)?$/.test(x.text.trim())).map((x) => +x.text.replace(/,/g, ''));
  const row = (re) => nums(L.find((g) => re.test(label(g)) && nums(g).length) || []);
  const names = (L.find((g) => /^name\s+of\s+the\s+fund/i.test(g[0].text)) || []).slice(1).map((x) => x.text.trim()).filter((t) => !/^total$/i.test(t));
  const units = row(/^units\b/i), nav = row(/^nav\s+as\s+on/i), values = row(/^fund\s+value/i);
  const total = values.length ? values[values.length - 1] : null;
  const all = names.map((name, i) => ({ name, units: units[i], nav: nav[i], value: values[i] })).filter((x) => x.value > 0);
  const schemes = all.filter((x) => x.units > 0 && x.nav > 0).map((x) => ({ ...x, cls: fundClass(x.name) }));
  const verified = total > 0 && all.length > 0 && schemes.length === all.length && schemes.every((x) => times(x.value, x.units, x.nav)) && Math.abs(schemes.reduce((a, x) => a + x.value, 0) - total) < 1;
  const date = (text.match(/(?:fund\s+value|nav)[^\n]{0,20}as\s+on\s+(\d{4}-\d{2}-\d{2})/i) || text.match(/as\s+on\s+(\d{4}-\d{2}-\d{2})/i) || [])[1] || '';
  // insurers start every product code (UIN) and end every fund code (SFIN) with their registration number
  const code = (text.match(/\b(\d{3})[LN]\d{3}V\d{2}\b/) || text.match(/ULIF[\dA-Z/]+?(\d{3})\b/) || [])[1];
  const out = {
    kind: 'insurance', insurer: code === '512' || /\bLIC\b|life\s+insurance\s+corporation/i.test(text) ? 'LIC' : code === '111' ? 'SBI Life' : '',
    policyNo: (text.match(/(?:policy\s*(?:no|number)|registration\s+no)\.?\s*[:\-]?\s*(\d{6,})/i) || [])[1] || '',
    months: total > 0 && date ? { [ym(date)]: { added: 0, end: total } } : {}, premiums: [], charges: [], schemes: verified ? schemes : [], verified, estimated: false,
    clash: total > 0 && !verified, unread: [], unreadRows: 0, netPremiums: false,
    summary: { fundValue: total || null, date, nextDue: '', sumAssured: row(/^insurance\s+cover/i)[0] || null, premium: null, paidTotal: null, paidToDate: row(/^total\s+premium\s+paid\s+from\s+inception/i)[0] || null },
    current: total > 0 ? { value: total, date } : null,
  };
  if (!verified) out.sample = maskSample(pages);
  return out;
}

export function parseInsurance(pages) {
  const text = pagesText(pages);
  if (/statement\s+of\s+product\s+value/i.test(text)) return parseProductValue(pages, text);
  const L = pages.flat().map((l) => { const segs = segments(l); return { segs, text: lineText(segs) }; }).filter((l) => l.segs.length);
  for (const l of L) l.date = l.segs.slice(0, 3).map((g) => dateIn(g.text)).find(Boolean) || '';
  const table = unitTable(pages.flatMap((p) => p.table || []), dateIn);
  const insurer = /sbi\s*life/i.test(text) ? 'SBI Life' : /life\s+insurance\s+corporation|\bLIC\b/.test(text) ? 'LIC' : '';
  const policyNo = (text.match(/policy\s*(?:no|number|id)\.?\s*[:\-]?\s*((?=[A-Z0-9]*\d{4})[A-Z0-9]{7,})/i) || text.match(/\b(\d[A-Z]\d{9})\b/) || (/policy/i.test(text) ? text.match(/^\s*(?:policy\s+)?No\.?\s*[:.]\s*([\dA-Z]*\d{6,})/im) || text.match(/\b(\d{9}|\d{11})\b/) : null) || [])[1] || '';

  // ---- transactions: work out which column is which from the arithmetic
  const rows = L.map((l, i) => ({ i, l, f: figures(l.segs).map((x) => x.v) })).filter((r) => r.l.date && r.f.length >= 3);
  let best = null;
  const width = Math.max(0, ...rows.map((r) => r.f.length));
  for (let v = 0; v < width; v++) for (let u = 0; u < width; u++) for (let n = 0; n < width; n++) {
    if (v === u || u === n || v === n) continue;
    const hit = rows.filter((r) => r.f[v] && r.f[u] && r.f[n] > 0 && times(r.f[v], r.f[u], r.f[n]));
    if (!hit.length) continue;
    const mean = (k) => hit.reduce((a, r) => a + Math.abs(r.f[k]), 0) / hit.length;
    const spread = (k) => hit.reduce((a, r) => a + Math.abs(Math.abs(r.f[k]) - mean(k)), 0) / hit.length / (mean(k) || 1);
    const score = hit.length + (hit.length > 1 && spread(n) < spread(u) ? 0.5 : 0); // the NAV drifts, the units jump about
    if (!best || score > best.score) best = { v, u, n, score };
  }
  const txns = [];
  let section = '';
  L.forEach((l, i) => {
    if (!l.date) { const f = fundIn(l.text); if (f && !figures(l.segs).length) section = f; return; }
    const f = figures(l.segs).map((x) => x.v), words = l.segs.filter((g) => /[A-Za-z]{3}/.test(g.text) && !/^\d{1,2}[-/ ][A-Za-z]{3}/.test(g.text)).map((g) => g.text).join(' ');
    if (!best || f.length < 3 || !(f[best.n] > 0) || !times(f[best.v], f[best.u], f[best.n])) return;
    txns.push({ date: l.date, what: words || 'Transaction', fund: fundIn(words) || section, amount: f[best.v], units: f[best.u], nav: f[best.n], rest: f.filter((_, k) => ![best.v, best.u, best.n].includes(k)), i });
  });
  // running units, per fund: a leftover column that moves by exactly this row's units
  const byFund = new Map();
  for (const t of txns) byFund.set(t.fund, [...(byFund.get(t.fund) || []), t]);
  for (const list of byFund.values()) list.forEach((t, k) => {
    const prev = list[k - 1];
    t.balance = t.rest.find((b) => (prev?.balance != null ? Math.abs(Math.abs(b - prev.balance) - Math.abs(t.units)) < 0.002 : b >= Math.abs(t.units) - 0.002)) ?? null;
    if (prev?.balance != null && t.balance != null) t.out = t.balance < prev.balance;
  });

  // ---- what is held now
  let funds = [];
  const unread = []; // rows that name a fund and hold figures, yet do not add up
  for (const l of L) {
    if (l.date && best) continue;
    const f = figures(l.segs).map((x) => x.v).filter((x) => x > 0);
    let hit = null;
    for (let v = 0; v < f.length && !hit; v++) for (let u = 0; u < f.length && !hit; u++) for (let n = 0; n < f.length && !hit; n++) if (v !== u && u !== n && v !== n && f[v] > f[n] && f[v] > 1 && f[n] !== 1 && f[u] !== 1 && times(f[v], f[u], f[n])) hit = { value: f[v], units: f[u], nav: f[n] };
    if (!hit) { if (!l.date && f.filter((x) => x > 1).length >= 2 && fundIn(l.text)) unread.push(fundIn(l.text)); continue; }
    const name = fundIn(l.text) || l.segs.filter((g) => /[A-Za-z]{4}/.test(g.text)).map((g) => g.text).join(' ').trim();
    const head = L.slice(Math.max(0, L.indexOf(l) - 8), L.indexOf(l)).flatMap((x) => x.segs), at = (re) => { const h = head.filter((g) => re.test(g.text)).pop(); return h ? (h.x0 + h.x1) / 2 : null; };
    const navX = at(/\bNAV\b/i), pos = figures(l.segs);
    const px = (val) => pos.find((y) => y.v === val)?.x ?? 0;
    if (navX != null && Math.abs(px(hit.units) - navX) < Math.abs(px(hit.nav) - navX)) [hit.units, hit.nav] = [hit.nav, hit.units];
    if (/fund|equity|bond|market|growth|units?|nav|balance/i.test(`${name} ${head.map((g) => g.text).join(' ')}`)) funds.push({ name: name || 'Fund', ...hit });
  }
  const sideways = funds.length ? { schemes: [] } : npsSchemes(L); // funds across, figures down
  if (sideways.schemes.length > 1 && sideways.checked) funds = sideways.schemes.filter((x) => x.value > 0);
  const sumRow = L.filter((l) => /^(grand\s+)?total\b(?!.*(premium|charge|units))/i.test(l.text.trim()) && !l.date).map((l) => Math.max(0, ...figures(l.segs).map((x) => x.v))).pop() || null;
  const total = (funds.length && sumRow >= Math.max(...funds.map((x) => x.value)) - 1 ? sumRow : null) ?? figureNear(L, /total\s+fund\s+value|fund\s+value|policy\s+value|surrender\s+value/i);
  if (!funds.length) { // one fund, each figure beside its label
    const u = figureNear(L, /(closing|total|balance|available)\s*(balance)?\s*\(?\s*(in\s+)?units?\)?|no\.?\s*of\s+units|units\s+held/i), n = figureNear(L, /\bNAV\b(\s+as\s+on\s+[\w/-]+)?/i);
    if (u && n && total && times(total, u, n)) funds = [{ name: [...byFund.keys()].find(Boolean) || fundIn(text) || 'Fund', units: u, nav: n, value: total }];
  }
  let estimated = false;
  if (!funds.length && total == null) for (const [name, list] of byFund) { // no summary: units left x the last NAV used
    const last = [...list].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.i - b.i)).pop();
    if (last?.balance > 0) { funds.push({ name: name || 'Fund', units: last.balance, nav: last.nav, value: Math.round(last.balance * last.nav * 100) / 100 }); estimated = true; }
  }
  funds = funds.map((x) => ({ ...x, cls: fundClass(x.name) }));
  const sum = Math.round(funds.reduce((a, x) => a + x.value, 0) * 100) / 100;
  const agrees = total == null || Math.abs(total - sum) <= Math.max(1, sum * 0.002) || (!unread.length && funds.some((x) => Math.abs(x.value - total) < 1 && total !== sumRow));
  const value = funds.length && agrees ? sum : total;

  // ---- premiums
  const isPremium = (t) => /premium|renewal|instal?l?ment|top[\s-]?up/i.test(t) && !/charge|allocation|\btax\b|\bgst\b|waiver|next/i.test(t.replace(/net\s+of\s+[^,]*/i, ''));
  const premiums = [], charges = [], addPremium = (date, amount) => { const same = premiums.find((x) => x.date === date); if (same) same.amount = Math.round((same.amount + amount) * 100) / 100; else premiums.push({ date, amount }); };
  if (txns.length) for (const t of txns) {
    const amt = Math.abs(t.amount);
    if (isPremium(t.what) && !t.out) addPremium(t.date, amt); // one premium can buy several funds
    else if (/charge|mortality|admin|fee|tax|gst|allocation/i.test(t.what)) charges.push({ date: t.date, what: t.what, amount: amt });
  } else {
    const paidDoc = /premium\s+(paid|payment|receipt|deposit|acknowledg|certificate)|receipt|80\s*C/i.test(text);
    const seen = new Set();
    for (const l of L) {
      const inRow = l.date || (paidDoc && l.segs.map((g) => dateIn(g.text)).find(Boolean));
      if (!inRow || !(paidDoc || isPremium(l.text)) || /total|sum\s+assured|maturity|birth|commencement/i.test(l.text)) continue;
      const n = l.segs.filter((g) => !dateIn(g.text) && isAmount(g.text) && /[.,]/.test(g.text)).map((g) => amountOf(g.text).value).filter((v) => v >= 100);
      if (!n.length) continue;
      const all = figures(l.segs).map((x) => x.v), withTax = n.find((x) => all.some((y, j) => all.some((z, k) => j !== k && y > 0 && z > 0 && y < x && z < x && Math.abs(y + z - x) < 0.02)));
      const key = `${inRow}:${withTax || n[0]}`;
      if (!seen.has(key)) { seen.add(key); premiums.push({ date: inRow, amount: withTax || n[0] }); }
    }
  }
  const premium = labelled(pages, /(installment|instalment|modal)\s*premium(\s+amount)?|^\s*premium\s+amount/i)?.value ?? (+((text.match(/premium\s+amount\s*[:.]?\s*(\d[\d,]*(?:\.\d+)?)/i) || [])[1] || '').replace(/,/g, '') || null);
  const paidTotal = figureNear(L, /total\s+premiums?\s*(amount\s*)?(paid|received|deposited)|premiums?\s+paid\s+(till|to|up\s*to)\s*date|total\s+amount\s+paid/i);
  const paidToDate = figureNear(L, /(total\s+)?premiums?\s+(amount\s+)?(paid|received)\s+(till|to|up\s*to|until)\s*-?\s*date|total\s+premiums?\s+paid\s+since/i); // everything ever paid, unlike a yearly certificate
  if (!premiums.length && !txns.length) {
    const on = labelled(pages, /(receipt|payment|paid|transaction)\s*(date|on)/i, 'date');
    const amt = figureNear(L, /(total\s+)?(premium|amount)\s*(amount\s*)?(paid|received)|total\s+premium/i) || premium;
    if (on && amt) premiums.push({ date: on, amount: amt });
  }

  const lastRow = txns.map((t) => t.date).sort().pop() || '';
  const d = (re) => readDate((text.match(new RegExp(`${re}\\s*:?\\s*(?:is\\s*)?${LONG_DATE.replace('[-/]\\d{1,2}[-/]', '[-/.]\\d{1,2}[-/.]')}`, 'i')) || [])[1]);
  const asOn = d('(?:fund\\s+value|NAV|units?|value|valuation|balance)[^\\n]{0,40}?as\\s+(?:on|at)') || d('as\\s+(?:on|at)') || labelled(pages, /(valuation|statement|nav)\s*(generated\s*)?(date|on)/i, 'date') || (estimated ? lastRow : '') || lastRow;
  const due = labelled(pages, /next\s+(premium\s+)?due(\s+(date|on))?|(premium\s+)?due\s+date/i, 'date');
  const nextDue = due && !premiums.some((x) => x.date >= due) ? due : ''; // a due date already paid is not the next one
  const sumAssured = labelled(pages, /sum\s+assured/i);
  const months = {};
  for (const p of premiums) { const r = (months[ym(p.date)] ||= { added: 0 }); r.added = Math.round((r.added + p.amount) * 100) / 100; }
  if (value && asOn) (months[ym(asOn)] ||= { added: 0 }).end = value;
  const verified = !!(funds.length && agrees && !estimated && !unread.length);
  const unreadRows = L.filter((l) => l.date && figures(l.segs).length >= 2 && !/opening/i.test(l.text)).length - txns.length;
  const out = {
    kind: 'insurance', insurer, policyNo, months, premiums, unread, unreadRows: best ? unreadRows : 0, schemes: agrees ? funds : [], charges, verified, estimated, clash: !!(funds.length && !agrees),
    netPremiums: txns.length > 0, // unit rows show what was invested after charges, not the premium itself
    summary: { fundValue: value ?? null, date: value ? asOn : '', nextDue: nextDue || '', sumAssured: sumAssured?.value ?? null, premium, paidTotal, paidToDate },
    current: value ? { value, date: asOn || '' } : null,
  };
  // SBI Life prints "FUP", the first premium not yet paid: it is the next due date, and with the start date and
  // the frequency it tells how many premiums have been paid
  const start = d('risk(?:\\s+commencement)?\\s+date'), fup = d('\\bFUP(?:\\s+date)?'), every = { monthly: 1, quarterly: 3, half: 6, annually: 12, annual: 12, yearly: 12 }[(text.match(/premium\s+frequency\W*(monthly|quarterly|half|annually|annual|yearly)/i) || [])[1]?.toLowerCase()];
  if (fup) {
    out.summary.nextDue ||= fup;
    const gap = start && every ? ((+fup.slice(0, 4) - +start.slice(0, 4)) * 12 + (+fup.slice(5, 7) - +start.slice(5, 7))) / every : 0;
    if (gap >= 1 && Number.isInteger(gap) && premium >= 100) { out.summary.paidToDate ??= gap * premium; out.premiumsCounted = gap; }
  }
  if (table) {
    const sure = table.printed != null && Math.abs(table.printed - table.total) <= Math.max(1, table.printed * 0.002);
    const closing = table.closing;
    const use = closing.length > 0 || (table.funds.length > 0 && table.opened && !table.unclear && !table.badFunds.length && !table.unread && table.funds.every((x) => x.units > 0 && x.nav > 0));
    const value2 = closing.length ? Math.round(closing.reduce((a, x) => a + x.value, 0) * 100) / 100 : table.printed || (use ? table.total : null);
    if (closing.length) { table.funds = closing; const to = [...text.matchAll(/\bTO\s*[:.]?\s*(\d{1,2}[-/]\d{1,2}[-/]\d{4})/g)].map((m) => dateIn(m[1])).find((x) => x >= table.date); if (to) table.date = to; }
    Object.assign(out, { schemes: use ? table.funds.map((x) => ({ ...x, cls: fundClass(x.name) })) : [], unread: [], unreadRows: table.unread, tableUnproved: !use, verified: use && ((closing.length > 0 && !table.loose) || (sure && !table.unread)), loose: table.loose, estimated: use && !sure && !closing.length, clash: false, netPremiums: !table.hasCharges,
      premiums: table.txns.filter((t) => /^(RP|TP|FP)$/.test(t.code) && t.amount > 0).map((t) => ({ date: t.date, amount: t.amount })), charges: table.txns.filter((t) => /^(PR|AF|ADM|SF|PCD|BCD|GCD)$/.test(t.code) && (t.amount || t.charge)).map((t) => ({ date: t.date, what: { PR: 'Risk premium', AF: 'Administration fee', ADM: 'Administration charge' }[t.code] || 'Charge', amount: Math.abs(t.charge || t.amount) })) });
    out.months = {};
    for (const p of out.premiums) { const r = (out.months[ym(p.date)] ||= { added: 0 }); r.added += p.amount; }
    out.current = value2 ? { value: value2, date: table.date } : null;
    out.summary.fundValue = value2; out.summary.date = value2 ? table.date : '';
    if (value2) (out.months[ym(table.date)] ||= { added: 0 }).end = value2;
    if (!out.verified) out.sample = maskSample(pages);
    return out;
  }
  if ((/\bNAV\b|unit\s+statement/i.test(text) && !verified) || (!out.current && !premiums.length)) out.sample = maskSample(pages);
  return out;
}

// ---------- detection and the one entry point ----------
export function detectKind(text) {
  if (/statement\s+of\s+product\s+value/i.test(text)) return 'insurance';
  if (/folio\s*(number|no)/i.test(text) && /summary\s+of\s+holdings/i.test(text) && /unit\s+balance|balance\s+units/i.test(text) && !/consolidated\s+account/i.test(text)) return 'mf';
  if (/CAMSCASWS|KFINCASWS|consolidated\s+account\s+(statement|summary)/i.test(text) && /folio/i.test(text)) return 'cas';
  if (/consolidated\s+account\s+statement/i.test(text) && /\b(NSDL|CDSL)\b/.test(text)) return 'cas';
  if (/\bPRAN\b|permanent\s+retirement\s+account/i.test(text) && /scheme\s*wise|holdings?\s*\(\s*investments?\s*\)|NPS[\s-]*(transaction|holding|account)?\s*statement|pension\s+fund\s+scheme|scheme\s+(preference|choice)|statement\s+for\s+tier|transaction\s+statement/i.test(text)) return 'nps';
  if (/total\s+(amount\s+)?due/i.test(text) && /min(imum)?\.?\s+(amount\s+)?due/i.test(text)) return 'card';
  if (/provident\s+fund|EPFO|member\s+passbook/i.test(text) && /(wage|contribution|employee\s+share|ee\s+share)/i.test(text)) return 'epf';
  const ledgerHead = /(debit|withdrawal)[\s\S]{0,60}balance/i.test(text);
  if (!ledgerHead && /sbi\s*life|life\s+insurance/i.test(text) && /unit\s+statement|fund\s+value|premium\s+(paid|receipt|payment|certificate|acknowledg)|sum\s+assured|policy\s*(no|number|id|status)/i.test(text)) return 'insurance';
  if (/policy\s*(no|number)/i.test(text) && /(premium|fund\s+value|surrender|sum\s+assured)/i.test(text)) return 'insurance';
  if (/\bPRAN\b/i.test(text) && /national\s+pension|tier\s*-?\s*i/i.test(text) && !/(debit|withdrawal)[\s\S]{0,60}balance/i.test(text)) return 'nps';
  if (/balance/i.test(text) && /(debit|withdraw|credit|deposit|narration|particulars)/i.test(text)) return 'bank';
  const dated = text.split('\n').filter((l) => /^\s*\d{1,2}[-/. ][A-Za-z0-9]{1,9}[-/. ,]+\d{2,4}\b/.test(l) && /\d\.\d{2}\s*(Cr|Dr|CR|DR)?\s*$/.test(l)).length;
  if (dated >= 3 && /(account|a\/c|statement|savings|bank)/i.test(text)) return 'bank';
  return 'unknown';
}
export const KIND_LABEL = { bank: 'Bank statement', card: 'Credit-card bill', epf: 'EPF passbook', nps: 'NPS statement', insurance: 'Insurance policy document', cas: 'Mutual-fund statement (CAS)', mf: 'Mutual-fund folio statement', unknown: 'Statement not recognised' };

const BANKS = [['SBI', 'SBIN', /state\s+bank\s+of\s+india|\bSBI\b|\bYONO\b/i], ['Canara Bank', 'CNRB', /canara/i], ['HDFC Bank', 'HDFC', /hdfc/i], ['ICICI Bank', 'ICIC', /icici/i], ['Axis Bank', 'UTIB', /axis\s+bank/i], ['Kotak Bank', 'KKBK', /kotak/i],
  ['PNB', 'PUNB', /punjab\s+national/i], ['Bank of Baroda', 'BARB', /bank\s+of\s+baroda/i], ['Indian Bank', 'IDIB', /\bindian\s+bank\b/i], ['Indian Overseas Bank', 'IOBA', /indian\s+overseas/i], ['Union Bank', 'UBIN', /union\s+bank/i], ['IDFC First Bank', 'IDFB', /idfc/i], ['Federal Bank', 'FDRL', /federal\s+bank/i], ['IndusInd Bank', 'INDB', /indusind/i], ['TMB', 'TMBL', /tamilnad\s+mercantile/i], ['Yes Bank', 'YESB', /\byes\s+bank\b/i]];
/**
 * Bank name and account last 4 digits, for matching to your accounts. Only the part above the first transaction counts:
 * payments below it name other banks ("SBI Card" in a Canara statement), which is not whose statement it is.
 */
export function bankIdentity(text) {
  const lines = String(text).split('\n'), isRow = (l) => /^\s*(\d{1,4}\s+)?\d{1,2}[-/. ][A-Za-z0-9]{1,9}[-/. ,]+\d{2,4}\b/.test(l) && /\d\.\d{2}\b/.test(l);
  const first = lines.findIndex(isRow), head = (first < 0 ? lines.slice(0, 40) : lines.slice(0, first)).join('\n');
  const byIfsc = (t) => { const c = (t.match(/IFS\s*C?(?:\s*code)?[^A-Za-z0-9]{0,12}([A-Z]{4})0[A-Z0-9]{6}\b/i) || [])[1]; return c && BANKS.find((b) => b[1] === c.toUpperCase()); };
  const byName = (t) => BANKS.map((b) => [t.search(b[2]), b]).filter(([at]) => at >= 0).sort((a, b) => a[0] - b[0])[0]?.[1];
  // footers may name the bank in full; short forms there could be anyone
  const foot = lines.filter((l, i) => i > first && !isRow(l)).join('\n');
  const full = (t) => (/canara\s*bank|canarabank/i.test(t) ? BANKS[1] : /yono\s+(sbi|app)|this\s+is\s+a\s+computer\s+generated[\s\S]{0,200}state\s+bank\s+of\s+india/i.test(t) ? BANKS[0] : null);
  const bank = (byIfsc(head) || byName(head) || byIfsc(foot) || full(foot))?.[0] || '';
  const acct = (t) => (t.match(/(?:a\/?c|account)\.?\s*(?:no|number|num)\b\.?\s*[:\-]?\s*[X*x\d\s]*?(\d{4})\b(?!\s*\d)/i) || t.match(/(?:x{3,}|\*{3,})(\d{4})\b/i) || [])[1] || '';
  return { bank, last4: acct(head) };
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
  } else out = { kind, months: {}, ...(kind === 'mf' ? {} : { sample: maskSample(pages) }) };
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
  if (detectKind(rows.map((r) => r.join('  ')).join('\n')) === 'nps') { // the NPS site's CSV: each cell becomes a positioned piece of text
    const lines = rows.map((r) => ({ chars: r.map((c, i) => ({ text: String(c ?? '').trim(), x0: i * 1000, x1: i * 1000 + 10, h: 7 })).filter((c) => c.text) })).filter((l) => l.chars.length);
    const out = parseNps([lines]);
    out.warnings = warningsFor(out);
    return out;
  }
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
  if (p.kind === 'nps' && p.clash) w.push('The scheme figures do not fully agree with each other. Compare them with the statement before saving.');
  if (p.kind === 'insurance' && p.clash) w.push('The funds do not add up to the total printed on the statement. Compare them before saving.');
  if (p.kind === 'insurance' && p.estimated) w.push('No fund summary was found, so the value is the units left × the last NAV on the statement. Compare it with the app before saving.');
  if (p.kind === 'insurance' && p.loose) w.push('The fund value is as printed, but its units and NAV could not be confirmed. Compare it with the app before saving.');
  if (p.kind === 'insurance' && p.tableUnproved) w.push('The small figures in the units table could not be read reliably, so no fund value is shown. Type it below from the Smart Care app.');
  else if (p.kind === 'insurance' && !p.current && !p.premiums?.length) w.push('Neither a fund value nor premium payments were found in this document.');
  return w;
}

/** HTML table saved with an .xls name (some bank "Excel" downloads) -> rows. Needs a DOMParser (browser). */
export function rowsFromHtml(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return [...doc.querySelectorAll('tr')].map((tr) => [...tr.querySelectorAll('th,td')].map((td) => td.textContent.replace(/\s+/g, ' ').trim()));
}
