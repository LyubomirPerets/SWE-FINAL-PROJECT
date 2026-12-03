# CRM Backend

Express + TypeScript + PostgreSQL API for a CRM for home-services businesses (HVAC, lawn care, garage doors). Office staff track customers and schedule jobs, and technicians see the jobs assigned to them.

**IMPORTANT => Whenever a PR changes package.json, you'll have to run npm install after pulling!**

## Where we are (Sprint 3)

| Area                   | Status                                                                                   |
| ---------------------- | ---------------------------------------------------------------------------------------- |
| Auth (signup/login/me) | ✅ Done: cookie sessions, 4 roles (`manager`, `associate`, `technician`, `customer`)     |
| Customers              | ✅ Done: full CRUD API, tests, React page                                                |
| Jobs                   | 🚧 Routes and validation only, waiting on the jobs migration (see [Jobs API](#jobs-api)) |
| Shared database        | ✅ Supabase Postgres, used by everyone for development                                   |
| File storage (S3)      | 🚧 Bucket and S3 helpers ready; attachments API waits on its migration                   |
| Rate limiting          | ✅ Done: counts stored in Valkey (see [Rate limiting](#rate-limiting-valkey))            |
| Cloud deploy           | ⏳ Not started                                                                           |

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
- **Node.js 20 or newer.** CI uses Node 24, so use that if you can.
- **Docker Desktop.** It runs the local test database and Valkey (the rate limiter's store). On Windows, turn on WSL integration in its settings.
- **The Supabase connection URI.** Ask Lyubomir for it in a private message. Never post it in the repo, an issue, or the group chat.
- **GitHub CLI (`gh`)** is optional but makes pull requests faster. Run `gh auth login` once after installing it.

### Steps

```bash
git clone https://github.com/LyubomirPerets/SWE-FINAL-PROJECT.git
cd SWE-FINAL-PROJECT
git checkout dev                 # usually automatic: dev is the default branch

npm install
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
- **Leave `TEST_DATABASE_URL` pointing at local Docker.** If that line is missing, `npm test` falls back to `DATABASE_URL` and **wipes the shared database**.

The shared database is already migrated and seeded, so you don't need to run `db:reset`. Start the local services and the API:

```bash
docker compose up -d             # local Postgres 16 (tests only, `crm_test`) and Valkey (rate limiting)
npm run db:migrate               # applies any migrations you don't have yet (safe)
npm run dev                      # API at http://localhost:3000, reloads when you save
```

Check that it works. In a second terminal:

```bash
curl http://localhost:3000/health   # → {"status":"ok"}
npm test                            # all tests should pass (runs against local crm_test)
```

Seed accounts. On your own Docker database their password is `Password123!`. On the shared Supabase database (which the live site also uses) it's private: ask Lyubomir.

- `manager@example.com` (manager)
- `associate@example.com` (associate)
- `associate2@example.com` (associate)
- `technician@example.com` (technician)

## Shared database (Supabase)

Everyone develops against one Supabase Postgres database, so **your changes are visible to the whole team**, and so are your mistakes.

- **`npm run db:reset` and `npm test` drop every table**, so they refuse to run against anything but a local database (`localhost`). If you see `Refusing to reset the database`, point `DATABASE_URL` at local Docker for `db:reset`, or add a `TEST_DATABASE_URL` line for `npm test`.
- **`npm run db:migrate` is safe.** It only applies migrations that haven't run yet. Whoever merges a migration runs it once, and after that it's a no-op for everyone else.
- **`npm run db:seed` is safe to run again.** It skips users that already exist, and skips sample customers whose first and last name are already in the table.
- **Look at the data** in the Supabase dashboard under **Table Editor**, or use **SQL Editor** for queries.
- **Free projects pause after about a week with no activity.** If connections suddenly time out, open the dashboard and resume the project.
- **If the password changes**, everyone updates the password part of `DATABASE_URL` in their own `.env` and restarts `npm run dev`. Use a password with only letters and numbers, so it never needs URL-encoding.
- **Want a private sandbox?** Point `DATABASE_URL` back at `postgres://crm:crm@localhost:5432/crm` and run `npm run db:reset` there. It's your local Docker database, so wiping it only affects you.

## File storage (S3)

Files such as quotes, contracts and job photos go in a private Amazon S3 bucket (`crm-attachments-lp`, region `us-east-2`). They **never pass through our server**:

1. The browser asks our API to upload a file, sending its name, type and size.
2. The API checks the type and size, then returns a **presigned URL**, a link that allows exactly one upload for 5 minutes.
3. The browser `PUT`s the file straight to S3 using that link.
4. Downloads work the same way: the API returns a 5-minute link, and the file always downloads instead of opening in the browser.

What's in place:

- **`src/lib/s3.ts`** has the S3 helpers: `getS3().presignUpload(...)`, `presignDownload(...)`, `deleteObject(...)`, and `buildKey(...)` for naming files (`customers/<id>/<uuid>-<name>`).
- **Allowed files:** PDF, JPEG, PNG and WebP, up to 10 MB. The type and exact size are part of the link's signature, so S3 rejects anything else.
- **The bucket is private.** Every public access setting is blocked, and only signed links work.

Setup:

- **S3 is optional.** Without the `AWS_*` and `S3_BUCKET` values the app and tests run normally, and only S3 features fail, with an error naming the missing variables.
- **To use it, ask Lyubomir for the keys** in a private message and add the four values from `.env.example` to your `.env`. Never post keys in the repo, an issue or the group chat.
- **`npm run s3:check`** uploads a tiny file to the real bucket, downloads it, checks CORS and deletes it. Run it after setting up your `.env`.
- **Tests never touch AWS.** `tests/s3.test.ts` uses fake keys, because creating a presigned link happens entirely on our machine.
- **Deploying:** add the deployed frontend's URL to the bucket's CORS rule (S3 → bucket → Permissions → CORS), or browser uploads from it will be blocked.

## Rate limiting (Valkey)

`src/middleware/rateLimit.ts` limits each IP address to:

- **300 requests per 15 minutes** across all of `/api`
- **10 requests per 15 minutes** to `/api/auth/login` and `/api/auth/signup` (stops password guessing)

Going over returns `429 { error: 'Too many requests, please try again later' }`. Every response carries `RateLimit` and `RateLimit-Policy` headers showing the limit and what's left.

The counts are stored in [Valkey](https://valkey.io/), an open-source fork of Redis that `docker compose up -d` starts on `localhost:6379`. That way they survive an API restart and are shared when several API instances run behind a load balancer. See [`docs/proposals/valkey-cache-and-queue.md`](docs/proposals/valkey-cache-and-queue.md) for why we picked Valkey.

- **Config:** `REDIS_URL` in `.env` (default `redis://localhost:6379`). The connection lives in `src/lib/valkey.ts`.
- **If Valkey is down, the API keeps working without rate limiting.** It logs `Valkey error: ... ECONNREFUSED` and lets requests through, then picks rate limiting up again once Valkey is back. Run `docker compose up -d` to start it.
- **Limiters are off in tests** (`NODE_ENV=test`), so suites that log in many times don't hit 429s. `tests/rateLimit.test.ts` tests the limiter on its own, including against Valkey (logical database `1`, flushed before each test, so it never touches dev data).
- **Valkey only holds temporary data.** Wiping it only resets the counters.

Check it by hand with `npm run dev` running. The 11th bad login in a row returns `429`:

```bash
for i in $(seq 1 11); do
  curl -s -o /dev/null -w "%{http_code}\n" -X POST http://localhost:3000/api/auth/login \
    -H 'Content-Type: application/json' -d '{"email":"x@example.com","password":"wrongpass"}'
done
```

Then look at the counters, and clear them to unblock yourself:

```bash
docker compose exec valkey valkey-cli --scan --pattern 'rl:*'   # e.g. rl:auth:127.0.0.1, rl:api:127.0.0.1
docker compose exec valkey valkey-cli TTL rl:auth:127.0.0.1     # seconds until the window resets
docker compose exec valkey valkey-cli FLUSHDB                   # reset all counters
```

Restarting `npm run dev` doesn't reset the counter. An in-memory limiter would forget it, so a request that still gets `429` after a restart shows the count is stored in Valkey.

## How we work (git workflow)

### Branches

- **`dev`** is where everyday work lands. It's the default branch.
- **`main`** is the release branch. It only changes when `dev` is merged into it at the end of a sprint.
- **Nobody pushes directly to `dev` or `main`.** GitHub rejects it. Every change goes through a pull request from your own branch.

### Working

```bash
# 1. Start from the latest dev
git checkout dev
git pull

# 2. Make a branch for one piece of work
git checkout -b feature/customer-list

# 3. Work and commit as usual
git add <files>
git commit -m "Add customer list endpoint"

# 4. Push your branch and open a pull request into dev
git push -u origin feature/customer-list
gh pr create --base dev --fill        # or open the pull request on github.com

# 5. Wait for the green check ✅ on the pull request, then merge
gh pr merge --squash --delete-branch

# 6. Go back to dev for the next task
git checkout dev
git pull
```

Branch name prefixes: `feature/`, `fix/`, `db/`, `docs/`, `ci/`.

Keep pull requests small, with one feature or fix each. Small pull requests are easier to review and cause fewer conflicts.

### Keeping your branch up to date

If `dev` has moved on while you were working, or your pull request shows conflicts:

```bash
git checkout feature/customer-list
git pull origin dev              # merge the latest dev into your branch
# fix any conflicts, commit, then:
git push
```

### Branch rules (enforced by GitHub)

| Rule                                       | `dev` | `main`                       |
| ------------------------------------------ | ----- | ---------------------------- |
| Pull request required                      | ✅    | ✅                           |
| Approvals needed                           | 0     | 1 (not from the last pusher) |
| CI check `lint, typecheck, test` must pass | ✅    | ✅                           |
| Branch must be up to date before merging   | no    | yes                          |
| Force-push and branch deletion             | ❌    | ❌                           |

### Releasing to `main`

At the end of a sprint, one person opens a pull request from `dev` into `main`:

```bash
gh pr create --base main --head dev --title "Sprint N release"
```

A different teammate reviews and approves it. Once CI passes, it can be merged.

## CI

Every pull request into `dev` or `main`, and every push to them, runs [`.github/workflows/ci.yml`](.github/workflows/ci.yml). It installs dependencies with `npm ci`, then runs lint, format check, typecheck, build, and the tests against a real Postgres 16 database. A pull request can't be merged until it passes.

Run the same checks yourself before pushing:

```bash
npm run lint && npm run format:check && npm run typecheck && npm test
```

Most failures fix themselves with:

```bash
npm run lint:fix      # auto-fix lint problems
npm run format        # auto-format every file with Prettier
```

If the check is red on GitHub, click **Details** next to it on the pull request to see which step failed and why.

## Role guides

### Backend

New resources follow the `src/modules/customers` pattern, which is the most complete example:

1. `<name>.schema.ts`: zod schemas that validate request bodies and URL params.
2. `<name>.service.ts`: the SQL queries, using `pool` from `src/db/pool.ts`. Convert between `snake_case` columns and `camelCase` JSON here.
3. `<name>.routes.ts`: an Express `Router` with the HTTP handlers.
4. Mount the router in `src/app.ts`, next to the other `/api/...` routers.

Other rules:

- **Protect routes** with `requireAuth` or `requireRole(...)` from `src/middleware/auth.ts`, for example `requireRole('associate', 'manager')` for office-only actions that technicians can't do. They return `401 { error: 'Authentication required' }` or `403 { error: 'Forbidden' }`.
- **Errors** are always JSON `{ error: string }`. If a zod `.parse()` fails, `src/middleware/error.ts` turns it into `400 { error: 'Validation failed', details: { field: [messages] } }`, so you don't need to catch validation errors yourself.
- **Tests** go in `tests/<name>.test.ts`. Follow `tests/auth.test.ts`: use `supertest` against `createApp()`, and `TRUNCATE` your tables in `beforeEach`. Tests run against the `crm_test` database, never your dev data. Add your tables to the `TRUNCATE` list.
- **Schema changes** are owned by the database role. Agree on the tables with them first, and they'll write the migration.

### Database

- **Each schema change is a new numbered file** in `src/db/migrations/`. The latest is `007_pipeline_and_terms.sql`, so the jobs table will be `008_jobs.sql`. Files run in name order, and each one runs inside a transaction.
- **Enable Row Level Security on every new table.** Add `ALTER TABLE <name> ENABLE ROW LEVEL SECURITY;` right after its `CREATE TABLE`. Supabase's auto-generated REST API exposes every table in `public` to anyone with the project's public key, and RLS with no policies blocks that. Our backend connects as the table owner, so it isn't affected. `tests/rls.test.ts` fails if you forget.
- **Never edit a migration after it has been merged.** `src/db/migrate.ts` records each file's name in the `schema_migrations` table and skips files it has already applied. If you edit `001_init.sql`, your teammates' databases will never get the change. To fix a merged migration, add a new one.
- **Sample data**: users and customers go in `src/db/seed.ts`; accounts, services, contacts, files, account services and interaction log entries go in the `src/db/seeds/*.sql` files, which `src/db/seed.ts` runs in order after the users and customers (add new files to `sqlSeedFiles` there). Keep all of it safe to run twice, for example with `ON CONFLICT DO NOTHING` or `WHERE NOT EXISTS`.
- **Test new migrations locally first**, never on Supabase. Point `DATABASE_URL` at local Docker (`postgres://crm:crm@localhost:5432/crm`), run `npm run db:reset`, then `npm test`. The tests rebuild `crm_test` from the migrations on every run.
- **Look at the database directly:** use the Supabase **Table Editor** or **SQL Editor** for the shared database. For local Docker, use:
  ```bash
  docker compose exec db psql -U crm -d crm
  ```
- **Coordinate with backend.** Their services write raw SQL against your tables, so renaming a column breaks their code. Mention schema changes in the pull request description.
- **After your migration is merged**, run `npm run db:migrate` once against Supabase and tell the team. Code on `dev` that needs the new table won't work for anyone until then.

### Front-end

The front-end lives in [`frontend/`](frontend/) (React + Vite + TypeScript). It has its own `package.json`, so run `npm install` inside `frontend/` too. See [`frontend/README.md`](frontend/README.md).

- **Run the backend locally** using [First-time setup](#first-time-setup). The API runs at `http://localhost:3000`.
- **Auth uses cookie sessions, not tokens.** After a login or signup request, the browser stores a session cookie. Every request must send it:
  ```js
  fetch('/api/auth/me', { credentials: 'include' });
  ```
- **The backend has no CORS setup.** Call relative URLs like `/api/...`, never `http://localhost:3000` directly. `frontend/vite.config.ts` already proxies `/api` to the backend, so the browser sees one origin and cookies just work.
- **Log in with the seed accounts.** Use `technician@example.com` to check what technicians can't do.
- **Error responses** are always JSON with an `error` field. Validation errors also include `details` with messages per field, which is useful for showing errors on forms.

- **The API is documented** under [Auth API](#auth-api), [Customers API](#customers-api) and [Jobs API](#jobs-api). Don't build against jobs yet: those routes return placeholder data.
- **End-to-end tests** use Playwright and live in `frontend/tests/`. Run `npm test` inside `frontend/`. It starts Vite for you.

> **Lint and CI for `frontend/`:** the root `npm run lint` and `npm run format:check` (and so CI) also scan `frontend/`, using the root configs. Run them from the repo root before pushing front-end changes. CI does not typecheck, build, or run Playwright for the front-end yet. Run `npm run build` and `npm test` inside `frontend/` yourself.

## Deploying to production

Production is one Node server that serves the API **and** the built React app from the same origin, so the session cookie works without any CORS setup. Supabase is the database.

### 1. Make a production Supabase project

Don't use the shared development database for production. It holds test data and the seed accounts.

1. Create a new project in Supabase. Save its database password somewhere safe.
2. **Connect > Session pooler**: copy the URI. That's `DATABASE_URL`. The session pooler works over IPv4; the "direct connection" host is IPv6-only.
3. **Project Settings > Database > SSL Configuration**: download the certificate (`prod-ca-2021.crt`). With it, the server checks it's really talking to Supabase.
4. Optional: in the same settings, turn on **Enforce SSL** so nothing can connect unencrypted.

### 2. Configure

Copy `.env.production.example` and fill it in, or enter the same variables in your host's settings. `.env.production` is gitignored. The server **refuses to start** in production with a weak `SESSION_SECRET` or an unencrypted remote database.

| Variable                                         | Production value                                                                             |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                       | `production`                                                                                 |
| `DATABASE_URL`                                   | Session pooler URI from step 1 (no `?sslmode=`)                                              |
| `DATABASE_SSL` / `DATABASE_CA_CERT`              | `verify` and the path to the downloaded certificate, or `require` if you can't ship the file |
| `SESSION_SECRET`                                 | 64 random hex characters                                                                     |
| `DB_POOL_MAX`                                    | `5` (Supabase's pooler limits connections per project)                                       |
| `COOKIE_SECURE`, `TRUST_PROXY`, `SIGNUP_ENABLED` | Defaults are `true`, `1`, `false`. Set them only if your setup differs                       |

The database connection is encrypted in development too: any non-localhost `DATABASE_URL` defaults to `DATABASE_SSL=require`.

### 3. Build and start

```bash
npm ci
npm run build:all
NODE_ENV=production npm run start:prod
```

This applies any new migrations on start, then serves the app on `PORT`. Point your host's health check at **`/health/ready`**, which also checks the database. Your host provides HTTPS; the app expects to sit behind it.

### 4. Create the first manager

Sign-up is off in production, so create staff accounts from a terminal that has the production environment. The script asks for the password (at least 12 characters) without showing it:

```bash
npm run user:create -- --email owner@yourcompany.com --name "Pat Owner" --role manager
```

Running it again for the same email updates the name, role and password.

### Deploying to Render

`render.yaml` describes the whole service, so steps 2 and 3 are done for you:

1. Render dashboard > **New > Blueprint**, connect this repo.
2. Fill in the values it asks for: `DATABASE_URL` (step 1) and the S3 settings, or leave S3 blank.
3. Deploy. The first build takes a few minutes; the app is then at `https://<name>.onrender.com`.

The free plan has no shell, so for step 4 run `user:create` on your own machine with the production `DATABASE_URL` and `NODE_ENV=production` set in that terminal. Each push to the branch Render watches (the repo's default branch, unless you change it in the service settings) deploys again.

### Never in production

- `npm run db:seed`: it refuses when `NODE_ENV=production`, because seed users share a public password.
- `npm run db:reset`: it refuses too. It would drop every table.

### Try a production build on your machine

```bash
npm run build:all
NODE_ENV=production PORT=3001 COOKIE_SECURE=false npm start
```

Then open http://localhost:3001. `COOKIE_SECURE=false` is only for plain `http://` on your own machine. Leave it unset on a real host.

## Reference

### Scripts

| Script                                    | Purpose                                                     |
| ----------------------------------------- | ----------------------------------------------------------- |
| `npm run dev`                             | Start API with hot reload                                   |
| `npm run build` / `npm start`             | Compile the API to `dist/` and run it                       |
| `npm run build:all`                       | Build the API and the frontend for production               |
| `npm run start:prod`                      | Apply new migrations, then start the built server           |
| `npm run user:create -- --email …`        | Create or update a staff account (see Production)           |
| `npm test`                                | Run tests (uses `TEST_DATABASE_URL`)                        |
| `npm run lint` / `npm run lint:fix`       | ESLint                                                      |
| `npm run format` / `npm run format:check` | Prettier                                                    |
| `npm run typecheck`                       | `tsc --noEmit`                                              |
| `npm run db:migrate`                      | Apply new migrations (run after every pull)                 |
| `npm run db:seed`                         | Insert all seed data (safe to run twice; not in production) |
| `npm run db:reset`                        | Wipe schema, migrate, seed (**deletes data, local only**)   |
| `npm run s3:check`                        | Test the real S3 bucket end to end (needs AWS keys)         |

### Docker

Local Docker runs Postgres for the test database (`crm_test`), plus an optional private `crm` sandbox, and Valkey for rate limiting.

```bash
docker compose up -d       # start Postgres and Valkey in the background
docker compose down        # stop them (data is kept)
docker compose down -v     # stop them and delete all data, including crm_test and Valkey counters
```

After `down -v`, run `docker compose up -d` and `npm run db:reset` to start fresh.

### Project layout

```
src/
  app.ts              Express app factory (middleware, routes)
  server.ts           Entry point
  config.ts           Validated env config (zod)
  db/                 pool, migrate runner, seed, migrations/*.sql, seeds/*.sql
  lib/                Valkey connection, S3 helpers, HTTP helpers, trade list
  middleware/         auth (requireAuth, requireRole), error handling, rate limiting
  modules/<name>/     routes + service + schema per resource
tests/                vitest + supertest (runs against crm_test)
.github/workflows/    CI
```

### Auth API

Cookie-based sessions stored in Postgres (`session` table). Roles: `customer` (every signup), `associate`, `technician` (field crew) and `manager`. Customers can sign in but get 403 from every CRM route; a manager promotes them on the **Team** page (`/team`).

| Method | Path                  | Who     | Notes                                                                           |
| ------ | --------------------- | ------- | ------------------------------------------------------------------------------- |
| GET    | `/api/users`          | manager | Everyone, without password hashes                                               |
| PATCH  | `/api/users/:id/role` | manager | `{ role: 'customer' \| 'associate' \| 'technician' }`; not managers or yourself |

A role change is written into that user's open sessions, so it applies on their next request. Managers are only made with `npm run user:create -- --role manager`.

| Method | Path               | Body                        | Result                                      |
| ------ | ------------------ | --------------------------- | ------------------------------------------- |
| POST   | `/api/auth/signup` | `{ email, password, name }` | 201 `{ user }`, logs in; 409 if email taken |
| POST   | `/api/auth/login`  | `{ email, password }`       | 200 `{ user }`; 401 on bad credentials      |
| POST   | `/api/auth/logout` | -                           | 204, session destroyed                      |
| GET    | `/api/auth/me`     | -                           | 200 `{ user }`; 401 if not logged in        |
| GET    | `/health`          | -                           | 200 `{ status: "ok" }`                      |

### Customers API

Customers are the sales pipeline: each one is a **lead**, then an **opportunity**, then **converted** into an account. The frontend shows them on the **Leads** tab (`/dashboard`). Every route requires a staff login (customers get 403). Any staff member can read customers, but only `associate` and `manager` can create, edit, or delete them (technicians get 403).

| Method | Path                         | Body                | Result                                                 |
| ------ | ---------------------------- | ------------------- | ------------------------------------------------------ |
| GET    | `/api/customers`             | -                   | 200 `{ customers }`, newest first                      |
| GET    | `/api/customers/:id`         | -                   | 200 `{ customer }`; 404                                |
| POST   | `/api/customers`             | customer fields     | 201 `{ customer }`                                     |
| PATCH  | `/api/customers/:id`         | any customer fields | 200 `{ customer }`; 404                                |
| DELETE | `/api/customers/:id`         | -                   | 204; 404                                               |
| POST   | `/api/customers/:id/convert` | -                   | 201 `{ customer, account }`; 409 unless an opportunity |

Customer fields (JSON is `camelCase`):

| Field              | Type / allowed values                                                                                                 | Notes                                                                           |
| ------------------ | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `firstName`        | string                                                                                                                | required                                                                        |
| `lastName`         | string                                                                                                                | required                                                                        |
| `email`            | email                                                                                                                 | email **or** phone is required                                                  |
| `phone`            | string                                                                                                                | email **or** phone is required                                                  |
| `address`          | string                                                                                                                | optional                                                                        |
| `service`          | `hvac` \| `garage_door` \| `painting_interior` \| `painting_exterior` \| `plumbing` \| `flooring` \| `tree` \| `lawn` | default `hvac` (list in `src/lib/trades.ts`)                                    |
| `status`           | `lead` \| `opportunity`                                                                                               | default `lead`; `converted` is set only by `/convert` and can't be changed back |
| `preferredContact` | `text` \| `call` \| `email`                                                                                           | default `text`                                                                  |
| `followUpDate`     | `YYYY-MM-DD`                                                                                                          | optional                                                                        |
| `notes`            | string                                                                                                                | optional                                                                        |

Empty strings in optional fields are saved as `null`, so a form can clear a field by sending `""`.

Responses also include `accountId` and `convertedAt`. Converting creates an account named after the customer with a one-year term starting today, a contact with their details, and a subscription to the catalog service for their trade (matched by name, e.g. `plumbing` → `Plumbing`).

### Accounts, contacts, services, files and interactions API

These cover the tables from `005_accounts.sql` and `006_interactions.sql`. The frontend uses them on the **Accounts** (`/accounts`, `/accounts/:id`) and **Services** (`/services`) pages. Every route requires a staff login (customers get 403). Any staff member can read. Only `associate` and `manager` can create, edit, or delete, except that technicians can also **log** interactions. Shared helpers are in `src/lib/http.ts`.

| Method | Path                         | Body / query                                                                | Result                                                                                                                |
| ------ | ---------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/accounts`              | -                                                                           | 200 `{ accounts }` with `contactCount` and `services`                                                                 |
| GET    | `/api/accounts/:id`          | -                                                                           | 200 `{ account }`; 404                                                                                                |
| POST   | `/api/accounts`              | `{ name, isBusiness?, address1?, address2?, city?, state?, zipcode? }`      | 201 `{ account }`                                                                                                     |
| PATCH  | `/api/accounts/:id`          | any account fields                                                          | 200 `{ account }`; 404                                                                                                |
| DELETE | `/api/accounts/:id`          | -                                                                           | 204; also deletes its contacts, files, interactions                                                                   |
| POST   | `/api/accounts/:id/renew`    | -                                                                           | 200 `{ account }`; status `renewed`, one more year from the end of the current term (or from today if it has expired) |
| PUT    | `/api/accounts/:id/services` | `{ serviceIds: number[] }`                                                  | 200 `{ account }`; replaces the account's services                                                                    |
| GET    | `/api/contacts`              | `?accountId=` (optional)                                                    | 200 `{ contacts }`                                                                                                    |
| POST   | `/api/contacts`              | `{ accountId, firstName, lastName, emailAddress?, phone?, address fields }` | 201 `{ contact }`; 400 if no such account                                                                             |
| PATCH  | `/api/contacts/:id`          | any contact fields except `accountId`                                       | 200 `{ contact }`; 404                                                                                                |
| DELETE | `/api/contacts/:id`          | -                                                                           | 204; also deletes its interactions                                                                                    |
| GET    | `/api/services`              | -                                                                           | 200 `{ services }` with `accountCount`                                                                                |
| POST   | `/api/services`              | `{ name, price, description? }`                                             | 201 `{ service }`; 409 if the name is taken                                                                           |
| PATCH  | `/api/services/:id`          | any service fields                                                          | 200 `{ service }`; 404; 409                                                                                           |
| DELETE | `/api/services/:id`          | -                                                                           | 204; 409 while accounts still use it                                                                                  |
| GET    | `/api/files`                 | `?accountId=` (required)                                                    | 200 `{ files }`, newest first                                                                                         |
| POST   | `/api/files`                 | `{ accountId, fileName, url, description? }`                                | 201 `{ file }`; `url` must be `http(s)://`                                                                            |
| PATCH  | `/api/files/:id`             | `fileName`, `url`, `description`                                            | 200 `{ file }`; 404                                                                                                   |
| DELETE | `/api/files/:id`             | -                                                                           | 204; 404                                                                                                              |
| GET    | `/api/interactions`          | `?accountId=` **or** `?contactId=`                                          | 200 `{ interactions }`, newest first                                                                                  |
| POST   | `/api/interactions`          | `{ contactId, type, notes? }`                                               | 201 `{ interaction }` (technicians allowed)                                                                           |
| DELETE | `/api/interactions/:id`      | -                                                                           | 204; 404                                                                                                              |

Accounts also have `status` (`new` \| `renewed` \| `expired`, default `new`), `startDate` and `endDate` (`YYYY-MM-DD`). The end date can't be before the start date, and an account is reported as `expired` once its end date has passed.

Interaction `type` is one of `call`, `email`, `text`, `meeting`, `visit`, `note`. Files are links only. Uploading to S3 belongs to the attachments module.

### Jobs API

> 🚧 **Scaffold only.** The routes, roles, and validation are in place, but there's no `jobs` table yet. `GET /api/jobs` returns an empty list, `POST` echoes back the validated body, and the other routes return 501. Real behavior comes with migration `008_jobs.sql`.

A job is one scheduled visit to a customer (the ERD calls it "Services"). Office staff manage all jobs. Technicians will see and update only the jobs assigned to them, and can only change `status` and `notes`.

Fields: `customerId` (required), `serviceType` (any trade from `src/lib/trades.ts`, required), `scheduledAt` (ISO 8601 with time zone, required), `assignedTo` (technician user id), `status` (`scheduled` \| `in_progress` \| `completed` \| `cancelled`, default `scheduled`), `notes`.

## Troubleshooting

| Problem                                                 | Fix                                                                                                                                                                                                     |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `git push` rejected: "protected branch"                 | You committed on `dev` or `main`. Run `git checkout -b feature/<name>` to move your commits onto a new branch, push that, and reset local `dev` with `git checkout dev && git reset --hard origin/dev`. |
| `TypeError: Invalid URL` on startup                     | `DATABASE_URL` is malformed. Usually the password contains `@ # / : ? %`, so URL-encode it, or reset it to letters and numbers only. Also check the line uses `=`, not `:`.                             |
| `self-signed certificate in certificate chain`          | The Supabase URI ends in `sslmode=require`. Change it to `?sslmode=no-verify`.                                                                                                                          |
| `password authentication failed` / timeouts to Supabase | Someone changed the password (get the new URI), or the free project paused (resume it in the dashboard).                                                                                                |
| VS Code says `.env` is read-only                        | `.env.example` is read-only, and `cp` copied that permission. Run `chmod u+w .env`, then reopen the file.                                                                                               |
| `ECONNREFUSED ... 5432`                                 | Postgres isn't running. Start Docker Desktop, then run `docker compose up -d`.                                                                                                                          |
| `docker compose up` says port 5432 is already in use    | Another Postgres is running on your machine. Stop it, or change the left side of `'5432:5432'` in `docker-compose.yml` and the port in your `.env`.                                                     |
| `Valkey error: connect ECONNREFUSED 127.0.0.1:6379`     | Valkey isn't running, so the API is running without rate limiting. Start Docker Desktop, then run `docker compose up -d`. If `npm test` fails in `rateLimit.test.ts`, it's the same cause.              |
| `docker compose up` says port 6379 is already in use    | A local Redis or Valkey is already running. Stop it, or change the left side of `'127.0.0.1:6379:6379'` in `docker-compose.yml` and the port in `REDIS_URL`.                                            |
| `429 Too many requests` while developing                | You hit the rate limit. Reset the counters with `docker compose exec valkey valkey-cli FLUSHDB`.                                                                                                        |
| `Invalid environment configuration`                     | `.env` is missing, or `SESSION_SECRET` is shorter than 16 characters. See [First-time setup](#first-time-setup).                                                                                        |
| `relation "..." does not exist`                         | Your database is missing a migration. Run `npm run db:migrate`, or `npm run db:reset` if that doesn't fix it.                                                                                           |
| CI is red but everything passes locally                 | Run `npm ci` to match CI's clean install, then `npm run format:check`. Click **Details** on the pull request to see the exact failing step.                                                             |
