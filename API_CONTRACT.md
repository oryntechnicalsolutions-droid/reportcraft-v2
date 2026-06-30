# Reportcraft API contract

This is the contract the frontend (`index.html`) and backend (`/backend`) both
implement against. All endpoints are prefixed with `/api`. All responses are
JSON: `{ data, error }` — `error` is `null` on success.

Auth: session-based via an httpOnly cookie set on login/signup (backend uses
`express-session` in the reference implementation). Frontend just needs
`credentials: 'include'` on every fetch.

## Auth
- `POST /api/auth/signup` `{ name, email, password }` → `{ data: user }`
- `POST /api/auth/login` `{ email, password }` → `{ data: user }`
- `POST /api/auth/logout` → `{ data: true }`
- `GET  /api/auth/me` → `{ data: user | null }`

`user` shape:
```
{
  id, name, email, isAdmin,
  credits, plan: 'free' | 'enterprise',
  teamId: string | null,
  createdAt
}
```

## Usage / credits
- `GET /api/usage` → `{ data: { credits, freeRemaining, freeUsed, freeLimit } }`
- `POST /api/usage/consume` → `{ data: { source: 'free'|'credit', creditsRemaining } }`
  or `{ error: 'NO_ALLOWANCE' }`

## Reports
- `GET    /api/reports` → `{ data: Report[] }`
- `POST   /api/reports` `{ id?, title, blocks, sources }` → `{ data: Report }` (upsert)
- `DELETE /api/reports/:id` → `{ data: true }`

## Packages & transactions
- `GET  /api/packages` → `{ data: CreditPackage[] }`
- `GET  /api/transactions` → `{ data: Transaction[] }` (current user's)
- `GET  /api/admin/transactions/pending` → `{ data: Transaction[] }` (admin only, bank method)
- `POST /api/pay/stripe` `{ packageId }` → `{ data: { transaction, creditsAdded } }`
- `POST /api/pay/mpesa` `{ packageId, phoneNumber }` → `{ data: { transaction, creditsAdded } }`
- `POST /api/pay/bank` `{ packageId, reference, note }` → `{ data: Transaction }` (status: pending)
- `POST /api/admin/transactions/:id/approve` → `{ data: Transaction }`
- `POST /api/admin/transactions/:id/reject` `{ reason }` → `{ data: Transaction }`

## Enterprise
- `POST /api/enterprise/inquire` `{ companyName, contactEmail, estimatedReports, message }`
  → `{ data: Inquiry }` — logs a custom-package request for human follow-up (no
  self-serve custom pricing; see product notes)
- `GET    /api/team` → `{ data: { team, members: User[] } }`
- `POST   /api/team/invite` `{ email }` → `{ data: TeamMember }` (owner only)
- `DELETE /api/team/members/:userId` → `{ data: true }` (owner only)
- `POST   /api/team/branding` `{ logoUrl, colors: {primary,secondary,accent}, fontFamily }`
  → `{ data: Branding }` (owner only; applies to all team members' reports)
- `GET    /api/team/branding` → `{ data: Branding | null }`

## Notes for the backend implementer
- `consumeReportAllowance`/`/api/usage/consume` must be called **after** a
  successful export on the frontend, not before — see exporters.js history;
  charging on attempt instead of success was a real bug we already fixed once.
- This should be one atomic DB operation (decrement-and-check), not a
  check-then-act pattern, to avoid race conditions across concurrent requests/tabs.
