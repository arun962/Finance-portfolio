# Wealth OS

A private, local-first wealth dashboard for an Indian investor: portfolio tracker, SIP reminders, goal planner, credit-card optimiser, trading journal, daily finance lessons and an investment journal, in one static web page built for the phone (bottom tab bar, installable, works offline). No server, no account: your data stays in your browser.

## What's inside

| Section | What it does |
|---|---|
| **Home** | Net worth, gain and yearly return at a glance, then a short **To do** list: overdue or upcoming SIPs, card bills and premiums with one-tap *Mark paid*, balances due for an update, statements to refresh, and only the important suggestions. Later this month, goals, today's lesson; details fold away. |
| **Guided setup** | Tick what you have (mutual funds, stocks, EPF, NPS, PPF, FDs, RD, savings, insurance, cards, loans, gold); then one step per account: a one-tap statement import with short phone instructions, or a short form with "where to find it". Add several of a kind (e.g. two cards); skip and come back. |
| **Money** | Every transaction by month: what came in, was spent and invested, spending by category, optional limits, search, and tap-to-change categories (remembered per payee). Transfers between your own accounts, investments and card payments are not counted as spending. |
| **Checks** | Home checks saved transactions by itself: double charges, bank fees and interest, card bills unpaid or part paid, SIPs that didn't go out, subscriptions that went up, unusual spending, missing statement months. Income, spending and SIP dates are learnt from statements. |
| **Add** | Type a spend, pick a statement (bank and card PDFs with or without a password, EPF, NPS, SBI Life, LIC, Groww), or paste bank SMS / copied statement text when a PDF won't read. Everything is read on the phone. |
| **Hands-off statements** | Pick all the month's files together, or on Android share them from Gmail or Files straight to the installed app. Files that match a known account and add up are saved without review (with Undo); anything doubtful is shown first. Home names the accounts still missing last month's statement. |
| **Balances** | Anything without a statement (PPF, FD, RD, loans) is a typed figure. Fund prices refresh once a day. |
| **Month by month** | Every month on its own, never summed: net worth at month end, what you put in vs growth, money in, spending by category (bank + cards, excluding investments and card payments), saved %, card bills, and each account's figure. Importing a month again replaces it. A net-worth trend by month. |
| **Investments** | Grouped (mutual funds, stocks, retirement, deposits, insurance, other) with group totals; tap a holding for units, price, invested, gain, yearly return (XIRR) and actions. Daily fund prices and fund search from AMFI's public list, matched on the phone. Loans. |
| **Reminders** | Next 30 days of SIPs, card bills, EMIs, premiums and your own reminders, with a check that your bank balance covers them. Payments found in statements tick themselves off. **Add to my calendar** writes a year of 9 am events with no amounts, and no names unless you choose. App alerts go through the service worker. |
| **Analytics and statements** | Money can be filtered to one bank account or one card's bill period; Analytics shows money in, spent, invested and left over month on month, how each is scaling, the month a chosen amount is reached, and categories month by month, regular payments and top payees. Investments shows what money earned: market gain, EPF interest, savings interest. |
| **Year** | April to March: money in, spent, invested, tax-time figures (bank interest, EPF, premiums), and a spreadsheet of the year's transactions. |
| **Capital gains** | How much of the yearly ₹1.25 lakh tax-free limit on shares and equity funds is left, which units to sell to use it (oldest first, held over 12 months), gains booked per year, and an estimate of the tax. Built from Groww order history, folio statements or logged purchases. |
| **Family sheet** | Every account with its nominee, who to call and where papers are, to print. Amounts only if asked. |
| **Guide and tour** | First steps that tick themselves off, help for each screen (the **?** next to its title), questions, a glossary, and a live tour. Text lives in `js/guide.js`: update it when a screen changes. |
| **Backups** | Files can be locked with their own password (AES-256-GCM). The app asks for a new backup every 35 days. |
| **Planner** | Goals with inflation (SIP needed vs your SIP), step-up SIP calculator, rebalancing plan (with optional new money), financial-independence number, emergency-fund months. |
| **Credit cards** | "Which card should I swipe?" by category and date (reward rate + interest-free days), utilisation, fee-waiver tracking, best purchase day per card, due-date reminders. |
| **Trading** | Trade journal with P&L and R-multiples, win rate, expectancy, profit factor, losing streaks, a 1%-risk position-size calculator and your pre-trade checklist. |
| **Learn daily** | 31 short lessons (foundations, mutual funds, strategy, tax, products, credit cards, trading, behaviour, retirement), each with an action and a quiz; tracks a streak. |
| **Thoughts** | Investment theses, monthly reviews, ideas and mistakes, with tags and filters. |
| **Import files** | Reads your real statements in the browser, phone included: the **CAMS+KFintech CAS PDF** itself (password-protected; decrypted on the device), or casparser JSON of it (every mutual-fund folio with full transactions and exact cost) and of the NSDL/CDSL depository CAS (demat stocks, ETFs, demat MFs, bonds and NPS); **broker holdings reports** (CSV or .xlsx, e.g. Groww, Zerodha Console) with auto-detected columns; **tradebooks / order history** paired into round-trip trades. Preview before saving; re-imports update in place; the same shares from two sources are merged. |
| **Settings** | Profile (income, expenses, insurance), target allocation with presets, trading rules, reminders, JSON backup/restore, demo data. |

The suggestions engine checks: high-interest debt, emergency fund, savings rate, term/health cover, allocation drift (≥5 pts), concentration, Regular-plan funds, card utilisation and fee waivers, under-funded goals, goals too close to be in equity, losing streaks and negative trading expectancy, trading capital vs net worth, and your learning streak.

## Run it

