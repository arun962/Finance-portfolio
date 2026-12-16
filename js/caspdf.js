// Reads a CAMS / KFintech DETAILED Consolidated Account Statement PDF on the device (phone or laptop),
// with no server and no Python. JavaScript port of casparser 1.5's DETAILED parser
// (https://github.com/codereverser/casparser), Copyright (c) 2020 Sandeep Somasekharan,
// MIT License (full text in vendor/casparser/LICENSE). PDF.js supplies the text positions.
// Output has the same shape as `casparser ... -o cas.json`, so it feeds importers.parseCasparser.

// ---------- text extraction (≈ casparser/parsers/extract.py) ----------

const Y_TOL = 1.5;

/** Line text with spaces where the x-gap is significant (casparser Line.text). */
function renderChars(chars) {
  const cs = [...chars].sort((a, b) => a.x0 - b.x0);
  if (!cs.length) return '';
  const hs = cs.map((c) => c.h).sort((a, b) => a - b);
  const gap = Math.max(1.0, 0.36 * hs[Math.floor(hs.length / 2)]);
  let out = '', prev = null;
  for (const c of cs) {
    if (prev !== null && c.x0 - prev > gap) out += ' ';
    out += c.text;
    prev = c.x1;
  }
  return out;
}

class Line {
  constructor(baseline, ch) { this.baseline = baseline; this.chars = [ch]; }
  get text() { return this._t ?? (this._t = renderChars(this.chars)); }
}

/**
 * Page text -> top-down lines of positioned characters. PDF.js gives runs with exact start and width;
 * characters inside a run are spread evenly across it (exact at both ends, close in between).
 * Rotated text (CAMS/KFin side watermark) is left out of lines but kept in `raw` for issuer detection.
 */
export function linesFromTextContent(items) {
  const chars = [];
  let raw = '';
  for (const it of items) {
    if (!it.str) continue;
    raw += it.str + (it.hasEOL ? '\n' : ' ');
    const [a, b, c, d, e, f] = it.transform;
    if (Math.abs(b) > 1e-6 || Math.abs(c) > 1e-6) continue; // rotated
    const size = Math.hypot(c, d) || it.height || 8;
    const n = it.str.length;
    const w = it.width / n;
    for (let k = 0; k < n; k++) {
      const t = it.str[k];
      if (/\s/.test(t)) continue;
      chars.push({ text: t, x0: e + k * w, x1: e + (k + 1) * w, y0: f, h: 0.7 * size });
    }
  }
  chars.sort((p, q) => q.y0 - p.y0);
  const lines = [];
  for (const ch of chars) {
    const ln = lines[lines.length - 1];
    if (ln && Math.abs(ch.y0 - ln.baseline) <= Y_TOL) {
      ln.chars.push(ch);
      ln.baseline = (ln.baseline * (ln.chars.length - 1) + ch.y0) / ln.chars.length;
    } else lines.push(new Line(ch.y0, ch));
  }
  return { lines, raw };
}

// ---------- column detection (≈ cams_detailed.py) ----------

const TXN_HEADER_LABELS = new Set(['Date', 'Transaction', 'Amount', 'Units', 'Price', 'Unit', 'Balance', 'NAV']);
const TXN_MIN_HITS = 4;
const ALIGN = { Date: 'left', Transaction: 'left', Amount: 'right', Units: 'right', Price: 'right', 'Unit Balance': 'right', NAV: 'right' };
const HEADER_WINDOW_Y = 15.0;
const NUMERIC_ZONE_WIDTH = 55.0;
const CONTINUATION_MAX_GAP = 10.0;

function wordsOnLine(line, minGap = 0.5) {
  const cs = [...line.chars].sort((a, b) => a.x0 - b.x0);
  const words = [];
  let cur = '', x0 = null, x1 = null;
  for (const c of cs) {
    if (cur && c.x0 - x1 > minGap) { words.push([cur, x0, x1]); cur = ''; }
    if (!cur) x0 = c.x0;
    cur += c.text;
    x1 = c.x1;
  }
  if (cur) words.push([cur, x0, x1]);
  return words;
}

