# Reportcraft backend

A real, runnable Node.js/Express API server — not a simulation. It implements
every endpoint in `../API_CONTRACT.md`: auth, credits/usage, reports, Stripe,
M-Pesa, bank-transfer admin approval, and the enterprise features (teams,
shared credit pools, branding, custom-package inquiries).

**This was written and syntax-checked but never actually run**, because this
build environment has no network access to `npm install` and no live
PostgreSQL database to connect to. Treat it as a strong, careful first draft —
budget time to actually boot it, connect a real database, and fix whatever
small thing comes up that only shows up at runtime.

## Setup

```bash
cd backend
npm install
cp .env.example .env
# edit .env: at minimum set DATABASE_URL to a real Postgres connection string
npm run db:migrate   # creates all tables
npm run dev           # starts the server on http://localhost:4000
```

The easiest way to get a free Postgres database: create a project at
[supabase.com](https://supabase.com), then copy the connection string from
Project Settings → Database → Connection string (use the "URI" / pooled
connection format) into `DATABASE_URL`.

## What's real vs. what needs your keys

| Feature | Status |
|---|---|
| Signup/login/sessions | Real — bcrypt password hashing, httpOnly session cookie |
| Reports CRUD | Real |
| Free-tier + credit consumption | Real, and uses a DB transaction with row locking to avoid the race condition the demo version had |
| Stripe checkout | Real code, but needs your `STRIPE_SECRET_KEY` + `STRIPE_WEBHOOK_SECRET` from your own Stripe account to actually charge anyone |
| M-Pesa STK push | Real code against the Daraja API, but needs your own Safaricom developer credentials (`MPESA_CONSUMER_KEY` etc.) — see daraja.safaricom.co.ke |
| Bank transfer + admin approval | Real — no third-party keys needed, since it's just a database record an admin approves |
| Teams / shared credit pool | Real |
| Branding (logo/colors/fonts) | Real for storing & retrieving; logo **upload** (turning a file into a URL) needs you to wire up a storage provider — see note below |

## One thing you'll need to finish: logo upload storage

`POST /api/enterprise/team/branding` expects a `logoUrl` string — it does
**not** handle the file upload itself. You'll need to pick a file storage
provider (Supabase Storage, AWS S3, Cloudflare R2 are all reasonable, and
Supabase Storage is the simplest if you're already using Supabase for the
database) and add a small upload endpoint that takes the file, stores it,
and returns a public URL. `multer` is already in `package.json` to help with
that when you get to it.

## Stripe webhook — local testing note

Stripe can't reach `localhost` directly. For local development, install the
[Stripe CLI](https://stripe.com/docs/stripe-cli) and run:
```bash
stripe listen --forward-to localhost:4000/api/pay/stripe/webhook
```
It'll print a webhook signing secret — put that in `STRIPE_WEBHOOK_SECRET`.

## M-Pesa callback — local testing note

Safaricom's sandbox needs a publicly reachable URL for `MPESA_CALLBACK_URL`
(it can't call `localhost` either). Use a tunnel tool like `ngrok` during
development: `ngrok http 4000`, then set `MPESA_CALLBACK_URL` to the printed
`https://...ngrok-free.app/api/pay/mpesa/callback` URL.

## Known simplification: team invites

Inviting a team member by email only works if that email already has a
Reportcraft account. A production version would send an actual invite email
(via Postmark/SES/Resend) that lets someone create their account and land
directly on the team — that's intentionally left out here since it depends
on which email service you choose, which is your call to make.
