// Pure finance math. No DOM, no storage: usable in the browser and in Node tests.

const DAY = 86400000;

/** Parse 'YYYY-MM-DD' as a local date (avoids UTC off-by-one). */
export function parseDate(s) {
  if (s instanceof Date) return new Date(s.getFullYear(), s.getMonth(), s.getDate());
  const [y, m, d] = String(s).slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function isoDate(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function daysBetween(a, b) {
  return Math.round((parseDate(b) - parseDate(a)) / DAY);
}

export function daysInMonth(year, monthIndex) {
  return new Date(year, monthIndex + 1, 0).getDate();
}

/** A date in (year, month) on `day`, clamped to the month's last day (SIP on 31st -> 30th/28th). */
export function clampedDate(year, monthIndex, day) {
  return new Date(year, monthIndex, Math.min(day, daysInMonth(year, monthIndex)));
}

/** Next date on or after `from` that falls on day-of-month `day` (clamped for short months). */
export function nextMonthlyOccurrence(day, from = new Date()) {
  const f = parseDate(from);
  let c = clampedDate(f.getFullYear(), f.getMonth(), day);
  if (c < f) c = clampedDate(f.getFullYear(), f.getMonth() + 1, day);
  return c;
}

/** Future value of a lump sum. */
export function lumpsumFV(principal, annualRatePct, years) {
  return principal * Math.pow(1 + annualRatePct / 100, years);
}

/**
 * Future value of a monthly SIP, paid at the start of each month (annuity due),
 * monthly rate = annual/12 (the convention most Indian SIP calculators use).
 * stepUpPct raises the instalment once every 12 months.
 */
export function sipFutureValue(monthly, annualRatePct, years, stepUpPct = 0) {
  const r = annualRatePct / 100 / 12;
  const months = Math.round(years * 12);
  let fv = 0;
  let inst = monthly;
  for (let m = 0; m < months; m++) {
    if (m > 0 && m % 12 === 0) inst *= 1 + stepUpPct / 100;
    fv = (fv + inst) * (1 + r);
  }
  return fv;
}

/** Total amount you put in over a step-up SIP. */
export function sipTotalInvested(monthly, years, stepUpPct = 0) {
  const months = Math.round(years * 12);
  let total = 0;
  let inst = monthly;
  for (let m = 0; m < months; m++) {
    if (m > 0 && m % 12 === 0) inst *= 1 + stepUpPct / 100;
    total += inst;
  }
  return total;
}

/** Monthly SIP (first-year instalment) needed to reach `target`, given what is already saved. */
export function requiredSip(target, annualRatePct, years, stepUpPct = 0, alreadySaved = 0) {
  const gap = target - lumpsumFV(alreadySaved, annualRatePct, years);
  if (gap <= 0) return 0;
  if (years <= 0) return gap;
  const unit = sipFutureValue(1, annualRatePct, years, stepUpPct);
  return gap / unit; // FV is linear in the instalment
}

/** What `amount` in today's money costs after `years` of inflation. */
export function inflate(amount, inflationPct, years) {
  return amount * Math.pow(1 + inflationPct / 100, years);
}

export function cagr(begin, end, years) {
  if (begin <= 0 || years <= 0) return NaN;
  return (Math.pow(end / begin, 1 / years) - 1) * 100;
}

/**
 * XIRR in percent. cashflows: [{date: 'YYYY-MM-DD'|Date, amount}], money out (investments)
 * negative, money in (current value / redemptions) positive. Returns NaN when undefined.
 */
export function xirr(cashflows) {
  const cfs = cashflows
    .filter((c) => c && Number.isFinite(c.amount) && c.amount !== 0)
    .map((c) => ({ t: parseDate(c.date), a: c.amount }))
    .sort((a, b) => a.t - b.t);
  if (cfs.length < 2) return NaN;
  if (!cfs.some((c) => c.a > 0) || !cfs.some((c) => c.a < 0)) return NaN;
  const t0 = cfs[0].t;
  const yrs = cfs.map((c) => (c.t - t0) / DAY / 365);
  const npv = (r) => cfs.reduce((s, c, i) => s + c.a / Math.pow(1 + r, yrs[i]), 0);
  const dnpv = (r) => cfs.reduce((s, c, i) => s - (yrs[i] * c.a) / Math.pow(1 + r, yrs[i] + 1), 0);

  // Newton first
  let r = 0.1;
  for (let i = 0; i < 100; i++) {
    const f = npv(r);
    const d = dnpv(r);
    if (!Number.isFinite(f) || !Number.isFinite(d) || d === 0) break;
    const next = r - f / d;
    if (next <= -0.9999) break;
    if (Math.abs(next - r) < 1e-9) return next * 100;
    r = next;
  }
  // Bisection fallback
  let lo = -0.9999, hi = 10;
  let flo = npv(lo), fhi = npv(hi);
  if (flo * fhi > 0) return NaN;
  for (let i = 0; i < 300; i++) {
    const mid = (lo + hi) / 2;
    const fm = npv(mid);
    if (Math.abs(fm) < 1e-7) return mid * 100;
    if (flo * fm < 0) { hi = mid; fhi = fm; } else { lo = mid; flo = fm; }
  }
  return ((lo + hi) / 2) * 100;
}

/** Monthly EMI for a loan. */
export function emi(principal, annualRatePct, months) {
  const r = annualRatePct / 100 / 12;
  if (r === 0) return principal / months;
  return (principal * r * Math.pow(1 + r, months)) / (Math.pow(1 + r, months) - 1);
}

/**
 * Credit card: for a purchase on `purchaseDate`, the statement it lands on and the payment due date.
 * statementDay: day of month the statement is generated. dueDays: days from statement to due date.
 */
export function cardCycleFor(purchaseDate, statementDay, dueDays) {
  const p = parseDate(purchaseDate);
  let stmt = clampedDate(p.getFullYear(), p.getMonth(), statementDay);
  if (stmt < p) stmt = clampedDate(p.getFullYear(), p.getMonth() + 1, statementDay);
  const due = new Date(stmt.getTime() + dueDays * DAY);
  return { statement: stmt, due, interestFreeDays: Math.round((due - p) / DAY) };
}

/** Position sizing: how many shares so that hitting the stop loses at most riskPct of capital. */
export function positionSize(capital, riskPct, entry, stop) {
  const perShare = Math.abs(entry - stop);
  if (!(perShare > 0) || !(capital > 0)) return { qty: 0, riskAmount: 0, perShare, positionValue: 0 };
  const riskAmount = (capital * riskPct) / 100;
  let qty = Math.floor(riskAmount / perShare);
  // never more than the capital can buy
  qty = Math.min(qty, Math.floor(capital / entry));
  return { qty, riskAmount, perShare, positionValue: qty * entry, actualRisk: qty * perShare };
}

/** P&L of a closed trade, net of fees. */
export function tradePnl(t) {
  if (t.exit == null || t.exit === '' || !Number.isFinite(+t.exit)) return null;
  const dir = t.side === 'short' ? -1 : 1;
  return dir * (+t.exit - +t.entry) * +t.qty - (+t.fees || 0);
}

/** Win rate, expectancy and friends over closed trades. */
export function tradeStats(trades) {
  const pnls = trades.map(tradePnl).filter((x) => x !== null);
  const wins = pnls.filter((x) => x > 0);
  const losses = pnls.filter((x) => x <= 0);
  const sum = (a) => a.reduce((s, x) => s + x, 0);
  const n = pnls.length;
  const avgWin = wins.length ? sum(wins) / wins.length : 0;
  const avgLoss = losses.length ? Math.abs(sum(losses) / losses.length) : 0;
  const winRate = n ? wins.length / n : 0;
  const grossLoss = Math.abs(sum(losses));
  // longest losing streak in date order
  let streak = 0, maxStreak = 0;
  const ordered = trades
    .filter((t) => tradePnl(t) !== null)
    .sort((a, b) => String(a.exitDate || a.date).localeCompare(String(b.exitDate || b.date)));
  for (const t of ordered) {
    if (tradePnl(t) <= 0) { streak++; maxStreak = Math.max(maxStreak, streak); } else streak = 0;
  }
  return {
    count: n,
    net: sum(pnls),
    winRate,
    avgWin,
    avgLoss,
    expectancy: winRate * avgWin - (1 - winRate) * avgLoss,
    profitFactor: grossLoss ? sum(wins) / grossLoss : wins.length ? Infinity : 0,
    maxLosingStreak: maxStreak,
    currentLosingStreak: streak,
  };
}

/**
 * Rebalancing: given current values per class and target % per class, how much to add (+) or trim (-)
 * so each class hits its target. `newMoney` lets you rebalance with fresh investment only.
 */
export function rebalancePlan(current, targetPct, newMoney = 0) {
  const classes = Array.from(new Set([...Object.keys(current), ...Object.keys(targetPct)]));
  const total = classes.reduce((s, k) => s + (current[k] || 0), 0) + newMoney;
  const totalTarget = classes.reduce((s, k) => s + (targetPct[k] || 0), 0) || 100;
  return classes.map((k) => {
    const cur = current[k] || 0;
    const tgtPct = ((targetPct[k] || 0) / totalTarget) * 100;
    const curPct = total ? (cur / (total - newMoney || 1)) * 100 : 0;
    const want = (total * tgtPct) / 100;
    return { assetClass: k, current: cur, currentPct: curPct, targetPct: tgtPct, delta: want - cur, driftPct: curPct - tgtPct };
  });
}

/** Years until money runs out / FIRE number helper: corpus needed for annual expense at a withdrawal rate. */
export function fireNumber(annualExpense, withdrawalRatePct = 3.5) {
  return annualExpense / (withdrawalRatePct / 100);
}