function buildColumns(words) {
  const cols = [];
  for (const [text, x0, x1] of words) {
    if (text === 'Unit' && words.some((w) => w[0] === 'Balance')) {
      const bal = words.find((w) => w[0] === 'Balance' && Math.abs((w[1] + w[2]) / 2 - (x0 + x1) / 2) < 30);
      if (bal) cols.push({ label: 'Unit Balance', lo: Math.min(x0, bal[1]), hi: Math.max(x1, bal[2]), align: 'right' });
    } else if (ALIGN[text] && text !== 'Unit' && text !== 'Balance') {
      cols.push({ label: text, lo: x0, hi: x1, align: ALIGN[text] });
    }
  }
  return cols.sort((a, b) => a.lo - b.lo);
}

function detectTxnColumns(lines, start = 0) {
  for (let i = start; i < lines.length; i++) {
    const win = [lines[i]];
    for (let j = i + 1; j < lines.length; j++) {
      if (lines[i].baseline - lines[j].baseline > HEADER_WINDOW_Y) break;
      win.push(lines[j]);
    }
    const words = win.flatMap((l) => wordsOnLine(l));
    const labels = new Set(words.map((w) => w[0]).filter((w) => TXN_HEADER_LABELS.has(w)));
    if (labels.size < TXN_MIN_HITS) continue;
    return [i, i + win.length - 1, buildColumns(words)];
  }
  return null;
}

function columnRanges(cols) {
  const sorted = [...cols].sort((a, b) => (a.lo + a.hi) / 2 - (b.lo + b.hi) / 2);
  return sorted.map((col, i) => {
    if (col.align === 'right') return [col, col.hi - NUMERIC_ZONE_WIDTH, col.hi + 3.0];
    const nxt = sorted[i + 1];
    const hi = nxt ? (nxt.align === 'right' ? nxt.hi - NUMERIC_ZONE_WIDTH : nxt.lo - 3.0) : Infinity;
    return [col, col.lo - 3.0, hi];
  });
}

function assignCells(line, cols) {
  const ranges = columnRanges(cols);
  const cells = Object.fromEntries(cols.map((c) => [c.label, []]));
  for (const ch of line.chars) {
    const mid = (ch.x0 + ch.x1) / 2;
    for (const [col, lo, hi] of ranges) if (lo <= mid && mid < hi) { cells[col.label].push(ch); break; }
  }
  const out = {};
  for (const [label, chars] of Object.entries(cells)) if (chars.length) out[label] = renderChars(chars).trim();
  return out;
}

// ---------- regexes (verbatim from casparser where possible) ----------

