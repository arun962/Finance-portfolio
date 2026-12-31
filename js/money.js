// Day-to-day money: every transaction is kept, whether it came from a statement, a pasted bank SMS or
// was typed in, so it can be seen, searched, re-categorised and compared with monthly limits.
import { toIsoDate } from './importers.js';
import { categorize, NOT_SPENDING, rowsFromTexts, amountOf } from './statements.js';

const days = (a, b) => Math.abs(new Date(a) - new Date(b)) / 86400000;
const near = (a, b) => Math.abs(a - b) < 0.011;

export const SPEND_CATS = ['Food & dining', 'Groceries', 'Shopping', 'Bills & recharges', 'Travel & fuel', 'Rent & housing', 'Health', 'Education', 'Entertainment', 'Family & friends', 'Insurance', 'EMI & loans', 'Bank charges', 'Cash withdrawals', 'Transfers & UPI', 'Other'];
export const MOVE_CATS = ['Investments', 'Card payments', 'Own transfer'];
export const IN_CATS = ['Income', 'Interest', 'Refunds', 'Transfers & UPI', 'Money in (other)', 'Own transfer', 'Card payments'];

const NOISE = new Set(('by to transfer trf upi dr cr neft imps rtgs ach debit credit ref refno no inb bill billpay pay payment paid purchase pos ecom from for the at of via '
  + 'sbin hdfc icic utib cnrb punb ubin kkbk yesb idib barb ybl okaxis oksbi okhdfcbank okicici paytm axl ibl apl india pvt ltd private limited mandate autopay').split(' '));
/** A readable payee: 'TO TRANSFER-UPI/DR/630712/SWIGGY/YESB' -> 'Swiggy'. */
export function payee(desc) {
  const words = String(desc || '').replace(/[\w.-]+@\w+/g, ' ').split(/[^A-Za-z&.]+/).map((w) => w.replace(/^[.&]+|[.&]+$/g, ''))
    .filter((w) => w.length > 1 && !NOISE.has(w.toLowerCase()));
  if (!words.length) return String(desc || '').trim().slice(0, 40) || 'No description';
  return words.slice(0, 3).map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join(' ');
}
const ruleKey = (desc) => payee(desc).toLowerCase();

export function guessCategory(state, desc, amount) {
  return state.catRules?.[(amount > 0 ? '+' : '') + ruleKey(desc)] || categorize(desc, amount > 0);
}

/** Correct one transaction; with `all`, also every other one from the same payee, now and in future. Returns how many changed. */
export function setCategory(state, id, cat, all) {
  const t = state.txns.find((x) => x.id === id);
  if (!t) return 0;
  const k = ruleKey(t.desc);
  if (all) (state.catRules ||= {})[(t.amount > 0 ? '+' : '') + k] = cat;
  let n = 0;
  for (const x of state.txns) if (x === t || (all && ruleKey(x.desc) === k && x.amount > 0 === t.amount > 0)) { x.cat = cat; x.sorted = true; n++; }
  return n;
}

/**
 * Store a statement's transactions for an account. The statement is the truth for the days it covers: earlier
 * statement rows there are replaced (keeping your categories), and matching SMS / typed entries are absorbed.
 * On a first or last day shared with another statement, each file may hold only part of the day, so both are kept.
 */
