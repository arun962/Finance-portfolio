// Statement PDFs from banks and card issuers are password-protected, and the rule differs by issuer and by
// how the file was delivered (e-mail vs app download). Guides disagree, so instead of asking the user to work
// out the rule, try the usual formats from a few facts they type once. Nothing here is stored; only a
// password that actually opened a file can be remembered, if the user opts in (see app.js).
const digits = (s) => String(s ?? '').replace(/\D/g, '');
const letters = (s) => String(s ?? '').replace(/[^A-Za-z]/g, '');

/** dob: 'DDMMYYYY' (any separators) or ISO 'YYYY-MM-DD'. Returns {dd, mm, yyyy, yy} or null. */
export function parseDob(dob) {
  const t = String(dob ?? '').trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return { dd: m[3], mm: m[2], yyyy: m[1], yy: m[1].slice(2) };
  const d = digits(t);
  if (d.length === 8) return { dd: d.slice(0, 2), mm: d.slice(2, 4), yyyy: d.slice(4), yy: d.slice(6) };
  if (d.length === 6) return { dd: d.slice(0, 2), mm: d.slice(2, 4), yyyy: '', yy: d.slice(4) };
  return null;
}

/**
 * facts: {dob, mobile, account, cif, name, pan, cardLast4}. Returns de-duplicated candidate passwords,
 * most likely first. Covers the formats reported for SBI (e-mailed and YONO), Canara, SBI Card and common issuers.
 */
export function candidatePasswords(facts = {}) {
  const out = [];
  const add = (...xs) => { for (const x of xs) if (x && !out.includes(x)) out.push(x); };
  const d = parseDob(facts.dob);
  const mob = digits(facts.mobile), acct = digits(facts.account), cif = digits(facts.cif), card = digits(facts.cardLast4);
  const nm = letters(facts.name);
  const pan = String(facts.pan ?? '').replace(/\s/g, '');
  const mob5 = mob.slice(-5), mob4 = mob.slice(-4), mob6 = mob.slice(-6);
  if (d) {
    // SBI e-mailed statement: last 5 digits of the registered mobile + DOB DDMMYY (some guides say 6 digits / YYYY)
    if (mob5) add(mob5 + d.dd + d.mm + d.yy, mob5 + d.dd + d.mm + d.yyyy);
    if (mob6) add(mob6 + d.dd + d.mm + d.yy);
    // YONO: DDMM@ + last 4 of mobile
    if (mob4) add(`${d.dd}${d.mm}@${mob4}`, `${d.dd}${d.mm}${d.yy}@${mob4}`);
    // Canara / many banks: date of birth alone
    add(d.dd + d.mm + d.yyyy, d.dd + d.mm + d.yy, d.yyyy + d.mm + d.dd);
    // name-based (card issuers): first 4 letters + DDMM, either case
    if (nm.length >= 4) add(nm.slice(0, 4).toLowerCase() + d.dd + d.mm, nm.slice(0, 4).toUpperCase() + d.dd + d.mm, nm.slice(0, 4).toLowerCase() + d.dd + d.mm + d.yy);
    if (card) add(d.dd + d.mm + card, card + d.dd + d.mm, d.dd + d.mm + d.yyyy + card);
    if (pan) add(pan.toLowerCase() + d.dd + d.mm, pan.toUpperCase() + d.dd + d.mm);
  }
  if (acct) add(acct, acct.slice(-4), acct.slice(-5), acct.slice(-6));
  if (cif) add(cif);
  if (card) add(card);
  if (pan) add(pan.toUpperCase(), pan.toLowerCase());
  if (mob) add(mob, mob.slice(-10));
  return out.slice(0, 60);
}

/** The password formats worth telling the user about, by source. Shown in the prompt. */
export const PASSWORD_RULES = [
  ['SBI / YONO (e-mailed or app)', 'Often: last 5 digits of your registered mobile + date of birth as DDMMYY. YONO has also been reported as DDMM@ + last 4 digits of the mobile. Downloads straight from net banking are sometimes not protected.'],
  ['Canara Bank (ai1)', 'Reported as your Customer ID (CIF) or your date of birth as DDMMYYYY. Check the message shown when you download.'],
  ['SBI Card bill', 'Often your date of birth (DDMMYYYY or DDMMYY); the e-mail that carries the bill states the rule.'],
  ['EPF passbook', 'Usually not protected, or the UAN password you set.'],
];
