# Open-source tools worth knowing

I looked at the main open-source personal-finance projects (GitHub figures as of December 2026) to decide what to build here and what to borrow from.

| Project | What it is | Stars | License | Good for you? |
|---|---|---|---|---|
| [ghostfolio/ghostfolio](https://github.com/ghostfolio/ghostfolio) | Self-hosted wealth manager (Angular + NestJS + Postgres). Stocks, ETFs, crypto, performance, allocation, X-ray risk checks. | ~9.9k | AGPL-3.0 | Best for **stocks/ETFs across brokers**, mostly global. Indian MF and SIP support is thin. Needs Docker and a server. |
| [wealthfolio/wealthfolio](https://github.com/wealthfolio/wealthfolio) | Desktop app (Tauri), local-first. Investments, net worth, goals, add-ons. | ~10k | AGPL-3.0 | A good **private desktop** tracker. Data import is CSV-based; no Indian MF NAV feed out of the box. |
| [ananthakumaran/paisa](https://github.com/ananthakumaran/paisa) | Personal finance manager built on plain-text (ledger) accounting. **India-focused**: mutual funds via AMFI NAVs, NPS, EPF, gold, tax harvesting, allocation targets. | ~3.3k | AGPL-3.0 | **Most relevant for Indian investors** who don't mind learning ledger syntax. Its "allocation target" and "harvest" ideas inspired the rebalancing and LTCG lessons here. |
| [codereverser/casparser](https://github.com/codereverser/casparser) | Python parser for CAMS/KFintech **Consolidated Account Statement** PDFs, and (v1.5) NSDL/CDSL depository statements including demat holdings and NPS. | ~250 | MIT | `js/caspdf.js` is a JavaScript port of its CAMS/KFintech parser, so the CAS PDF is read on the phone; its JSON output is still accepted too. |
| [codereverser/folioman](https://github.com/codereverser/folioman) | Indian mutual-fund portfolio manager built on casparser. | ~70 | AGPL-3.0 | Older/smaller; casparser itself is the useful part. |
| [firefly-iii/firefly-iii](https://github.com/firefly-iii/firefly-iii) | Self-hosted budgeting/expense manager (PHP). Rules, budgets, bills, reports. | ~25k | AGPL-3.0 | Best for **expense tracking and budgets**, not investments. |
| [actualbudget/actual](https://github.com/actualbudget/actual) | Local-first envelope budgeting. | — | MIT | Great if you want **zero-based budgeting**. |
| mfapi.in (public API) | Free JSON API of AMFI mutual-fund NAVs and history. | — | — | No longer used: asking it for a price reveals which fund you hold. |

## Why Wealth OS is its own small app instead of one of these

None of them covers the whole list you asked for (SIP reminders, goal planner, credit-card optimisation, trading journal with position sizing, daily learning, a thinking journal) with Indian MF support and **no server**. Wealth OS is a single static web page: no install, no account, data in your browser, and it opens on a phone. It borrows ideas rather than code (all the AGPL projects above would force this repo to be AGPL if code were copied).

## A sensible combination

1. **Wealth OS** (this repo) — daily driver: dashboard, SIP reminders, goals, cards, trading journal, lessons.
2. **casparser** — its parser now runs inside Wealth OS: once a quarter, download your CAS (from CAMS or KFintech, free) on your phone and pick the PDF on *Import data*. The command-line tool below is optional.
3. Optional: **Firefly III** or **Actual** if you also want detailed expense budgeting.
4. Optional: **Ghostfolio** if you build a large direct-stock or US-stock portfolio across several brokers.

## Optional: casparser on a computer

```bash
pip install casparser
# Download a "Detailed" CAS PDF from camsonline.com (Mailback Services -> CAS - CAMS+KFintech), password = what you chose
casparser your-cas.pdf -p 'PDF_PASSWORD' -o cas.json  # import this file in Wealth OS
casparser your-cas.pdf -p 'PDF_PASSWORD' -s           # summary: folio, scheme, units, value
```

Flags can change between versions; `casparser --help` lists the current ones. Use the summary for units and invested amounts, and the AMFI code it prints to enable live NAV refresh in Wealth OS.