export function addStatementTxns(state, acct, txns, uid) {
  const list = txns.filter((t) => t.date && t.amount);
  if (!list.length) return 0;
  const dates = list.map((t) => t.date).sort();
  const from = dates[0], to = dates[dates.length - 1];
  const mine = state.txns.filter((t) => t.acct === acct && t.src === 'stmt'), old = mine.filter((t) => t.date >= from && t.date <= to);
  const before = mine.some((t) => t.date < from), after = mine.some((t) => t.date > to);
  const loose = state.txns.filter((t) => t.acct === acct && t.src !== 'stmt');
  const gone = new Set(old);
  const fresh = list.map((t) => {
    const row = { id: uid(), date: t.date, desc: t.desc, amount: t.amount, acct, src: 'stmt',
      cat: t.amount > 0 && t.cat && acct.startsWith('c:') ? t.cat : guessCategory(state, t.desc, t.amount) };
    let i = old.findIndex((o) => o.date === t.date && near(o.amount, t.amount) && o.desc === t.desc);
    if (i >= 0) { const [o] = old.splice(i, 1); return { ...row, id: o.id, cat: o.cat, ...(o.sorted ? { sorted: true } : {}), ...(o.note ? { note: o.note } : {}) }; }
    i = loose.findIndex((o) => near(o.amount, t.amount) && days(o.date, t.date) <= 3);
    if (i >= 0) { const [o] = loose.splice(i, 1); gone.add(o); return { ...row, cat: o.cat, note: o.note || (o.src === 'hand' ? o.desc : '') }; }
    return row;
  });
  // what is left in `old` was not in this file; the same amount under another wording is still the same payment
  const spare = fresh.filter((f) => !mine.some((o) => o.id === f.id));
  for (const o of old) {
    if (!((before && o.date === from) || (after && o.date === to))) continue;
    const i = spare.findIndex((f) => f.date === o.date && near(f.amount, o.amount));
    if (i >= 0) { spare[i].cat = o.cat; spare.splice(i, 1); } else gone.delete(o);
  }
  state.txns = [...state.txns.filter((t) => !gone.has(t)), ...fresh];
  markOwnTransfers(state);
  return fresh.length;
}

/** One statement saved under the wrong account earlier (when the bank was misread): take its rows out of there. */
export function moveMisfiled(state, acct, txns, banks) {
  const key = (t) => `${t.date}|${t.amount}|${t.desc}`, mine = new Set(txns.map(key));
  let moved = 0;
  for (const other of banks) {
    if (other === acct) continue;
    const hit = state.txns.filter((t) => t.acct === other && t.src === 'stmt' && mine.has(key(t)));
    if (hit.length < 3 || hit.length < txns.length * 0.5) continue;
    for (const t of hit) { t.acct = acct; moved++; } // your categories go with them
  }
  return moved;
}

/** A bank payment for a purchase in your order history is an investment, whatever the bank calls it. */
export function markInvestments(state) {
  const buys = (state.orders || []).filter((o) => o.side === 'buy').map((o) => ({ date: o.date, amount: o.units * o.price })).filter((o) => o.amount >= 100);
  const fits = (t, o) => Math.abs(-t.amount - o.amount) <= Math.max(1, o.amount * 0.0002) && (new Date(o.date) - new Date(t.date)) / 86400000 <= 5 && (new Date(o.date) - new Date(t.date)) / 86400000 >= -2;
  const outs = state.txns.filter((t) => t.amount < 0 && t.acct.startsWith('h:'));
  for (const t of outs) if (t.cat === 'Investments') { const i = buys.findIndex((o) => fits(t, o)); if (i >= 0) buys.splice(i, 1); }
  let n = 0;
  for (const t of outs) if (!t.sorted && ['Transfers & UPI', 'Other'].includes(t.cat)) { const i = buys.findIndex((o) => fits(t, o)); if (i >= 0) { t.cat = 'Investments'; buys.splice(i, 1); n++; } }
  return n;
}

/** The same amount leaving one of your bank accounts and reaching another within 2 days is not spending or income. */
export function markOwnTransfers(state) {
  const plain = (t) => t.acct.startsWith('h:') && ['Transfers & UPI', 'Money in (other)', 'Other'].includes(t.cat);
  const ins = state.txns.filter((t) => t.amount > 0 && plain(t));
  for (const o of state.txns.filter((t) => t.amount < 0 && plain(t))) {
    const i = ins.findIndex((t) => t.acct !== o.acct && near(t.amount, -o.amount) && days(t.date, o.date) <= 2);
    if (i >= 0) { o.cat = ins[i].cat = 'Own transfer'; ins.splice(i, 1); }
  }
}

