# emmanuel-jacob-backend

Backend API for **JAY C O B FINANCIAL SERVICES** — customer accounts, loans,
savings, deposits, withdrawals, KYC, notifications and the admin dashboard.
All business data lives in **Supabase** (Postgres + Storage).

> Repository layout note: the Node app (and its `package.json`) lives in
> **`src/`**, not at the repository root. All commands below run from `src/`.

## Related repositories

| Repository | What it is |
|---|---|
| `wwwemmanueljacob-png/emmanuel-jacob-backend` | **This repo** — the live API (Supabase-backed) |
| `wwwemmanueljacob-png/emmanueljacob.github.io` | Static website (GitHub Pages) + deprecated legacy server files |

The pages in the website repository call this API at
`https://emmanueljacobgithubio-production.up.railway.app/api`.

## Requirements

- Node.js 20+
- A Supabase project with the schema this API expects

## Local setup

```bash
cd src
npm ci                 # installs from package-lock.json
cp ../.env.example .env # then fill in real values
npm start
```

`.env` **must** be present (or the variables exported): `lib/supabase.js`
reads `SUPABASE_URL`/`SUPABASE_SERVICE_ROLE_KEY` while modules load and the
server refuses to start without them.

## Environment variables

See [`.env.example`](.env.example) for the full annotated list. The
important ones:

| Variable | Required | Notes |
|---|---|---|
| `SUPABASE_URL` | yes | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | yes | Service-role key — secret, server-side only |
| `ADMIN_PASSWORD` | **yes** | **No default.** If missing, a random password is generated and printed once at startup |
| `ADMIN_EMAIL` | no | Default `admin@jaycobfinancial.com` (login still checks the Supabase `admins` table) |
| `CORS_ORIGINS` | no | Comma-separated allowlist; defaults to the GitHub Pages + Railway origins |
| `ONEKHUSA_WEBHOOK_SECRET` | for payments | HMAC secret for webhook signature verification |
| `ADMIN_OTP_LOG` | dev only | `true` prints admin recovery OTPs to the log — keep `false` in production |
| `ENABLE_TEST_ROUTES` | no | Exposes `GET /api/test-supabase`; never enable in production |

## Scripts

| Command | Description |
|---|---|
| `npm start` / `npm run dev` | Start the API (default port 3000) |
| `npm test` | Run unit tests (`node --test`, loan math) |

CI (`.github/workflows/ci.yml`) runs `npm ci`, syntax-checks every JS file
and runs the tests on each push/PR.

## Deployment (Railway)

1. Set the **root directory** of the service to `src` (that is where
   `package.json` lives).
2. Set the environment variables above — especially `ADMIN_PASSWORD` and
   `SUPABASE_SERVICE_ROLE_KEY`.
3. Deploy. `npm start` runs `node server.js`.

## Security model

- **Admin auth** — bearer tokens backed by the `admin_sessions` table;
  in-memory caching revalidates expiry/revocation at least once a minute
  (`middleware/adminAuth.js`). Role/permission checks go through
  `middleware/permissions.js`.
- **Customer auth** — bearer tokens backed by `customer_sessions`, with
  account lockout after repeated failed logins and bcrypt password hashes.
- **Rate limiting** — in-memory per-IP limits on login, registration,
  support tickets and the admin recovery endpoints
  (`middleware/rateLimit.js`). *Single-instance only: move counters to
  Supabase/Redis before scaling horizontally.*
- **CORS** — explicit origin allowlist (no more `origin: "*"`).
- **Audit log** — `addAuditLog()` writes to the in-memory ring buffer *and*
  to the Supabase `audit_logs` table when it exists. Create the table to
  get a durable audit trail:

  ```sql
  create table if not exists audit_logs (
    id     text primary key,
    date   timestamptz not null,
    "user" text,
    action text,
    status text
  );
  ```

  If the table is missing, the API logs one warning and keeps logs in
  memory only.
- **Webhooks** — the OneKhusa webhook verifies an HMAC-SHA256 signature
  with a timing-safe comparison before touching any data.

## Known limitations

- **Admin password recovery** has no email/SMS delivery yet. The OTP can
  only be obtained via the server log with `ADMIN_OTP_LOG=true`
  (development). Connect a real delivery provider and turn the flag off.
  The password reset itself is held in process memory until restart.
- **Loan approval** writes loan → schedule → application as separate
  steps with compensating rollbacks on failure; full atomicity needs a
  Postgres function/RPC (the withdrawal approval already uses one:
  `approve_customer_withdrawal`).
- **SMS** (`services/smsService.js`) is a stub: TumaSend is not
  implemented, and with `SMS_ENABLED=false` messages are only counted in
  the log (content is never logged).

## API overview

- Public/auth: `/api/customers/register`, `/api/customers/login`,
  `/api/auth/*`
- Customer (bearer): `/api/loans/*`, `/api/savings/*`,
  `/api/transactions/*`, `/api/statements/*`, `/api/kyc/*`,
  `/api/deposits/*`, `/api/withdrawals/*`, `/api/transfers/*`,
  `/api/notifications/*`, `/api/support/tickets`
- Admin (admin bearer): `/api/admin/*` — customers, applications,
  withdrawals, deposits, savings, KYC, statements, reports, settings,
  permissions, statistics, security, recovery
- Webhook: `POST /api/payments/onekhusa/webhook` (HMAC-verified)
