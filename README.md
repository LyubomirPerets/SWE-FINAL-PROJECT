# Lyra

**A CRM for home-services businesses** (HVAC, plumbing, painting, flooring, garage doors, tree and lawn care). The office tracks leads, turns them into accounts, quotes and schedules work, and bills for it. Technicians see their own day. Customers have a portal where they request work, accept quotes and pay invoices.

**Live demo:** https://lyra-3jxo.onrender.com (sign up to see the customer portal; the free Render instance can take about a minute to wake up)

Built by a five-person team as a software-engineering course final project: two backend, two front-end, one database.

<p>
  <img src="docs/screenshots/landing.png" width="49%" alt="Landing page" />
  <img src="docs/screenshots/insights.png" width="49%" alt="Insights: revenue, jobs and pipeline charts" />
  <img src="docs/screenshots/schedule.png" width="49%" alt="Weekly schedule by technician" />
  <img src="docs/screenshots/account.png" width="49%" alt="Account page with services, jobs and quotes" />
</p>

## Tech stack

- **Backend:** Node.js, Express, TypeScript, PostgreSQL (`pg`, plain SQL with numbered migrations), Zod validation
- **Frontend:** React 19, Vite, TypeScript
- **Auth and security:** cookie sessions stored in Postgres, bcrypt, Helmet, Valkey-backed rate limiting, breached-password check (Have I Been Pwned)
- **Integrations:** Stripe Checkout and webhooks (test mode), Brevo/SMTP email, Twilio SMS, AWS S3 presigned URLs
- **Testing and CI:** Vitest (300+ tests against a real Postgres), ESLint, Prettier and a typecheck on every pull request (GitHub Actions)
- **Hosting:** Render (one web service serving the API and the built frontend), Supabase Postgres, a GitHub Actions schedule for daily reminders

## Architecture

```
React (Vite build) ──► Express API ──► PostgreSQL (Supabase)
                          │
                          ├── Valkey ─ rate-limit counters
                          ├── Stripe ─ Checkout, webhook marks invoices paid
                          ├── Brevo / Twilio ─ email and text reminders
                          └── S3 ─ presigned file uploads
GitHub Actions (daily) ──► POST /api/reminders/run
```

**Workspaces.** Each business that buys Lyra is a row in `companies`, and every table of CRM data has a `company_id`. During a signed-in request the app switches its database connection to the `lyra_app` role with `app.company_id` set (`src/db/pool.ts`, `src/middleware/tenant.ts`), and Postgres Row Level Security only shows that company's rows, so a query that forgets to filter still can't leak. Everything that existed before is company 1, the demo business; anyone who signs up joins it as a customer. See `src/db/migrations/020_companies.sql`.

The API is split into feature modules under `src/modules/` (accounts, leads, quotes, jobs, invoices, metrics, …). Each module has its routes, Zod schemas and a service layer that runs parameterized SQL.

## What it does

| Area                 | What's there                                                                                                                                                                                          |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign-in and accounts | Cookie sessions; email verification and password reset by email; passwords checked against Have I Been Pwned; rate-limited logins                                                                     |
| Roles                | `manager`, `associate` (office), `technician` (field) and `customer`. Every sign-up is a customer; a manager promotes staff on **Team**                                                               |
| Team                 | Promote, remove (off-board) and restore people. Removing someone signs them out and unassigns their future visits; their past work stays on record                                                    |
| Leads                | The pipeline: lead → opportunity → converted into an account, or lost. Follow-up dates with a "due" list, history of every change, **Import CSV**, **Export CSV**                                     |
| Accounts             | Households and businesses, with contacts, subscribed services, a yearly term (renewals), files (links), an interaction log, quotes, visits and history                                                |
| Quotes               | Line items and totals for a lead or account; email them to the customer; customers accept or decline in the portal; accepting can book the visit                                                      |
| Jobs and Schedule    | Visits with a technician; one-off or repeating (weekly, every 2 weeks, monthly, yearly); a week view per technician; technicians start and complete their own jobs                                    |
| Invoices             | Billed from completed jobs; paid online with Stripe (test mode); voidable                                                                                                                             |
| Messages             | Email reminders the day before a visit (text too, with Twilio); text a contact or lead from Lyra                                                                                                      |
| Insights             | Charts for revenue, jobs, conversion and technicians, over 7 days to 12 months (managers and technicians)                                                                                             |
| Customer portal      | A customer's visits, invoices and quotes; request work; pay; accept or decline quotes                                                                                                                 |
| Try Lyra (`/try`)    | Businesses buy Lyra: pick a plan ($19 / $49 / $99 a month), start a 14-day trial with Stripe Checkout, and get their own empty workspace as its manager. **Billing** shows the plan, seats and cancel |

