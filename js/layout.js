// Turns a statement into its bare layout, so it can be shown to someone fixing the reader without showing the
// statement. Works by an allow-list: every digit becomes 9, and every word that is not a common statement word
// becomes Xxxx. Names, addresses, payees, account numbers and amounts therefore cannot get through.
import { segments } from './statements.js';

const WORDS = new Set(`a ac account accounts accrued active added additional address admin administration advice after against age all allocated allocation allotment allotted amc amount amounts an and annual annualised applicable application applied are as asset assets assured at auto available average avg balance balanced bank banking based basic bearing before being below benefit benefits between bhim billing bluechip blue chip bond bonds bonus branch brokerage broker business buy by calculated cancelled cap capital cash category central certificate certify charge charges cheque choice chq cif class client close closing code commencement company computer consolidated contribution contributions conversion corporate corpus cost cover cr credit credited credits cum cumulative currency current customer cutoff daily date dated day days death debit debited debt deduction deductions default deposit deposits description detail details direct discontinuance discontinued dividend document does dr due duration during duty each effective eligible employee employer employers end ended entry equity etf exit exempt expiry face fee fees figures final financial first fixed flexi folio folios for frequency from fund funds gain generated generation gilt government gross group growth gst guaranteed held hence holder holding holdings hybrid id idcw idfc if ifsc in inception income index indian india individual initial instalment installment installments insurance interest intermediary invest invested investment investments investor irr is isin issue issued it its joint large last ledger less life limited linked liquid load long loss ltd lumpsum managed management market maturity maximum medium mf micr mid midcap minimum mode modal money month monthly mortality multi multicap mutual name national nav net new next nifty no nominee normal not note notional number of office on one online open opening opted optimiser option or ordinary other outstanding over overview page paid pan particulars partial payable payment payments payout pending pension per percentage performance period plan plans plus policy portfolio pran preference premium premiums present previous price principal processed product profile profit pure purchase purchased purchases qty quantity quarter quarterly rate rated ratio realised received receipt recurring redeemed redemption ref reference regular reinvest reinvested reinvestment registrar registered registration remarks renewal report request reserve retirement return returns rider rs rupees sale savings sbi scheme schemes section securities sensex series service sfin short since sip small sip smart ulif ulip special stamp standard state statement status stt sub subscriber subscription sum summary surrender switch systematic tax tds term tenure the this through tier till time to top total trail transaction transactions transfer transferred trust type uan uin under unit units unrealised up upto user valuation value valued values wealth wise with withdrawal withdrawals withdrawn withheld year yearly yield yono your xirr absolute abs cagr builder elite insure scholar privilege saral e-wealth ewealth protect optimum enhancer equityoptimiser canara lic protean nsdl cdsl kfintech cams karvy epf epfo nps upi neft rtgs imps nach ach ecs atm pos txn txns tran trxn inr sr srl serial s n u e g c jan feb mar apr may jun jul aug sep sept oct nov dec january february march april june july august september october november december`.split(/\s+/));

const mask = (t) => String(t).replace(/\d/g, '9').replace(/[\p{L}\p{M}]+/gu, (w) => {
  if (WORDS.has(w.toLowerCase())) return w;
  return /^[A-Z]{2,}$/.test(w) ? 'XXXX' : /^\p{Lu}/u.test(w) ? 'Xxxx' : 'xxxx';
}).replace(/((?:XXXX|Xxxx|xxxx)[\s,./&'()-]*){3,}/g, (m) => `${m.trim().slice(0, 4)}… `);

/** Pages of positioned lines -> text like `40:Date | 110:Particulars | 300:Amount`, x positions kept, repeats folded. */
export function disguise(pages, limit = 170) {
  const out = [];
  pages.forEach((pg, n) => {
    const lines = Array.isArray(pg) ? pg : pg.lines;
    out.push(`-- page ${n + 1}`);
    let shape = '', run = 0;
    const flush = () => { if (run > 3) out.push(`   (${run - 3} more rows like this)`); run = 0; };
    for (const l of lines) {
      const segs = segments(l);
      if (!segs.length) continue;
      const cells = segs.map((g) => `${Math.round(g.x0)}:${mask(g.text).trim()}`);
      const sig = segs.map((g) => (/[A-Za-z]/.test(g.text) ? 'w' : 'n')).join('') + Math.round(segs[0].x0 / 6);
      if (sig === shape && segs.length > 2) { run++; if (run > 3) continue; } else { flush(); shape = sig; run = 1; }
      out.push(cells.join(' | '));
    }
    flush();
    if (lines.table) { out.push('table, cell by cell:'); for (const r of lines.table) out.push(r.cells.map((c) => `${Math.round(c.x0)}:${c.text ? mask(c.text).trim() : c.ink ? '?' : ''}`).join(' | ')); }
  });
  // the summary is often at the end, so a long file loses its middle
  return (out.length > limit ? [...out.slice(0, limit * 0.65), '   (…)', ...out.slice(-limit * 0.35)] : out).join('\n');
}