const FOLIO_LINE_RE = /Folio\s+No\s*:\s*(\d+(?:\s*\/\s*\d+)?)(?:.*?PAN\s*:\s*([A-Z]{5}\d{4}[A-Z]))?(?:.*?KYC\s*:\s*(OK|NOT OK))?(?:.*?PAN\s*:\s*(OK|NOT OK))?/;
const INLINE_ISIN_RE = /[-\s]*ISIN\s*:\s*([A-Z0-9]+)/i;
const INLINE_ADVISOR_RE = /[-\s]*\(\s*Advisor\s*:\s*([^)]+?)\)/i;
const INLINE_ADVISOR_RE_G = /[-\s]*\(\s*Advisor\s*:\s*([^)]+?)\)/gi;
const SCHEME_HEAD_RTA_RE = /Registrar\s*:\s*(\S+)/i;
const FULL_ISIN_RE = /^INF[0-9A-Z]{8}\d$/;
const ISIN_ANYWHERE_RE = /\bINF[0-9A-Z]{8}\d\b/;
const RTA_TOKEN_RE = /\b(CAMS|KFINTECH|KFIN|KARVY)\b/i;
const OPEN_BAL_RE = /Opening\s+Unit\s+Balance\s*:?\s*([\d,.]+)/i;
const CLOSE_BAL_RE = /Closing\s+Unit\s+Balance\s*:?\s*([\d,.]+)/i;
const NAV_RE = /NAV\s+on\s+(\d{2}-[A-Za-z]{3}-\d{4})\s*:\s*INR\s*([\d,.]+)/i;
const VALUATION_RE = /(?:Valuation|Market\s+Value)\s+on\s+(\d{2}-[A-Za-z]{3}-\d{4})\s*:\s*INR\s*([\d,.]+)/i;
const COST_VALUE_RE = /Total\s+Cost\s+Value\s*:?\s*([\d,.]+)/i;
const NOMINEE_RE = /Nominee\s+1\s*:\s*([^:]*?)\s*(?:Nominee\s+2\s*:\s*([^:]*?)\s*(?:Nominee\s+3\s*:\s*(.*?))?)?$/i;
const STMT_PERIOD_RE = /(\d{2}-[A-Za-z]{3}-\d{4})\s+To\s+(\d{2}-[A-Za-z]{3}-\d{4})/i;
const AMC_RE = /^(.+?\s+(?:MF|Mutual\s*Fund|Fund\s*House))$/i;
const DATE_CELL_RE = /^\s*(\d{1,2}[-\s]*[A-Za-z]{3}[-\s]*\d{4})/;
const HEADER_MARKER_RE = /Registrar\s*:|Advisor\s*:|ISIN\s*:|Nominee\s+\d|\bARN-?\d+\b|\bINA\d+\b/i;
const SCHEME_CODE_RE = /^\s*(?=[A-Z0-9 ]{0,40}[A-Z])[A-Z0-9]+(?: [A-Z0-9]+)*-/i;
const TRAILING_MARKER_RE = /(Registrar\s*:|Advisor\s*:|ISIN\s*:|\(\s*Advisor\s*:)\s*$/i;
const NAME_EXCISE_ISIN_RE = /[-\s]*ISIN\s*:\s*INF[A-Z0-9]*/gi;
const NAME_TERMINATOR_RE = /\(\s*Advisor\s*:|Registrar\s*:?|Nominee\s+\d|\bARN-?\d+\b|\bINA\d+\b|\b(?:CAMS|KFINTECH|KFIN|KARVY)\b/i;
const ADVISOR_CODE_RE = /\b(ARN-?\d+|INA\d+)\b/i;
const HOLDER_NAME_CHARS_RE = /^[A-Z][A-Za-z .'&-]*$/;

// ---------- classification (≈ _classify.py) ----------

const DIVIDEND_RE = /(?:div\.|dividend|idcw)[\s\S]*?@\s*Rs\.\s*([\d.]+)(?:\s+per\s+unit)?/i;
const STP_RE = /\bs\s*t\s*p\b|systematic\s+transfer/i;
const GIFT_FOLIO_RE = /Folio\s+No\s*[:.]\s*(\d+)/i;
const REVERSAL_RE = /revers(?:al|ed)|rejection|dishonoured|mismatch|insufficient\s+balance|payment\s+not\s+received/i;

export function transactionType(description, units) {
  const d = description.toLowerCase();
  const div = d.match(DIVIDEND_RE);
  if (div) return [/reinvest/i.test(d) ? 'DIVIDEND_REINVEST' : 'DIVIDEND_PAYOUT', div[1]];
  if (units == null) {
    if (d.includes('stt')) return ['STT_TAX', null];
    if (d.includes('stamp')) return ['STAMP_DUTY_TAX', null];
    if (d.includes('tds')) return ['TDS_TAX', null];
    return ['MISC', null];
  }
  if (units > 0) {
    if (d.includes('gift')) return ['GIFT_IN', null];
    if (REVERSAL_RE.test(d)) return ['REVERSAL', null];
    if (d.includes('transmission')) return ['TRANSMISSION_IN', null];
    if (d.includes('switch') || STP_RE.test(d)) return [d.includes('merger') ? 'SWITCH_IN_MERGER' : 'SWITCH_IN', null];
    if (d.includes('segregat')) return ['SEGREGATION', null];
    if (d.includes('bonus')) return ['BONUS', null];
    if (d.includes('sip') || d.includes('systematic') || /instal+ment/i.test(d) || /sys[\s\S]+?invest/i.test(d)) return ['PURCHASE_SIP', null];
    return ['PURCHASE', null];
  }
  if (units < 0) {
    if (d.includes('gift')) return ['GIFT_OUT', null];
    if (REVERSAL_RE.test(d)) return ['REVERSAL', null];
    if (d.includes('transmission')) return ['TRANSMISSION_OUT', null];
    if (d.includes('switch') || STP_RE.test(d)) return [d.includes('merger') ? 'SWITCH_OUT_MERGER' : 'SWITCH_OUT', null];
    return ['REDEMPTION', null];
  }
  return ['UNKNOWN', null];
}

function parsedSchemeName(s) {
  s = s.replace(/\((formerly|erstwhile)[\s\S]+?\)/gi, '').trim();
  s = s.replace(/\((Demat|Non-Demat)[\s\S]*/i, '').trim();
  s = s.replace(/\s+/g, ' ').trim();
  return s.replace(/[^a-zA-Z0-9_)]+$/, '').trim();
}

// ---------- numbers and dates ----------

/** '(1,234.50)' -> '-1234.50' as a string (casparser keeps Decimals; JSON carries strings). */
function dec(s) {
  if (s == null) return null;
  s = String(s).trim();
  if (!s) return null;
  const neg = s.startsWith('(') || s.startsWith('-');
  s = s.replace(/^\(/, '').replace(/\)$/, '').replace(/^-/, '').replace(/,/g, '');
  if (!/^\d*\.?\d+$/.test(s)) return null;
  return neg ? `-${s}` : s;
}
const MON = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' };
function isoFromCas(s) {
  const m = String(s).match(/(\d{1,2})-([A-Za-z]{3})-(\d{4})/);
  return m ? `${m[3]}-${MON[m[2].toLowerCase()]}-${m[1].padStart(2, '0')}` : s;
}

// ---------- scheme header region (≈ _build_scheme_from_buffer) ----------

const isHeaderLine = (t) => HEADER_MARKER_RE.test(t) || RTA_TOKEN_RE.test(t) || SCHEME_CODE_RE.test(t);

function looksLikeHolderName(text) {
  const t = text.split(/\s+/).filter(Boolean).join(' ');
  const words = t.split(' ');
  if (!(words.length >= 2 && words.length <= 8 && t.length <= 80)) return false;
  if (!HOLDER_NAME_CHARS_RE.test(t)) return false;
  if (!words.every((w) => w === '&' || /^[A-Z]/.test(w))) return false;
  if (words.filter((w) => TXN_HEADER_LABELS.has(w)).length >= TXN_MIN_HITS) return false;
  return !isHeaderLine(t);
}

function expectsContinuation(text) {
  if (TRAILING_MARKER_RE.test(text.trim())) return true;
  const adv = /\(\s*Advisor\s*:/i.exec(text);
  return !!adv && !text.slice(adv.index + adv[0].length).includes(')');
}

function findSchemeLine(lines) {
  for (let k = 0; k < lines.length; k++) {
    if (!SCHEME_CODE_RE.test(lines[k])) continue;
    if (lines[k].split('-')[0].trim().toUpperCase() === 'ARN') continue;
    return k;
  }
  return null;
}

function headerMembers(lines) {
  const out = [];
  let forced = false;
  lines.forEach((ln, i) => {
    if (forced || isHeaderLine(ln)) { out.push(i); forced = expectsContinuation(ln); } else forced = false;
  });
  return out;
}

function regionCandidate(buf) {
  const lines = buf.map((s) => s.trim()).filter(Boolean);
  if (!lines.length) return null;
  const sIdx = findSchemeLine(lines);
  if (sIdx === null) return null;
  const members = headerMembers(lines);
  const headerText = members.map((k) => lines[k]).join(' ');
  if (!headerText.includes('Registrar')) return null;
  return { lines, sIdx, members, headerText };
}

function buildScheme(buf, period) {
  const cand = regionCandidate(buf);
  if (!cand) return null;
  const { lines, sIdx, members, headerText } = cand;
  const dash = lines[sIdx].indexOf('-');
  const code = lines[sIdx].slice(0, dash).trim();
  let nameText = [lines[sIdx].slice(dash + 1), ...members.filter((k) => k > sIdx).map((k) => lines[k])].join(' ');
  nameText = nameText.replace(INLINE_ADVISOR_RE_G, '').replace(NAME_EXCISE_ISIN_RE, '');
  const cut = NAME_TERMINATOR_RE.exec(nameText);
  const name = parsedSchemeName(cut ? nameText.slice(0, cut.index) : nameText);

  let isin = (headerText.match(INLINE_ISIN_RE) || [])[1]?.trim() || null;
  if (!isin || !FULL_ISIN_RE.test(isin)) isin = (headerText.match(ISIN_ANYWHERE_RE) || [])[0] || null;
  let advisor = (headerText.match(INLINE_ADVISOR_RE) || [])[1]?.trim() || null;
  if (advisor) { const ac = advisor.match(ADVISOR_CODE_RE); if (ac) advisor = ac[1]; }
  const rtaTok = headerText.match(RTA_TOKEN_RE);
  const rta = rtaTok ? rtaTok[1].toUpperCase() : ((headerText.match(SCHEME_HEAD_RTA_RE) || [])[1] || 'CAMS');
  let nominees = [];
  for (const ln of lines) {
    const nm = ln.match(NOMINEE_RE);
    if (nm) { nominees = [nm[1], nm[2], nm[3]].map((x) => (x || '').trim()).filter(Boolean); break; }
  }
  return {
    scheme: name, advisor, rta_code: code, rta, type: guessType(name), isin, amfi: null, nominees,
    open: '0', close: '0', close_calculated: '0',
    valuation: { date: period ? isoFromCas(period.to) : '1970-01-01', nav: '0', cost: null, value: '0' },
    transactions: [],
  };
}

/** casparser takes the type from its ISIN database; on device we infer it from the name. */
function guessType(name) {
  if (/gilt|debt|bond|liquid|overnight|money market|duration|credit risk|banking (and|&) psu|corporate|floater|treasury|fixed (term|maturity)|savings fund|ultra short/i.test(name)) return 'DEBT';
  return 'EQUITY';
}

// ---------- main ----------

/** Detect issuer and variant from the first pages' text. */
export function detectCas(text) {
  const fileType = text.includes('CAMSCASWS') ? 'CAMS' : text.includes('KFINCASWS') ? 'KFINTECH'
    : /NSDL Consolidated Account Statement|About NSDL/.test(text) ? 'NSDL'
      : text.includes('Central Depository Services (India) Limited') ? 'CDSL' : 'UNKNOWN';
  const m = text.match(/consolidated\s+account\s+(statement|summary)/i);
  return { fileType, casType: m ? (m[1].toLowerCase() === 'summary' ? 'SUMMARY' : 'DETAILED') : 'UNKNOWN' };
}

/** pages: [{lines}] from linesFromTextContent. Returns the casparser CASData JSON shape. */
export function parseCamsDetailed(pages, fileType = 'CAMS') {
  let period = null;
  const folios = new Map();
  let amc = null, folio = null, scheme = null, lastCols = [];
  let buf = [], active = false, holderLeft = 0;
  const warnings = [];
  const abandon = (where) => {
    const c = regionCandidate(buf);
    if (c) warnings.push(`scheme header region discarded at ${where} without an 'Opening Unit Balance' anchor; its scheme and transactions were skipped: ${c.lines[c.sIdx].slice(0, 80)}`);
  };

  pages.forEach((page, pageNo) => {
    const pos = detectTxnColumns(page.lines, 0);
    let colFirst, headerIdx, cols;
    if (pos) { [colFirst, headerIdx, cols] = pos; lastCols = cols; } else { colFirst = headerIdx = -1; cols = lastCols; }
    let contIdx = -2, contBase = 0;

    page.lines.forEach((line, i) => {
      const text = line.text;
      if (!period) { const m = text.match(STMT_PERIOD_RE); if (m) period = { from: m[1], to: m[2] }; }

      const am = text.trim().match(AMC_RE);
      if (am) {
        amc = am[0];
        if (active) abandon('AMC boundary');
        buf = []; active = false; holderLeft = 0;
        return;
      }

      if (text.includes('Folio No') && !DATE_CELL_RE.test(text)) {
        const m = text.match(FOLIO_LINE_RE);
        if (m) {
          const no = m[1].trim();
          const key = `${amc || 'UNKNOWN'}|${no}`;
          if (!folios.has(key)) folios.set(key, { folio: no, amc: amc || 'UNKNOWN', name: null, PAN: '', // PAN deliberately not kept
             KYC: m[3] || null, PANKYC: m[4] || null, schemes: [] });
          folio = folios.get(key);
          scheme = null;
          holderLeft = folio.name === null ? 2 : 0;
          if (active) abandon('folio boundary');
          buf = []; active = true;
          return;
        }
      }

      if (holderLeft && folio) {
        holderLeft--;
        const s = text.trim();
        if (looksLikeHolderName(s)) { folio.name = s.split(/\s+/).join(' '); holderLeft = 0; } else if (isHeaderLine(s) || OPEN_BAL_RE.test(s)) holderLeft = 0;
      }

      const ob = text.match(OPEN_BAL_RE);
      if (ob) {
        if (active) {
          scheme = buildScheme(buf, period);
          if (scheme && folio) folio.schemes.push(scheme);
          else warnings.push(`unparseable scheme header region before 'Opening Unit Balance' on page ${pageNo + 1}; the scheme and its transactions were skipped: ${buf.map((s) => s.trim()).filter(Boolean).slice(0, 2).join(' / ').slice(0, 120)}`);
          active = false; buf = [];
        }
        if (scheme) { scheme.open = dec(ob[1]) || '0'; scheme.close_calculated = scheme.open; }
        return;
      }

      let consumed = false;
      if (scheme) {
        let m;
        if ((m = text.match(CLOSE_BAL_RE))) { scheme.close = dec(m[1]) || '0'; buf = []; active = true; consumed = true; }
        if ((m = text.match(NAV_RE))) { scheme.valuation.date = isoFromCas(m[1]); scheme.valuation.nav = dec(m[2]) || '0'; consumed = true; }
        if ((m = text.match(VALUATION_RE))) { scheme.valuation.date = isoFromCas(m[1]); scheme.valuation.value = dec(m[2]) || '0'; consumed = true; }
        if ((m = text.match(COST_VALUE_RE))) { scheme.valuation.cost = dec(m[1]); consumed = true; }
        if (!active && (m = text.match(NOMINEE_RE))) scheme.nominees = [m[1], m[2], m[3]].map((x) => (x || '').trim()).filter(Boolean);
      }

      if (active) {
        if (!consumed && !(colFirst <= i && i <= headerIdx)) buf.push(text);
        return;
      }
      if (!scheme) return;

      if (cols.length && i > headerIdx) {
        const cells = assignCells(line, cols);
        const dateStr = (cells.Date || '').trim();
        const desc = (cells.Transaction || '').trim();
        const md = dateStr.match(DATE_CELL_RE);
        if (!md) {
          const filled = Object.entries(cells).filter(([, v]) => v.trim()).map(([k]) => k);
          const tail = filled.length === 1 && filled[0] === 'Transaction' ? cells.Transaction.trim() : null;
          if (i === contIdx + 1 && contBase - line.baseline <= CONTINUATION_MAX_GAP && scheme.transactions.length && tail) {
            const t = scheme.transactions[scheme.transactions.length - 1];
            t.description = `${t.description} ${tail}`;
            const [type, rate] = transactionType(t.description, t.units == null ? null : +t.units);
            t.type = type; t.dividend_rate = rate;
            if (type === 'GIFT_IN' || type === 'GIFT_OUT') t.gift_folio = (t.description.match(GIFT_FOLIO_RE) || [])[1] || null;
            contIdx = i; contBase = line.baseline;
          }
          return;
        }
        if (!desc) return;
        const date = md[1].replace(/[-\s]+/g, '-').replace(/^-|-$/g, '');
        const amount = dec(cells.Amount), units = dec(cells.Units), bal = dec(cells['Unit Balance']);
        let nav = dec(cells.Price || cells.NAV);
        if (amount === null && units === null && bal === null && !desc.startsWith('***')) return;
        let navDerived = false;
        if (nav === null && amount !== null && units !== null && +units !== 0) { nav = (+amount / +units).toFixed(4); navDerived = true; }
        const [type, rate] = transactionType(desc, units === null ? null : +units);
        if (units !== null) scheme.close_calculated = String(+(+scheme.close_calculated + +units).toFixed(6));
        scheme.transactions.push({
          date: isoFromCas(date), description: desc, amount, units, nav, nav_derived: navDerived, balance: bal, type, dividend_rate: rate,
          gift_folio: type === 'GIFT_IN' || type === 'GIFT_OUT' ? (desc.match(GIFT_FOLIO_RE) || [])[1] || null : null,
        });
        contIdx = i; contBase = line.baseline;
      }
    });
  });
  if (active) abandon('end of document');

  // casparser sorts each scheme's transactions by date and recomputes balances when out of order
  for (const f of folios.values()) for (const s of f.schemes) {
    const dates = s.transactions.map((t) => t.date);
    if (dates.join() !== [...dates].sort().join()) {
      let bal = +s.open;
      s.transactions = [...s.transactions].sort((a, b) => a.date.localeCompare(b.date)).map((t) => { bal += +(t.units || 0); return { ...t, balance: String(+bal.toFixed(6)) }; });
    }
    if (Math.abs(+s.close_calculated - +s.close) > 0.01) warnings.push(`${s.scheme}: transactions add up to ${s.close_calculated} units but the statement shows ${s.close}; a row may have been missed`);
  }

  return {
    statement_period: period || { from: '', to: '' },
    folios: [...folios.values()],
    investor_info: { name: '', email: '', address: '', mobile: '' }, // never read: personal data stays out
    cas_type: 'DETAILED', file_type: fileType, parse_warnings: warnings,
  };
}

/**
 * Open (decrypt) a CAS PDF with PDF.js and parse it. `pdfjs` is the PDF.js module.
 * Throws {code: 'PASSWORD_NEEDED' | 'PASSWORD_WRONG' | 'UNSUPPORTED'} errors for the UI.
 */
/**
 * Open (decrypt) any PDF with PDF.js and return its positioned lines per page and the first pages' raw text.
 * Throws {code: 'PASSWORD_NEEDED' | 'PASSWORD_WRONG'} errors for the UI.
 */
export async function openPdf(pdfjs, data, password) {
  let doc;
  try {
    doc = await pdfjs.getDocument({ data, password, verbosity: 0, isEvalSupported: false, useSystemFonts: false }).promise;
  } catch (e) {
    if (e && e.name === 'PasswordException') {
      const err = new Error(e.code === 2 ? 'Wrong password for this PDF.' : 'This PDF needs its password.');
      err.code = e.code === 2 ? 'PASSWORD_WRONG' : 'PASSWORD_NEEDED';
      throw err;
    }
    throw e;
  }
  const pages = [];
  let sample = '';
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const { lines, raw } = linesFromTextContent(tc.items);
    if (p <= 2) sample += raw + '\n';
    pages.push({ lines });
    page.cleanup();
  }
  await (doc.destroy ? doc.destroy() : doc.loadingTask?.destroy?.());
  return { pages, sample };
}

/** Read a CAMS/KFintech CAS PDF (see openPdf for errors). */
export async function readCasPdf(pdfjs, data, password) {
  const { pages, sample } = await openPdf(pdfjs, data, password);
  return casFromPages(pages, sample);
}

/** Already-opened pages -> casparser-shaped JSON, or an UNSUPPORTED error. */
export function casFromPages(pages, sample) {
  const { fileType, casType } = detectCas(sample);
  if (fileType === 'CAMS' || fileType === 'KFINTECH') {
    if (casType !== 'DETAILED') {
      const err = new Error('This is a SUMMARY statement. Request the DETAILED CAS instead (it carries every transaction and the exact cost).');
      err.code = 'UNSUPPORTED';
      throw err;
    }
    return parseCamsDetailed(pages, fileType);
  }
  const err = new Error(fileType === 'UNKNOWN'
    ? 'This PDF is not a CAMS/KFintech consolidated statement.'
    : `${fileType} depository statements can't be read on the device yet. For Groww stocks, import Groww's holdings report (.xlsx) instead; add NPS from the form.`);
  err.code = 'UNSUPPORTED';
  throw err;
}
