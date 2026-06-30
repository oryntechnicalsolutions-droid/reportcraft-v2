# Reportcraft v2 — split frontend/backend with Enterprise tier

This is the restructured version of the project: one self-contained frontend
file, one real backend, plus the Enterprise features (custom packages, team
accounts with a shared credit pool, branding, and new report blocks).

## Structure

```
reportcraft-v2/
├── frontend/
│   └── index.html        ← the ENTIRE frontend: HTML + CSS + JS, one file
├── backend/               ← real Node.js/Express API server
│   └── README.md          (setup instructions specific to the backend)
└── API_CONTRACT.md         the spec both sides implement against
```

## Quick start

1. **Backend first** — see `backend/README.md`. You need a Postgres database
   (Supabase's free tier is the easiest path) and, eventually, your own
   Stripe/M-Pesa credentials. At minimum: `npm install`, set `DATABASE_URL`,
   `npm run db:migrate`, `npm run dev`. It listens on `http://localhost:4000`.

2. **Frontend** — `frontend/index.html` needs a real HTTP server (not a
   double-click open) so its `fetch()` calls work properly:
   ```
   cd frontend
   python3 -m http.server 8000
   ```
   Open `http://localhost:8000`. It's pre-configured to call the backend at
   `http://localhost:4000/api` — change `window.__REPORTCRAFT_API_BASE__` near
   the top of the inline `<script>` if you deploy the backend elsewhere.

## What's genuinely new since the last version

- **Enterprise pricing**: a 4th card on the landing page ("Custom") that opens
  an inquiry form instead of self-serve checkout — custom credit amounts are
  quoted by a human, not auto-priced.
- **Team accounts**: an owner invites teammates by email; everyone draws from
  one shared credit pool instead of individual balances. New `/team` page.
- **Branding studio**: logo upload, three brand colors, font choice — applied
  live to the report builder's paper preview and to new chart blocks' default
  color, for accounts on an enterprise team.
- **Three new report blocks**, available only to enterprise accounts: cover
  page, auto-numbered section, and appendix.
- The backend's credit-consumption logic now uses a real database transaction
  with row locking, closing a race-condition risk that existed in the old
  localStorage-based version.

## What I verified vs. what's still unverified

I tested this extensively in-browser using a temporary mock HTTP server that
implements the same API contract (not included in this delivery — it existed
only so I could click through real `fetch()` calls in a sandbox with no
internet access). Verified working end-to-end: signup/login, the full builder
including all three new enterprise blocks, branding save-and-reflect, team
invite/remove, all three payment methods including M-Pesa's async polling and
bank transfer's admin-approval queue, and the export-allowance protection
(failed exports don't consume a credit).

**Not verified, because this sandbox can't reach the real CDN libraries or run
the real backend against a live database**: actual Excel/Word file parsing,
actual PDF/Word/Excel file output, actual Stripe Checkout, and the backend's
behavior against real Postgres rather than my temporary in-memory mock. Please
test those specifically once you have a real environment — see the testing
checklist in `backend/README.md`.

## A note on file size

`frontend/index.html` is about 145KB, mostly because it's the entire app in
one file as requested. That's normal and fine for this — browsers handle it
without issue — but it does mean editing it directly will be less convenient
than the earlier multi-file version. If ongoing development gets painful,
splitting it back into the original module files but bundling them at build
time (e.g. with esbuild) would give you both: a single delivered file and
manageable individual source files. Happy to set that up if it'd help.