/** Add SMS / pasted / typed entries, skipping any already recorded for that account. */
export function addLoose(state, items, uid) {
  let added = 0;
  const taken = new Set();
  for (const it of items) {
    const dup = it.src === 'hand' ? null : state.txns.find((t) => !taken.has(t) && t.acct === it.acct && near(t.amount, it.amount) && days(t.date, it.date) <= (t.src === 'sms' ? 0 : 3)
      && (t.src !== 'sms' || t.desc === it.desc));
    if (dup) { taken.add(dup); continue; }
    const row = { id: uid(), date: it.date, desc: it.desc, amount: it.amount, acct: it.acct, src: it.src, cat: it.cat || guessCategory(state, it.desc, it.amount) };
    state.txns.push(row); taken.add(row); added++;
  }
  markOwnTransfers(state);
  return added;
}

/** Which spending a refund cancels: the shop's own category, when its name gives one away. */
export const refundOf = (t) => { const c = categorize(String(t.desc).replace(/refund|cashback|reversal|reversed/gi, ' '), false); return NOT_SPENDING.has(c) || ['Transfers & UPI', 'Other', 'Bank charges'].includes(c) ? '' : c; };

/**
 * Money in, spending by category and investments in a list of transactions. A refund lowers what you spent there instead
 * of counting as income. Cash you log is taken out of 'Cash withdrawals' so it is not counted twice.
 */
export function flowsFrom(list) {
  const spendCats = {}, incomeCats = {}, refunds = [];
  let moneyIn = 0, invested = 0, cash = 0;
  const income = (cat, x) => { if (x > 0) { incomeCats[cat] = (incomeCats[cat] || 0) + x; moneyIn += x; } };
  for (const t of list) {
    if (t.amount > 0) {
      if (NOT_SPENDING.has(t.cat)) continue;
      if (t.cat === 'Refunds') refunds.push(t); else income(t.cat, t.amount);
    } else {
      if (t.cat === 'Investments') invested -= t.amount;
      if (NOT_SPENDING.has(t.cat)) continue;
      spendCats[t.cat] = (spendCats[t.cat] || 0) - t.amount;
      if (t.acct === 'cash') cash -= t.amount;
    }
  }
  if (spendCats['Cash withdrawals']) spendCats['Cash withdrawals'] = Math.max(0, spendCats['Cash withdrawals'] - cash);
  for (const t of refunds) { const c = refundOf(t), off = Math.min(t.amount, spendCats[c] || 0); if (off) spendCats[c] -= off; income('Refunds', t.amount - off); }
  return { spendCats, incomeCats, moneyIn, invested };
}
export const monthFlows = (state, m) => flowsFrom((state.txns || []).filter((t) => t.date.startsWith(m)));

/** Once per phone: re-sort transactions saved under rules that have since been corrected. Your own choices stay. */
export function refreshCategories(state) {
  if (state.settings.catRulesV === 4) return 0;
  state.settings.catRulesV = 4;
  let n = 0;
  for (const t of state.txns) {
    if (t.src === 'hand' || t.sorted || state.catRules?.[(t.amount > 0 ? '+' : '') + ruleKey(t.desc)]) continue;
    const now = categorize(t.desc, t.amount > 0), was = t.cat;
    const wrong = t.amount > 0 ? ['Income', 'Money in (other)'].includes(was) && ['Interest', 'Refunds'].includes(now)
      : (was === 'Investments' && /pran|recurring|sip|nps|coin/i.test(t.desc)) || (was === 'Bills & recharges' && /ajio|jio\s*mart|gas/i.test(t.desc)) || (was === 'Insurance' && now === 'Entertainment') || (was === 'Travel & fuel' && /ola\b/i.test(t.desc)) || (['Other', 'Transfers & UPI'].includes(was) && !['Other', 'Transfers & UPI'].includes(now));
    if (wrong && now !== was) { t.cat = now; n++; }
  }
  return n;
}

