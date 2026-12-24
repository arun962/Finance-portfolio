// Portfolio computations and rule-based suggestions. Educational, not personalised advice.
import { billStatus } from './money.js';
import { xirr, isoDate, parseDate, clampedDate, rebalancePlan, requiredSip, inflate, lumpsumFV, sipFutureValue, tradeStats, nextMonthlyOccurrence, daysBetween } from './finance.js';
import { ASSET_CLASSES } from './store.js';

export function holdingValue(h) {
  if (+h.units > 0 && +h.price > 0) return +h.units * +h.price;
  return +h.value || 0;
}

/** Whether a gain can be stated for this holding: it is an investment and we know what was paid. */
export const hasCost = (h) => h.type !== 'cash' && +h.invested > 0 && !h.costUnknown && !(h.type === 'insurance' && h.policyKind === 'term');

export function holdingXirr(h, today = new Date()) {
  const txns = (h.txns || []).filter((t) => t.date && +t.amount);
  if (!txns.length) return NaN;
  // txn.amount > 0: money put in; < 0: money taken out (redemption, dividend payout)
  const cfs = txns.map((t) => ({ date: t.date, amount: -(+t.amount) }));
  cfs.push({ date: isoDate(today), amount: holdingValue(h) });
  return xirr(cfs);
}

export function summary(state) {
  const assets = state.holdings.reduce((s, h) => s + holdingValue(h), 0);
  // Money sitting in a bank account is not an investment, and a holding without a known cost has no known gain.
  const costed = state.holdings.filter(hasCost);
  const invested = costed.reduce((s, h) => s + +h.invested, 0);
  const cashKeys = new Set(state.holdings.filter((h) => h.type === 'cash').map((h) => `h:${h.id}`));
  const bankInterest = (state.txns || []).reduce((s, t) => s + (t.cat === 'Interest' && t.amount > 0 && cashKeys.has(t.acct) ? t.amount : 0), 0);
  const loans = state.liabilities.reduce((s, l) => s + (+l.outstanding || 0), 0);
  const cardDebt = state.cards.reduce((s, c) => s + (+c.outstanding || 0), 0);
  const byClass = Object.fromEntries(Object.keys(ASSET_CLASSES).map((k) => [k, 0]));
  for (const h of state.holdings) {
    const parts = (h.schemes || []).filter((x) => x.value > 0), tot = parts.reduce((a, x) => a + x.value, 0), v = holdingValue(h);
    if (tot > 0) for (const x of parts) { const c = x.cls || h.assetClass || 'alt'; byClass[c] = (byClass[c] || 0) + (v * x.value) / tot; } // NPS: equity and debt inside one account
    else byClass[h.assetClass || 'alt'] = (byClass[h.assetClass || 'alt'] || 0) + v;
  }
  // Portfolio XIRR only over holdings that have dated cash flows, so undated ones don't inflate it.
  const allCfs = [];
  let tracked = 0;
  for (const h of state.holdings) {
    const t = (h.txns || []).filter((x) => x.date && +x.amount);
    if (!t.length) continue;
    tracked += holdingValue(h);
    for (const x of t) allCfs.push({ date: x.date, amount: -(+x.amount) });
  }
  if (allCfs.length) allCfs.push({ date: isoDate(new Date()), amount: tracked });
  const sipMonthly = state.sips.filter((s) => s.active !== false && s.kind !== 'rd').reduce((s, x) => s + (+x.amount || 0), 0);
  return {
    assets, invested, loans, cardDebt,
    liabilities: loans + cardDebt,
    netWorth: assets - loans - cardDebt,
    gain: costed.reduce((s, h) => s + holdingValue(h), 0) - invested,
    bankInterest, // paid into your savings accounts, on top of the gain
    byClass,
    portfolioXirr: allCfs.length > 1 ? xirr(allCfs) : NaN,
    sipMonthly,
  };
}