Any static file server works (ES modules don't load from `file://`):

```bash
npm start            # http://localhost:8080  (uses npx http-server)
# or
python3 -m http.server 8080
```

Click **load demo data** on the dashboard to explore, then **Settings → Erase everything** and add your own. To use it on your phone, host the folder anywhere static (GitHub Pages, Netlify, Cloudflare Pages). Your data still never leaves the device.

## Getting your real data in

Everything works from a phone browser; no computer is needed. The quickest way is *Guided setup* (Home → Set up my accounts), which walks through each of these.

1. **Mutual funds:** download the Groww mutual-fund holdings report (.xlsx) and pick it; or, if you ever have one, request a *Detailed* CAS from camsonline.com (CAMS+KFintech), download the PDF from the email, and pick it in *Guided setup* or *Import files*. Type the statement password; the PDF is decrypted and read on the device (PDF.js plus `js/caspdf.js`, a port of casparser's parser). Funds are matched to daily prices on the phone by ISIN.
2. **Demat stocks:** your broker's holdings report (.xlsx/.csv, e.g. Groww), which also has average buy prices. (A casparser JSON of the CDSL/NSDL statement also works, if you have one; the depository PDF itself isn't read on the device yet.)
3. **Trades:** your broker's order history / tradebook export.
4. **Bank, cards, EPF, NPS, insurance:** these PDFs are password-protected and can only be exported as PDF, so the app opens them on the phone: type the password, or give your birth date / mobile digits / account number once and the usual formats are tried; the password that works can be remembered on that phone only (never in backups). Each month, download the statement from the app and pick it in *Add* (steps for YONO, Canara ai1, SBI Card, EPFO/UMANG, NPS by Protean, SBI Life Smart Care, LIC Digital are on that page). The parsers are in `js/statements.js`; months are stored in `js/ledger.js`. Layouts are modelled on typical downloads and tested on synthetic files, so tell the author about any misread.
5. **PPF, FD, RD, loans:** a short form each in *Guided setup*, then type the balance in *Balances*.

Statements never leave your browser. Personal fields in them (PAN, email, address, phone) are not stored.

## Tests

```bash
npm test
```

Covers the on-device CAS PDF reader (synthetic encrypted CAMS and KFintech statements, checked field by field against casparser 1.5's output for the same files), the importers (casparser CAMS and CDSL JSON generated from casparser 1.5's own models, an .xlsx holdings report, Groww/Zerodha-style CSVs, FIFO cost, de-duplication) and the finance maths in `js/finance.js`: SIP future value (matches the usual Indian SIP calculators), step-up SIPs, required SIP, XIRR, month-end date clamping, credit-card interest-free periods, position sizing, trade stats, rebalancing and EMI.

## Layout

```
index.html            app shell
css/styles.css        light/dark theme, colour-blind-safe chart palette
js/finance.js         pure finance maths (tested)
js/store.js           state, localStorage, backup, demo data
js/repair.js          corrects data that is already saved when the rules improve
js/backup.js          locked backups: send to Drive, one self-updating file, open on another device
js/analytics.js       spending by account / bill, trends, EPF and bank interest
js/guide.js           walkthrough text and tour stops
js/gains.js           capital gains: oldest-first lots, tax-free limit, what to sell
js/remind.js          a year of reminders: .ics calendar export and app alerts
js/insights.js        portfolio summary, goal status, reminders, suggestions
js/lessons.js         daily lessons + quizzes
js/caspdf.js          CAMS/KFintech CAS PDF reader (port of casparser's parser, on PDF.js) and the shared PDF opener
js/statements.js      Bank / card / EPF / NPS / insurance statement readers (PDF lines or spreadsheet rows)
js/ledger.js          Month-by-month ledger and the Month by month calculations
js/passwords.js       Statement-PDF password formats (SBI e-mail/YONO, Canara, card bills) tried from facts you type once
js/vault.js           PIN lock and encrypted storage (tested)
js/lock.js            lock screen
js/navs.js            fund prices matched on the phone (tested)
js/icons.js           icons (Lucide, ISC)
js/audit.js           automatic checks and what is learnt from statements (tested)
js/money.js           transactions, categories, limits, SMS / pasted text reader (tested)
js/tasks.js           to-do list, guided-setup catalogue, monthly-update list (tested)
js/importers.js       casparser JSON, CSV/XLSX readers, column detection, tradebook pairing, merge logic (tested)
sw.js, manifest.webmanifest, icons/   installable phone app, works offline
.github/workflows/pages.yml           tests + GitHub Pages deploy
js/app.js             UI and routing
docs/wealth-playbook.md       the strategy and routines behind the app
docs/open-source-landscape.md Ghostfolio, Wealthfolio, Paisa, casparser, Firefly III… and how they fit
tests/                finance, importer and PDF tests, with casparser/Groww/Zerodha-style fixtures
tools/                generator for the synthetic encrypted CAS PDF fixtures
vendor/pdfjs/         PDF.js 6.5 (Mozilla, Apache-2.0), loaded only when you pick a PDF
```

## Privacy

Everything is stored in `localStorage` in your browser. With the PIN lock on, records and remembered statement passwords are kept as one AES-256-GCM block whose key is derived from the PIN (PBKDF2-SHA-256, 600,000 rounds) and held only in memory; a forgotten PIN cannot be recovered. Backup files are not encrypted. The page's Content-Security-Policy makes the browser refuse connections to any other site. Fund prices come from `navs.json`, the full public AMFI list published with the site by a daily build (`tools/fetch-navs.mjs`), so nobody can tell which funds you hold. Export backups and keep them private.

## Disclaimer

Educational tool with rule-based suggestions, not investment, tax or legal advice. Tax rules quoted are for India as of FY 2025-26 and change with each Budget.

## License

MIT