/** Has the card's last bill been paid? Looks at credits on the card, else at card payments leaving the bank. */
export function billStatus(state, c) {
  const b = c.lastBill;
  if (!b || !(b.bill > 0) || !b.date) return null;
  if (b.settled) return { state: 'paid', paid: b.bill, date: b.settled }; // ticked by you, or found paid earlier
  const until = b.dueDate ? new Date(new Date(b.dueDate).getTime() + 10 * 86400000).toISOString().slice(0, 10) : '9999';
  const pays = (state.txns || []).filter((t) => t.cat === 'Card payments' && t.date > b.date && t.date <= until);
  const onCard = pays.filter((t) => t.acct === `c:${c.id}` && t.amount > 0);
  // from the bank side an amount only belongs to this card for certain if it equals the bill, or there is just one card
  const fromBank = pays.filter((t) => t.amount < 0 && (state.cards.length === 1 || Math.abs(-t.amount - b.bill) < 1));
  const use = onCard.length ? onCard : fromBank;
  const paid = use.reduce((a, t) => a + Math.abs(t.amount), 0), date = use.map((t) => t.date).sort().pop() || '';
  return { state: paid >= b.bill - 1 ? 'paid' : paid > 0 ? 'part' : 'open', paid, date };
}

// ---------- pasted text: bank SMS, or the text of a statement ----------
const AMT = '(?:rs\\.?|inr|₹)?\\s*([\\d,]+(?:\\.\\d{1,2})?)';
const OUT = new RegExp(`(?:debited|spent|withdrawn|paid|sent)\\s*(?:by|for|with|of)?\\s*${AMT}`, 'i');
const IN = new RegExp(`(?:credited|received|deposited)\\s*(?:by|for|with|of)?\\s*${AMT}`, 'i');
const BEFORE = new RegExp(`(?:rs\\.?|inr|₹)\\s*([\\d,]+(?:\\.\\d{1,2})?)\\s*(?:has been|have been|was|is)?\\s*(debited|spent|withdrawn|paid|sent|credited|received|deposited)`, 'i');