## Developer guide

The rest of this README is the team's working guide: setup, the shared database, workflow and deploys.

**Whenever a pull request changes `package.json` (or `frontend/package.json`), run `npm install` (in that folder) after pulling.**

## Team & ownership

| Role      | People | Owns                                                      |
| --------- | ------ | --------------------------------------------------------- |
| Backend   | 2      | `src/modules/`, `src/middleware/`, `src/app.ts`, `tests/` |
| Database  | 1      | `src/db/migrations/`, `src/db/seed.ts`, the schema / ERD  |
| Front-end | 2      | `frontend/`, everything that calls the API                |

Anyone can open a pull request that touches any area. If you change something another role owns, tag that person on the pull request.

## First-time setup

### Prerequisites

- **Git**
- **Node.js 20 or newer.** CI uses Node 24 and Render uses Node 22.
- **Docker Desktop.** It runs the local test database and Valkey (the rate limiter's store). On Windows, turn on WSL integration in its settings.
- **The Supabase connection URI.** Ask Lyubomir for it in a private message. Never post it in the repo, an issue, or the group chat.
- **GitHub CLI (`gh`)** is optional but makes pull requests faster. Run `gh auth login` once after installing it.

### Steps

```bash
git clone https://github.com/LyubomirPerets/SWE-FINAL-PROJECT.git
cd SWE-FINAL-PROJECT
git checkout dev                 # usually automatic: dev is the default branch

npm install
npm --prefix frontend install
cp .env.example .env
```

Open `.env` and replace `SESSION_SECRET` with a random string. This command generates one:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Next, point the app at the shared Supabase database. In `.env`, replace the `DATABASE_URL=` line with the URI you were sent:

```
DATABASE_URL=postgresql://postgres.<project-ref>:<password>@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=no-verify
```

- Use `=` after `DATABASE_URL`, not `:`.
- Keep `?sslmode=no-verify` at the end. Supabase requires SSL.
- **Keep only one `DATABASE_URL` line.** If there are two, the last one wins.
- **Leave `TEST_DATABASE_URL` pointing at local Docker.** If that line is missing, `npm test` falls back to `DATABASE_URL`, and it refuses to run against anything that isn't local.

Start the local services, the API and the frontend:

```bash
docker compose up -d             # local Postgres 16 (tests, `crm_test`) and Valkey (rate limiting)
npm run db:migrate               # applies any migrations you don't have yet (safe)
npm run dev                      # API at http://localhost:3000, reloads when you save
npm --prefix frontend run dev    # in a second terminal: the app at http://localhost:5173
```

Check that it works:

```bash
curl http://localhost:3000/health   # → {"status":"ok"}
npm test                            # all backend tests should pass (runs against local crm_test)
```

Seed accounts. On your own Docker database their password is `Password123!`. On the shared Supabase database (which the live site also uses) it's private: ask Lyubomir.

- `manager@example.com` (manager)
- `associate@example.com` (associate)
- `associate2@example.com` (associate)
- `technician@example.com` (technician)

To see the customer portal, sign up with a new email: every sign-up is a customer. On the shared database, `customer@example.com` is the customer whose portal the demo data fills.

Everything else in `.env` is optional. Without it, the app still runs: emails and texts are printed to the server log, online payment is off and file uploads to S3 are off. See [Integrations](#integrations).

## Shared database (Supabase)

Everyone develops against one Supabase Postgres database, and **the live site on Render uses it too**. Your changes are visible to the whole team and on the live site, and so are your mistakes.

- **`npm run db:reset` and `npm test` drop every table**, so they refuse to run against anything but a local database (`localhost`). If you see `Refusing to reset the database`, point `DATABASE_URL` at local Docker for `db:reset`, or add a `TEST_DATABASE_URL` line for `npm test`.
- **`npm run db:migrate` is safe.** It only applies migrations that haven't run yet. Render also runs it on every deploy.
- **`npm run db:seed` is safe to run again.** It skips users and sample customers that already exist.
- **Demo data** (14 months of history for the Insights charts) comes from `src/scripts/demo-seed.ts`. It records every row it adds, so `--wipe` removes exactly those. Check with the team before running it on the shared database.
- **Look at the data** in the Supabase dashboard under **Table Editor**, or use **SQL Editor** for queries.
- **Free projects pause after about a week with no activity.** If connections suddenly time out, open the dashboard and resume the project.
- **If the password changes**, everyone updates the password part of `DATABASE_URL` in their own `.env` and restarts `npm run dev`. Use a password with only letters and numbers, so it never needs URL-encoding.
- **Want a private sandbox?** Point `DATABASE_URL` at `postgres://crm:crm@localhost:5432/crm` and run `npm run db:reset` there. It's your local Docker database, so wiping it only affects you.

## Integrations

Every integration is optional. Set its variables in `.env` (locally) or in Render's **Environment** tab. `src/config.ts` lists every variable with a comment.

| Integration            | Variables                                                               | Without it                                          |
| ---------------------- | ----------------------------------------------------------------------- | --------------------------------------------------- |
| Email (Brevo or Gmail) | `BREVO_API_KEY` + `MAIL_FROM`, or `SMTP_USER` + `SMTP_PASS`             | Emails are printed to the server log                |
| Texts (Twilio)         | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` (`+1…`)        | Texts are printed to the server log                 |
| Payments (Stripe test) | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`                            | Invoices can't be paid online                       |
| Daily run (reminders)  | `CRON_SECRET` on Render, plus repo secrets `APP_URL`, `CRON_SECRET`     | No reminders, and repeating visits aren't topped up |
| Rate limiting (Valkey) | `REDIS_URL` (default `redis://localhost:6379`)                          | The API runs without rate limits                    |
| File storage (S3)      | `AWS_REGION`, `S3_BUCKET`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | S3 helpers fail with a clear error                  |

Notes:

- **Email:** Render's free plan blocks outgoing SMTP, so the live site uses Brevo's HTTPS API. `MAIL_FROM` must be a sender verified in Brevo.
- **Texts:** a Twilio trial account only texts numbers verified in its console, and every text starts with "Sent from your Twilio trial account". `TWILIO_FROM` is the Twilio number, not your own.
- **Stripe:** test mode only. The webhook endpoint is `https://<app>/api/stripe/webhook`, sending `checkout.session.completed` and `checkout.session.async_payment_succeeded`, plus `customer.subscription.updated` and `customer.subscription.deleted` for Lyra subscriptions (without those, a workspace is still set up when the buyer returns from Checkout, but a cancellation made in Stripe won't lock it). Pay with test card `4242 4242 4242 4242`.
- **Daily run:** Render's free plan has no cron, so [`.github/workflows/reminders.yml`](.github/workflows/reminders.yml) calls `POST /api/reminders/run` every day at 14:00 UTC. It books upcoming visits for repeating series, then sends tomorrow's reminders. Run it by hand from the **Actions** tab.
- **S3:** the bucket is private (`crm-attachments-lp`, `us-east-2`), and `src/lib/s3.ts` can presign uploads and downloads (PDF, JPEG, PNG and WebP, up to 10 MB). The **Files** section on accounts still stores links, not uploads. `npm run s3:check` tests the bucket end to end.
- **Valkey:** holds rate-limit counters only. Wiping it just resets them: `docker compose exec valkey valkey-cli FLUSHDB`. `src/worker.ts` and `src/queues/` are a parked scaffold for background jobs.

## How we work (git workflow)

### Branches

- **`dev`** is where everyday work lands. It's the default branch, and **Render deploys it**.
- **`main`** is the release branch. It only changes when `dev` is merged into it at the end of a sprint.
- **Nobody pushes directly to `dev` or `main`.** GitHub rejects it. Every change goes through a pull request from your own branch.

### Working

```bash
# 1. Start from the latest dev
git checkout dev
git pull

# 2. Make a branch for one piece of work
git checkout -b feat/customer-list

# 3. Work and commit as usual
git add <files>
git commit -m "Add customer list endpoint"

# 4. Push your branch and open a pull request into dev
git push -u origin feat/customer-list
gh pr create --base dev --fill        # or open the pull request on github.com

# 5. Wait for the green checks ✅ on the pull request, then merge
gh pr merge --merge --delete-branch

# 6. Go back to dev for the next task
git checkout dev
git pull
```

Branch name prefixes: `feat/`, `fix/`, `db/`, `docs/`, `ci/`, `chore/`.

If `gh` says "No default remote repository", run `gh repo set-default` once, or add `--repo LyubomirPerets/SWE-FINAL-PROJECT`.

Keep pull requests focused on one feature or fix. They're easier to review and cause fewer conflicts.

### Keeping your branch up to date

If `dev` has moved on while you were working, or your pull request shows conflicts:

```bash
git checkout feat/customer-list
git pull origin dev              # merge the latest dev into your branch
# fix any conflicts, commit, then:
git push
```

### Branch rules (enforced by GitHub)

| Rule                               | `dev` | `main`                       |
| ---------------------------------- | ----- | ---------------------------- |
| Pull request required              | ✅    | ✅                           |
| Approvals needed                   | 0     | 1 (not from the last pusher) |
| CI checks must pass                | ✅    | ✅                           |
| Branch must be up to date to merge | no    | yes                          |
| Force-push and branch deletion     | ❌    | ❌                           |

### Releasing to `main`

At the end of a sprint, one person opens a pull request from `dev` into `main`:

```bash
gh pr create --base main --head dev --title "Sprint N release"
```

A different teammate reviews and approves it. Once CI passes, it can be merged.

## CI

Every pull request into `dev` or `main`, and every push to them, runs [`.github/workflows/ci.yml`](.github/workflows/ci.yml). It has two jobs:

- **`lint, typecheck, test`:** `npm ci`, lint, format check, typecheck, build, and the backend tests against a real Postgres 16 database.
- **`frontend build, e2e`:** in `frontend/`, `npm ci`, lint, build, and the Playwright tests in Chromium.

Run the same checks yourself before pushing:

```bash
npm run lint && npm run format:check && npm run typecheck && npm test
cd frontend && npm run lint && npm run build && npm test
```

Most failures fix themselves with:

```bash
npm run lint:fix      # auto-fix lint problems
npm run format        # auto-format every file with Prettier
```

If a check is red on GitHub, click **Details** next to it on the pull request to see which step failed and why.

## Role guides

### Backend

Each resource is a folder in `src/modules/`, following `src/modules/customers`:

1. `<name>.schema.ts`: zod schemas that validate request bodies and URL params.
2. `<name>.service.ts`: the SQL queries, using `pool` from `src/db/pool.ts`. Convert between `snake_case` columns and `camelCase` JSON here.
3. `<name>.routes.ts`: an Express `Router` with the HTTP handlers.
4. Mount the router in `src/app.ts`, next to the other `/api/...` routers.

Other rules:

- **Protect routes** with `requireAuth`, `requireStaff` or `requireRole(...)` from `src/middleware/auth.ts`, for example `requireRole('associate', 'manager')` for office-only actions. They return `401 { error: 'Authentication required' }` or `403 { error: 'Forbidden' }`.
- **Errors** are always JSON `{ error: string }`. If a zod `.parse()` fails, `src/middleware/error.ts` turns it into `400 { error: 'Validation failed', details: { field: [messages] } }`, so you don't need to catch validation errors yourself.
- **Record changes in history.** Creating, editing or deleting a lead, account, job, invoice or quote calls `record(...)` from `src/modules/history/history.service.ts`, so it shows up in that record's history.
- **Times:** the server runs in UTC. Use `BUSINESS_TIME_ZONE` (default `America/New_York`) for anything a person reads as a date or time.
- **Tests** go in `tests/<name>.test.ts`. Use `supertest` against `createApp()` and the `loginAs(app, role)` helper from `tests/helpers.ts`, and `TRUNCATE` your tables in `beforeEach`. Tests run against `crm_test`, never your dev data. Email and texts land in `outbox` (`src/lib/mailer.ts`) and `smsOutbox` (`src/lib/sms.ts`) for tests to read.
- **Schema changes:** agree on the tables with the database role first.

### Database

- **Each schema change is a new numbered file** in `src/db/migrations/`. The latest is `019_job_series.sql`, so the next is `020_<name>.sql`. Files run in name order, each inside a transaction.
- **Enable Row Level Security on every new table.** Add `ALTER TABLE <name> ENABLE ROW LEVEL SECURITY;` right after its `CREATE TABLE`. Supabase's auto-generated REST API exposes every table in `public` to anyone with the project's public key, and RLS with no policies blocks that. Our backend connects as the table owner, so it isn't affected. `tests/rls.test.ts` fails if you forget.
- **Never edit a migration after it has been merged.** `src/db/migrate.ts` records each file's name in `schema_migrations` and skips files it has already applied. To fix a merged migration, add a new one.
- **Merging a migration into `dev` applies it to the shared database**, because Render runs migrations on every deploy. Test it locally first: point `DATABASE_URL` at local Docker, run `npm run db:reset`, then `npm test`.
- **Sample data:** users and customers go in `src/db/seed.ts`; accounts, services, contacts, files, account services and interactions go in `src/db/seeds/*.sql`, which `seed.ts` runs in order (add new files to `sqlSeedFiles` there). Keep all of it safe to run twice, for example with `ON CONFLICT DO NOTHING` or `WHERE NOT EXISTS`.
- **Look at the database directly:** use the Supabase **Table Editor** or **SQL Editor** for the shared database. For local Docker: `docker compose exec db psql -U crm -d crm`.
- **Coordinate with backend.** Their services write raw SQL against your tables, so renaming a column breaks their code. Mention schema changes in the pull request description.

### Front-end

The frontend lives in [`frontend/`](frontend/) (React + Vite + TypeScript) and has its own `package.json`. See [`frontend/README.md`](frontend/README.md).

- **Run the backend locally** (see [First-time setup](#first-time-setup)). Vite proxies `/api` to `http://localhost:3000`, so call relative URLs like `/api/...`, never `http://localhost:3000` directly. The browser then sees one origin, and the session cookie just works.
- **Auth uses cookie sessions, not tokens.** `frontend/src/api/client.ts` (`requestJson`) sends the cookie and turns error responses into an `ApiError` with the server's message and field `details`.
- **Pages** are in `frontend/src/pages/`, one per route; API calls in `frontend/src/api/`; shared types in `frontend/src/types/`.
- **Log in with the seed accounts.** Use `technician@example.com` to check what technicians can't do, and a customer login (any new sign-up) for the portal.
- **End-to-end tests** use Playwright with mocked API responses, in `frontend/tests/`. Run `npm test` inside `frontend/`; it starts Vite for you. **Stop any backend on port 3000 first**, or unmocked requests reach it and tests fail in confusing ways.

## Deploying (Render)

The live site is one Render web service that serves the API **and** the built React app from the same origin, so the session cookie works without CORS. [`render.yaml`](render.yaml) describes it, plus a free Valkey instance for rate limiting.

- **Render deploys `dev`.** Each merge into `dev` builds and deploys again. The free plan sleeps after about 15 idle minutes, so the first request after that takes 30–60 seconds.
- **Every deploy runs `npm run start:prod`**, which applies new migrations to the database before starting.
- **The live site uses the shared Supabase database.** For a course project that's on purpose: the seed and demo data are what the demo shows. A real business would give production its own database.
- **Health check:** `/health/ready`, which also checks the database.
- **Secrets** (database, email, Stripe, Twilio, cron, S3) are set in the service's **Environment** tab. `render.yaml` lists each one with a comment on where to get it.

To set it up from scratch: Render dashboard > **New > Blueprint**, connect this repo, fill in the values it asks for, and deploy. Then add the `APP_URL` and `CRON_SECRET` repository secrets for the daily run.

**Staff accounts in production:** a manager is made from a terminal with the production `DATABASE_URL` and `NODE_ENV=production`. The script asks for the password (at least 12 characters) without showing it, and running it again updates that account:

```bash
npm run user:create -- --email owner@yourcompany.com --name "Pat Owner" --role manager
```

**Never in production:** `npm run db:seed` and `npm run db:reset` refuse when `NODE_ENV=production`.

**Try a production build on your machine:**

```bash
npm run build:all
NODE_ENV=production PORT=3001 COOKIE_SECURE=false npm start
```

Then open http://localhost:3001. `COOKIE_SECURE=false` is only for plain `http://` on your own machine.

## Reference

### Scripts

| Script                                    | Purpose                                                                   |
| ----------------------------------------- | ------------------------------------------------------------------------- |
| `npm run dev`                             | Start the API with hot reload                                             |
| `npm run build` / `npm start`             | Compile the API to `dist/` and run it                                     |
| `npm run build:all`                       | Build the API and the frontend for production                             |
| `npm run start:prod`                      | Apply new migrations, then start the built server                         |
| `npm run user:create -- --email …`        | Create or update a staff account                                          |
| `npm test` / `npm run test:watch`         | Backend tests (uses `TEST_DATABASE_URL`)                                  |
| `npm run lint` / `npm run lint:fix`       | ESLint                                                                    |
| `npm run format` / `npm run format:check` | Prettier                                                                  |
| `npm run typecheck`                       | `tsc --noEmit`                                                            |
| `npm run db:migrate`                      | Apply new migrations (run after every pull)                               |
| `npm run db:seed`                         | Insert seed data (safe to run twice; not in production)                   |
| `npm run db:reset`                        | Wipe schema, migrate, seed (**deletes data, local only**)                 |
| `npx tsx src/scripts/demo-seed.ts`        | Add 14 months of demo data (`--wipe` removes it; `--remote` for Supabase) |
| `npm run s3:check`                        | Test the real S3 bucket end to end (needs AWS keys)                       |

### Docker

```bash
docker compose up -d       # start Postgres and Valkey in the background
docker compose down        # stop them (data is kept)
docker compose down -v     # stop them and delete all data, including crm_test and Valkey counters
```

After `down -v`, run `docker compose up -d` and `npm run db:reset` to start fresh. If port 5432 is taken, set `DB_PORT` in `.env` (see `.env.example`) and use that port in your URLs.

### Project layout

```
src/
  app.ts              Express app (middleware, routes)
  server.ts           Entry point
  config.ts           Validated env config (zod), with a comment on every variable
  db/                 pool, migrate runner, seed, migrations/*.sql, seeds/*.sql
  lib/                mailer, sms, stripe, s3, valkey, passwords, tokens, HTTP helpers, trade list
  middleware/         auth (requireAuth, requireStaff, requireRole), errors, rate limiting
  modules/<name>/     routes + service + schema per resource
  scripts/            create-user, demo-seed, s3-check
tests/                vitest + supertest (runs against crm_test)
frontend/             React app: src/pages, src/components, src/api, tests (Playwright)
.github/workflows/    CI, daily reminders run
render.yaml           Render deploy blueprint
```

### API

Every route is under `/api` and answers JSON. "Staff" means `manager`, `associate` or `technician`; "office" means `manager` or `associate`. Customers get 403 everywhere except auth and the portal. The request and response shapes are the zod schemas in each module's `*.schema.ts`.

| Path                                   | Who                      | What                                                                                                                                 |
| -------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `/auth/*`                              | anyone                   | `signup`, `login`, `logout`, `me`, `verify-email`, `resend-verification`, `forgot-password`, `reset-password`                        |
| `/users`                               | manager                  | List the team; invite; change a role; `/:id/deactivate`, `/:id/reactivate`, delete                                                   |
| `/customers`                           | staff (office to change) | Leads: CRUD; `/:id/convert` turns an opportunity into an account                                                                     |
| `/accounts`                            | staff (office to change) | CRUD; `/:id/renew`; `PUT /:id/services`                                                                                              |
| `/contacts`, `/files`, `/interactions` | staff (office to change) | People at an account, file links, the interaction log (technicians can log interactions)                                             |
| `/services`                            | staff (office to change) | The service catalog                                                                                                                  |
| `/jobs`                                | staff                    | Visits; technicians see and update only their own. `/technicians`; `PATCH /series/:id`, `POST /series/:id/stop` for repeating visits |
| `/quotes`                              | office                   | CRUD; `/:id/send`, `/:id/email`, `/:id/accept`, `/:id/decline`                                                                       |
| `/invoices`                            | office                   | List, create from a job, `/:id/void`, `/:id/checkout` (Stripe)                                                                       |
| `/service-requests`                    | office                   | Requests from the portal: `/:id/schedule`, `/:id/decline`                                                                            |
| `/messages/text`                       | office                   | Text a contact or lead                                                                                                               |
| `/import/:kind`                        | office                   | CSV import of `leads` or `accounts`: check rows, then `commit`                                                                       |
| `/exports/:name.csv`                   | office                   | `accounts`, `leads`, `jobs` or `invoices` as CSV                                                                                     |
| `/history`                             | office                   | Change history for a lead, account, job or quote                                                                                     |
| `/metrics/summary`, `/metrics/mine`    | manager / technician     | Insights charts                                                                                                                      |
| `/portal`                              | customer                 | Their visits, invoices and quotes; `/requests`; `/quotes/:id/accept` and `/decline`                                                  |
| `/reminders/run`                       | `CRON_SECRET`            | The daily run (repeating visits, then reminders)                                                                                     |
| `/stripe/webhook`                      | Stripe (signed)          | Marks invoices paid                                                                                                                  |
| `/health`, `/health/ready`             | anyone                   | Liveness; readiness (checks the database). Not under `/api`                                                                          |

## Troubleshooting

| Problem                                                 | Fix                                                                                                                                                                                                  |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `git push` rejected: "protected branch"                 | You committed on `dev` or `main`. Run `git checkout -b feat/<name>` to move your commits onto a new branch, push that, and reset local `dev` with `git checkout dev && git reset --hard origin/dev`. |
| `gh`: "No default remote repository"                    | Run `gh repo set-default` once, or add `--repo LyubomirPerets/SWE-FINAL-PROJECT`.                                                                                                                    |
| `TypeError: Invalid URL` on startup                     | `DATABASE_URL` is malformed. Usually the password contains `@ # / : ? %`, so URL-encode it, or reset it to letters and numbers only. Also check the line uses `=`, not `:`.                          |
| The app uses the wrong database                         | `.env` has two `DATABASE_URL` lines, and the last one wins. Delete the one you don't want.                                                                                                           |
| `self-signed certificate in certificate chain`          | The Supabase URI ends in `sslmode=require`. Change it to `?sslmode=no-verify`.                                                                                                                       |
| `password authentication failed` / timeouts to Supabase | Someone changed the password (get the new URI), or the free project paused (resume it in the dashboard).                                                                                             |
| VS Code says `.env` is read-only                        | `.env.example` is read-only, and `cp` copied that permission. Run `chmod u+w .env`, then reopen the file.                                                                                            |
| `ECONNREFUSED ... 5432`                                 | Postgres isn't running. Start Docker Desktop, then run `docker compose up -d`.                                                                                                                       |
| `docker compose up` says port 5432 is already in use    | Another Postgres is running. Stop it, or set `DB_PORT` in `.env` and use that port in your URLs.                                                                                                     |
| `Valkey error: connect ECONNREFUSED 127.0.0.1:6379`     | Valkey isn't running, so the API runs without rate limiting. Start Docker Desktop, then run `docker compose up -d`.                                                                                  |
| `429 Too many requests` while developing                | You hit the rate limit. Reset the counters with `docker compose exec valkey valkey-cli FLUSHDB`.                                                                                                     |
| Playwright tests fail with unexpected data              | A backend is running on port 3000 and answering requests the test didn't mock. Stop it and rerun.                                                                                                    |
| Emails or texts never arrive locally                    | Without email or Twilio settings they're printed in the `npm run dev` terminal instead. A Twilio trial only texts verified numbers.                                                                  |
| `Invalid environment configuration`                     | `.env` is missing, or `SESSION_SECRET` is shorter than 16 characters. See [First-time setup](#first-time-setup).                                                                                     |
| `relation "..." does not exist`                         | Your database is missing a migration. Run `npm run db:migrate`, or `npm run db:reset` locally if that doesn't fix it.                                                                                |
| CI is red but everything passes locally                 | Run `npm ci` to match CI's clean install, then `npm run format:check`. Click **Details** on the pull request to see the exact failing step.                                                          |
