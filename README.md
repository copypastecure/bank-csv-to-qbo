# Bank CSV to QuickBooks / Xero Cleaner

A 100% browser-local, **zero-upload** cleaner that turns messy bank and credit card CSV exports into import-ready **QuickBooks Online (3-Column / 4-Column)** and **Xero Statement** CSVs—while explicitly flagging duplicates, pending authorizations, unparseable dates/amounts, and running-balance discontinuities.

Maintained by **CopyPasteCure** (`copypastecure@gmail.com`).

## Why Browser-Only & Zero Runtime Dependencies?

Bank and credit card statements contain sensitive business financial data. This tool runs **100% inside your browser tab**:

- **`"dependencies": {}`** — zero third-party runtime packages.
- **0 file uploads** — open `DevTools → Network` before dropping your CSV (or disconnect Wi-Fi after loading the page) to verify that zero financial bytes ever leave your machine.
- **Deterministic integer-cent math** — string-based integer-cent parsing avoids floating-point drift across multi-hundred-row statements.
- **Human Review Queue (never silently guesses)** — explicitly intercepts and highlights:
  1. **Suspected duplicate transactions** (same normalized date + same integer-cent amount + same cleaned description)
  2. **Unparseable dates or amounts** (e.g. `02/30/2026`, `TBD`, blank debit & credit)
  3. **`Pending` / unposted rows** (excluded by default with one-click include/exclude toggle)
  4. **Running balance continuity gaps** (verifies ascending or descending running balance math and hints when credit card signs are inverted)

## What It Handles

- **Auto Column Mapping + Manual Override**: detects `Date` / `Posted Date`, `Description`, `Memo`, `Payee`, `Reference`, `Amount`, `Debit`, `Credit`, `Running Balance`, and `Type` / `Status`—even when banks insert metadata preamble lines above the table header or export semicolon-delimited CSVs.
- **Messy Currency & Date Normalization**: parses `$1,234.56`, accounting parentheses `($45.20)`, trailing minus signs `45.20-`, `DR`/`CR` indicators, extra quotes/spaces, and US/EU/ISO/named-month dates into `MM/DD/YYYY` or `YYYY-MM-DD`.
- **One-Click Output Formats**:
  - **QuickBooks Online 3-Column CSV**: `Date,Description,Amount`
  - **QuickBooks Online 4-Column CSV**: `Date,Description,Credit,Debit`
  - **Xero Statement CSV**: `Date,Amount,Payee,Description,Reference`
- **One-Click Sign Flip (`+/-`)**: instantly fixes credit card exports where charges are exported as positive numbers.
- **Downloadable `audit-summary.txt`**: plain-text audit workpaper summarizing totals, column mapping, running balance verification, and every flagged row.
- **Built-in Synthetic Sample (`MOCK SAMPLE DATA`)**: 28 synthetic rows demonstrating every parser edge case and all 4 Human Review Queue flags.

## Quick Start

```bash
npm install
npm run dev
```

Run unit tests:

```bash
npm test
```

Build static bundle (`dist/`):

```bash
npm run build
```

## Build-Time Configuration

Copy `.env.example` to `.env` or set environment variables / GitHub Actions vars at build time:

| Variable | Description |
| --- | --- |
| `VITE_GITHUB_REPO_URL` | Optional GitHub repo URL (e.g. `https://github.com/copypastecure/bank-csv-to-qbo` or `copypastecure/bank-csv-to-qbo`). Displays the `Repo \| Star \| Fork` header bar when set. |
| `VITE_CONTACT_EMAIL` | Contact email shown in the footer feedback card (default: `copypastecure@gmail.com`). |
| `VITE_WEB3FORMS_KEY` | Optional Web3Forms access key for in-page feedback submission (forwards `?src=`). |
| `VITE_TRAPDOOR_ENDPOINT` | Optional custom JSON POST endpoint used if `VITE_WEB3FORMS_KEY` is unset. Falls back to `mailto:`, Copy Email, and GitHub Issue when both are empty. |
| `VITE_GOATCOUNTER_URL` | Optional cookieless GoatCounter `/count` URL. Fires a single 1×1 pixel ONCE on initial page load for `?src=` attribution (**0 requests during CSV processing**). |
| `VITE_ANALYTICS_ENDPOINT` | Optional custom JSON POST endpoint for page-load-only `?src=` counting (**0 requests during CSV processing**). |

Because `vite.config.ts` sets `base: './'`, the generated `dist/` directory deploys directly to GitHub Pages, Cloudflare Pages, Netlify, or any static file host.

## License

MIT