/** One bank or card SMS -> {date, desc, amount, last} or null when it is not a completed transaction. */
export function parseSms(text, todayIso) {
  const t = String(text).replace(/\s+/g, ' ').trim();
  if (/\botp\b|one.time password|will be (debited|deducted)|requested|declined|failed|statement (is|for)|minimum (amount )?due/i.test(t)) return null;
  let amount = 0, sign = 0;
  const b = t.match(BEFORE);
  if (b) { amount = amountOf(b[1])?.value; sign = /credit|receiv|deposit/i.test(b[2]) ? 1 : -1; } else {
    const o = t.match(OUT), i = t.match(IN);
    const m = o && (!i || o.index <= i.index) ? o : i;
    if (!m) return null;
    amount = amountOf(m[1])?.value; sign = m === o ? -1 : 1;
  }
  if (!amount) return null;
  const dm = t.match(/\b(\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{1,2}[- ]?[A-Za-z]{3}[- ]?\d{2,4})\b/);
  const date = dm ? toIsoDate(dm[1].replace(/^(\d{1,2})[- ]?([A-Za-z]{3})[- ]?(\d{2,4})$/, '$1-$2-$3')) : '';
  const last = (t.match(/(?:a\/?c|acct|account|card)\D{0,20}?[Xx*]*(\d{3,})/i) || [])[1] || '';
  const who = (t.match(/(?:trf to|transfer to|transfer from|sent to|paid to|towards|\bat|\bto|\bfrom)\s+(?!your\b|a\/?c\b|account\b)([A-Za-z][A-Za-z0-9 .&*_'-]{1,40}?)(?=\s+(?:on|ref|refno|upi|via|avl|if|not|dated|using|for)\b|[.,;(]|$)/i) || [])[1] || '';
  return { date: date && date <= todayIso ? date : todayIso, desc: who.trim() || 'Bank message', amount: sign * amount, last: last.slice(-4), ...(/\bcard\b/i.test(t) && !/a\/?c\b|account/i.test(t) ? { card: true } : {}) };
}

/** Pasted text -> transactions. Understands statement rows (date … amounts) and any number of SMS. */
export function parsePasted(text, todayIso) {
  const lines = String(text).split(/\r?\n/).map((l) => l.trim());
  // copying from a PDF often breaks a row over lines: glue lines until the next one that starts with a date
  const glued = [];
  for (const l of lines.filter(Boolean)) {
    const starts = toIsoDate(l) && !/^\d{5}/.test(l);
    const prev = glued[glued.length - 1];
    if (starts && !(prev && toIsoDate(prev) && !/\d\.\d{2}\b/.test(prev))) glued.push(l);
    else if (prev !== undefined) glued[glued.length - 1] += ` ${l}`;
    else glued.push(l);
  }
  const rows = rowsFromTexts(glued);
  if (rows.length) return { kind: 'statement', items: rows.map((r) => ({ date: r.date, desc: r.desc, amount: r.credit ? +r.credit : -r.debit, last: '' })) };
  // SMS: one per line, or separated by blank lines when a message wraps
  const one = lines.filter(Boolean).map((l) => parseSms(l, todayIso)).filter(Boolean);
  const blocks = String(text).split(/\n\s*\n/).map((l) => parseSms(l, todayIso)).filter(Boolean);
  return { kind: 'sms', items: one.length > blocks.length ? one : blocks };
}

// ---------- what kind of investment a bank payment was ----------
export const INVEST_KINDS = ['Mutual funds', 'Shares', 'Groww or broker', 'NPS', 'PPF and small savings', 'Recurring deposit', 'Fixed deposit', 'Gold', 'Other investments'];
const KIND_WORDS = [['NPS', /\bnps\b|\bpran\b|national\s*pension/i], ['PPF and small savings', /\bppf\b|sukanya|\bssy\b|\bnsc\b/i], ['Recurring deposit', /\brd\b|recurring/i],
  ['Fixed deposit', /fixed\s*dep|\bfd\b|e-?tdr|e-?stdr|\bstdr\b/i], ['Gold', /gold|\bsgb\b/i], ['Mutual funds', /mutual|\bmf\b|sbimf|\bsip\b|cams|kuvera|\bcoin\b|bse\s*star/i],
  ['Groww or broker', /groww|next\s*billion|zerodha|upstox|indmoney|stock|securities|\biccl\b|\bnsdl\b|\bcdsl\b|indian\s*clearing/i]];
export const setInvestKind = (state, t, kind) => { (state.settings.investKinds ||= {})[ruleKey(t.desc)] = kind; };
export const investKind = (state, t) => state.settings.investKinds?.[ruleKey(t.desc)] || KIND_WORDS.find(([, re]) => re.test(t.desc))?.[0] || 'Other investments';
/** Money sent from your banks into investments, by kind, for the months given. An order of the same amount tells a broker payment apart. */
export function investSplit(state, months) {
  const want = new Set(months), out = {}, buys = (state.orders || []).filter((o) => o.side === 'buy').map((o) => ({ date: o.date, amount: o.units * o.price, kind: o.kind }));
  for (const t of state.txns) {
    if (t.cat !== 'Investments' || t.acct.startsWith('c:') || !want.has(t.date.slice(0, 7))) continue;
    let k = investKind(state, t);
    if (t.amount < 0 && ['Groww or broker', 'Other investments'].includes(k) && !state.settings.investKinds?.[ruleKey(t.desc)]) {
      const i = buys.findIndex((o) => Math.abs(-t.amount - o.amount) <= Math.max(1, o.amount * 0.0002) && Math.abs(new Date(o.date) - new Date(t.date)) <= 5 * 86400000);
      if (i >= 0) { k = buys[i].kind === 'mutual_fund' ? 'Mutual funds' : 'Shares'; buys.splice(i, 1); }
    }
    const x = (out[k] ||= { kind: k, put: 0, back: 0, count: 0 });
    if (t.amount < 0) { x.put -= t.amount; x.count++; } else x.back += t.amount;
  }
  return Object.values(out).sort((a, b) => b.put - a.put || b.back - a.back);
}