export function goalStatus(goal, today = new Date()) {
  const years = Math.max(0, (+goal.targetYear || today.getFullYear()) - today.getFullYear());
  const future = inflate(+goal.target || 0, +goal.inflation || 0, years);
  const projected = lumpsumFV(+goal.saved || 0, +goal.expectedReturn || 0, years) + sipFutureValue(+goal.monthly || 0, +goal.expectedReturn || 0, years);
  const need = requiredSip(future, +goal.expectedReturn || 0, years, 0, +goal.saved || 0);
  return { years, future, projected, need, gap: Math.max(0, need - (+goal.monthly || 0)), pct: future ? Math.min(1, projected / future) : 1 };
}

/** Upcoming SIP debits and card due dates within `days`. */
export function upcoming(state, days = 7, today = new Date()) {
  const out = [];
  const ym = isoDate(today).slice(0, 7);
  for (const s of state.sips.filter((x) => x.active !== false)) {
    const thisMonth = clampedDate(today.getFullYear(), today.getMonth(), +s.day);
    const age = daysBetween(thisMonth, today); // >0: this month's date has passed
    if (age > 0 && age <= 10 && s.lastPaid !== ym && !(s.since && isoDate(thisMonth) < s.since)) {
      out.push({ kind: 'sip-overdue', ref: s, date: thisMonth, inDays: -age, title: `Confirm SIP ${s.name} went through`, amount: +s.amount });
      continue;
    }
    const d = nextMonthlyOccurrence(+s.day, today);
    const inDays = daysBetween(today, d);
    if (inDays <= days && s.lastPaid !== isoDate(d).slice(0, 7)) out.push({ kind: 'sip', ref: s, date: d, inDays, title: `SIP ${s.name}`, amount: +s.amount });
  }
  for (const c of state.cards) {
    if (!(+c.outstanding > 0) || billStatus(state, c)?.state === 'paid') continue;
    // the date printed on the last bill wins, and stays visible when it passes unpaid
    const billed = c.lastBill?.dueDate && daysBetween(c.lastBill.dueDate, today) <= 25 ? parseDate(c.lastBill.dueDate) : null;
    if (!billed && !c.dueDay) continue;
    const d = billed || nextMonthlyOccurrence(+c.dueDay, today);
    const inDays = daysBetween(today, d);
    if (inDays <= days) out.push({ kind: 'card', ref: c, date: d, inDays, title: `Pay ${c.name} in full`, amount: +c.outstanding });
  }
  for (const l of state.liabilities) {
    if (!l.emiDay || !(+l.outstanding > 0)) continue;
    const thisMonth = clampedDate(today.getFullYear(), today.getMonth(), +l.emiDay), age = daysBetween(thisMonth, today);
    const late = age > 0 && age <= 10 && l.lastPaid !== ym && !(l.since && isoDate(thisMonth) < l.since), d = late ? thisMonth : nextMonthlyOccurrence(+l.emiDay, today), inDays = daysBetween(today, d);
    if (inDays <= days && l.lastPaid !== isoDate(d).slice(0, 7)) out.push({ kind: 'emi', ref: l, date: d, inDays, title: `EMI: ${l.name}`, amount: +l.emi || 0 });
  }
  for (const r of state.reminders || []) {
    if (!r.date) continue;
    const inDays = daysBetween(today, r.date);
    if (inDays <= days) out.push({ kind: 'custom', ref: r, date: parseDate(r.date), inDays, title: r.name, amount: +r.amount || 0 });
  }
  for (const h of state.holdings) {
    if (h.premiumDue) {
      const inDays = daysBetween(today, h.premiumDue);
      if (inDays >= -30 && inDays <= Math.max(days, 15)) out.push({ kind: 'premium', ref: h, date: parseDate(h.premiumDue), inDays, title: `Premium: ${h.name}`, amount: +h.premium || 0 });
    }
    if (h.maturityDate) {
      const inDays = daysBetween(today, h.maturityDate);
      if (inDays >= 0 && inDays <= Math.max(days, 15)) out.push({ kind: 'maturity', ref: h, date: parseDate(h.maturityDate), inDays, title: `${h.name} matures`, amount: holdingValue(h) });
    }
  }
  return out.sort((a, b) => a.inDays - b.inDays);
}

const fmtL = (n, cur) => `${cur === 'INR' ? '₹' : cur + ' '}${Math.round(n).toLocaleString('en-IN')}`;

/** Rule-based suggestions, most important first. level: critical | serious | warning | good | info */
export function insights(state, today = new Date()) {
  const p = state.profile;
  const cur = p.currency;
  const S = summary(state);
  const out = [];
  const add = (level, title, detail, tab) => out.push({ level, title, detail, tab });

  // Expensive debt
  const costly = state.liabilities.filter((l) => +l.rate >= 12);
  const cardRevolving = state.cards.filter((c) => c.revolving);
  if (costly.length || cardRevolving.length) {
    add('critical', 'Clear high-interest debt before investing more',
      `${[...costly.map((l) => `${l.name} at ${l.rate}%`), ...cardRevolving.map((c) => `${c.name} (revolving)`)].join(', ')}. Paying it off is a guaranteed return higher than equity.`, 'dashboard');
  }

  // Emergency fund
  if (+p.monthlyExpenses > 0) {
    const months = S.byClass.cash / +p.monthlyExpenses;
    if (months < 3) add('critical', `Emergency fund covers only ${months.toFixed(1)} months`, `Build it to 6 months (${fmtL(6 * p.monthlyExpenses, cur)}) in a liquid fund or sweep FD before adding equity risk.`, 'planner');
    else if (months < 6) add('warning', `Emergency fund: ${months.toFixed(1)} of 6 months`, `Top up by ${fmtL(6 * p.monthlyExpenses - S.byClass.cash, cur)}.`, 'planner');
    else add('good', `Emergency fund: ${months.toFixed(1)} months of expenses`, 'Solid cushion. Anything well above 12 months could be invested.', 'planner');
  } else {
    add('info', 'Add your monthly income and expenses', 'Settings → Profile. Many checks (emergency fund, savings rate, insurance) need them.', 'settings');
  }

  // Savings rate
  if (+p.monthlyIncome > 0 && +p.monthlyExpenses > 0) {
    const rate = (p.monthlyIncome - p.monthlyExpenses) / p.monthlyIncome;
    const sipShare = S.sipMonthly / p.monthlyIncome;
    if (rate < 0.2) add('serious', `Savings rate ${(rate * 100).toFixed(0)}%`, 'Aim for 20–30%+. Review the three largest expense categories and recurring subscriptions.', 'dashboard');
    else add('good', `Savings rate ${(rate * 100).toFixed(0)}%`, `SIPs take ${(sipShare * 100).toFixed(0)}% of income.${rate - sipShare > 0.1 ? ` About ${fmtL((rate - sipShare) * p.monthlyIncome, cur)}/month is saved but not invested — route it to a goal.` : ''}`, 'sips');
  }

  // Insurance
  if (+p.monthlyIncome > 0) {
    const annual = p.monthlyIncome * 12;
    const policyCover = state.holdings.filter((h) => h.type === 'insurance').reduce((a, h) => a + (+h.sumAssured || 0), 0);
    const cover = (+p.termCover || 0) + policyCover;
    if (!(cover > 0)) add('serious', 'No term insurance recorded', `If anyone depends on your income, consider pure term cover of about ${fmtL(annual * 10, cur)}–${fmtL(annual * 15, cur)}.`, 'settings');
    else if (cover < annual * 10) add('warning', 'Life cover may be low', `${fmtL(cover, cur)} (term cover${policyCover ? ' + policy sum assured' : ''}) is ${(cover / annual).toFixed(1)}× annual income; 10–15× is the usual guide. Pure term insurance is the cheapest way to add cover.`, 'settings');
    if (!(+p.healthCover > 0)) add('serious', 'No health insurance recorded', 'A family-floater health policy (plus a super top-up) protects your investments from a hospital bill.', 'settings');
  }

  // Allocation drift
  const plan = rebalancePlan(S.byClass, p.targetAllocation);
  const investable = S.assets;
  // No advice to move cash until we know how much of it you live on.
  if (investable > 0 && +p.monthlyExpenses > 0 && S.byClass.cash < investable) {
    for (const r of plan) {
      // Extra cash is not "over target" while the emergency fund is still short of 6 months.
      const cashStillNeeded = r.assetClass === 'cash' && r.driftPct > 0 && S.byClass.cash <= 6 * (+p.monthlyExpenses || 0);
      if (Math.abs(r.driftPct) >= 5 && !cashStillNeeded) {
        const name = ASSET_CLASSES[r.assetClass];
        add('warning', `${name} is ${r.driftPct > 0 ? 'over' : 'under'} target by ${Math.abs(r.driftPct).toFixed(1)} pts`,
          `Now ${r.currentPct.toFixed(1)}% vs target ${r.targetPct.toFixed(0)}%. ${r.delta > 0 ? `Direct about ${fmtL(r.delta, cur)} of new money here` : `Pause new money here, or trim about ${fmtL(-r.delta, cur)}`} (mind exit load and tax).`, 'planner');
      }
    }
  }

  // Concentration
  for (const h of state.holdings) {
    const v = holdingValue(h);
    // only single securities carry concentration risk (funds, deposits, EPF/NPS and policies are already pooled)
    if (investable > 0 && v / investable > 0.25 && ['stock', 'crypto', 'other'].includes(h.type)) {
      add('warning', `Concentration: ${h.name} is ${((v / investable) * 100).toFixed(0)}% of assets`, 'A single stock or instrument above ~10–25% adds risk you are not paid for.', 'holdings');
    }
  }
  const mfCount = state.holdings.filter((h) => h.type === 'mutual_fund' && h.assetClass === 'equity').length;
  if (mfCount > 6) add('info', `${mfCount} equity mutual funds`, 'More than 5–6 funds usually means overlap. Consider consolidating into a simple core.', 'holdings');
  const regular = state.holdings.filter((h) => h.type === 'mutual_fund' && /regular/i.test(h.name));
  if (regular.length) add('warning', `${regular.length} fund(s) look like Regular plans`, 'Direct plans have a lower expense ratio — often 0.5–1.5% a year less.', 'holdings');

  // Credit cards
  const totalLimit = state.cards.reduce((s, c) => s + (+c.limit || 0), 0);
  if (totalLimit > 0) {
    const util = S.cardDebt / totalLimit;
    if (util > 0.3) add('serious', `Credit utilisation ${(util * 100).toFixed(0)}%`, 'Above 30% can pull your credit score down. Pay mid-cycle or spread spending.', 'cards');
    for (const c of state.cards) {
      const u = +c.limit ? +c.outstanding / +c.limit : 0;
      if (u > 0.5) add('warning', `${c.name} is ${(u * 100).toFixed(0)}% utilised`, 'Make a part-payment before the statement date to lower the reported balance.', 'cards');
      if (+c.annualFee > 0 && +c.feeWaiverSpend > 0) {
        const monthsLeft = 12 - today.getMonth();
        const needed = +c.feeWaiverSpend - (+c.spendYTD || 0);
        if (needed > 0 && needed / monthsLeft > (+p.monthlyExpenses || Infinity) * 0.5) {
          add('info', `${c.name}: fee waiver unlikely`, `Needs ${fmtL(needed, cur)} more spend for the waiver. Don't overspend to chase it; ask for a lifetime-free variant or downgrade.`, 'cards');
        }
      }
    }
  }

  // Goals
  for (const g of state.goals) {
    const st = goalStatus(g, today);
    if (st.gap > 1) add(st.years <= 3 ? 'serious' : 'warning', `Goal "${g.name}" is short by ${fmtL(st.gap, cur)}/month`,
      `Needs ${fmtL(st.future, cur)} in ${st.years} years (inflation included); projected ${fmtL(st.projected, cur)}. Raise the SIP, add a yearly step-up, or move the date.`, 'planner');
    if (st.years <= 2 && (+g.expectedReturn || 0) > 8) add('warning', `"${g.name}" is near — reduce equity`, 'Within 2–3 years of a goal, shift it gradually into debt/liquid funds.', 'planner');
  }

  // SIP step-up reminder
  if (today.getMonth() === 3 && state.sips.some((s) => !+s.stepUpPct)) add('info', 'April: time to step up SIPs', 'Raise SIPs in line with your increment — even 10% a year makes a large difference.', 'sips');

  // Trading
  const closed = state.trades.filter((t) => t.exit !== '' && t.exit != null);
  if (state.trades.length) {
    const ts = tradeStats(state.trades);
    if (ts.currentLosingStreak >= 3) add('serious', `${ts.currentLosingStreak} losing trades in a row`, 'Your rules say pause and review. Size down and journal before the next trade.', 'trading');
    if (closed.length >= 10 && ts.expectancy < 0) add('warning', 'Negative trading expectancy', `Over ${closed.length} trades you lose about ${fmtL(-ts.expectancy, cur)} per trade. Reduce size or pause.`, 'trading');
    if (+p.tradingCapital > 0 && S.netWorth > 0 && p.tradingCapital / S.netWorth > 0.1) add('warning', 'Trading capital is over 10% of net worth', 'Keep speculative capital a small satellite of long-term wealth.', 'trading');
  }

  // Deposits, policies, imports
  for (const h of state.holdings) {
    if (h.maturityDate) {
      const d = daysBetween(today, h.maturityDate);
      if (d >= 0 && d <= 30) add('warning', `${h.name} matures in ${d} day(s)`, 'Decide where the money goes before it auto-renews: an emergency-fund top-up, a goal, or your target allocation.', 'holdings');
    }
    if (h.premiumDue) {
      const d = daysBetween(today, h.premiumDue);
      if (d >= -15 && d <= 30) add(d < 0 ? 'serious' : 'warning', d < 0 ? `Premium overdue: ${h.name}` : `Premium due in ${d} day(s): ${h.name}`, `${fmtL(+h.premium || 0, cur)}. A lapsed policy can lose cover and benefits; pay within the grace period.`, 'holdings');
    }
    if (h.type === 'insurance' && (h.policyKind === 'ulip' || h.policyKind === 'endowment')) {
      const x = holdingXirr(h, today);
      add('info', `Check what ${h.name} really earns`, `${Number.isFinite(x) ? `Its return so far works out to about ${x.toFixed(1)}% a year. ` : 'Record each premium (Holdings → Premium paid) to see its real return. '}${h.policyKind === 'ulip' ? 'ULIPs carry charges and a 5-year lock-in' : 'Endowment plans typically return 4–6%'}; compare with term cover plus an index fund before buying more. Don't surrender in a hurry: check the surrender value and charges first.`, 'holdings');
    }
  }
  const unknownCost = state.holdings.filter((h) => h.costUnknown && h.type !== 'insurance');
  if (unknownCost.length) add('info', `${unknownCost.length} holding(s) without a buy cost`, 'Gains look like zero for these. Import your broker holdings report (it has average buy prices) or edit them.', 'import');
  const imported = state.holdings.filter((h) => h.lastImported);
  if (imported.length && imported.every((h) => daysBetween(h.lastImported, today) > 45)) add('info', 'Imported data is over 45 days old', 'Download a fresh CAS / depository statement and import it to refresh units and costs.', 'import');

  // Learning streak
  const last = state.learning.lastDate;
  if (!last || daysBetween(last, today) > 1) add('info', "Today's 5-minute lesson is waiting", 'One lesson a day compounds too.', 'learn');

  const order = { critical: 0, serious: 1, warning: 2, info: 3, good: 4 };
  return out.sort((a, b) => order[a.level] - order[b.level]);
}
