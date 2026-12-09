-- 020: companies. Each business that buys Lyra gets its own workspace, and nobody sees
-- another company's leads, accounts, jobs or people.
--
-- How the separation is enforced: during a signed-in request the app switches its
-- database connection to the `lyra_app` role and sets `app.company_id` (src/db/pool.ts).
-- lyra_app can't bypass Row Level Security, and the policies below only show it rows
-- of that company. A query that forgets to filter still can't reach another company.
-- Outside a signed-in request (sign-in, Stripe's webhook, the daily reminders run,
-- scripts, migrations) the connection stays the table owner and sees everything.
--
-- New rows get the current company by default, so INSERTs need no change. Scripts that
-- run outside a request (seeds) land in company 1, the demo business.
--
-- A new table that holds company data needs: company_id with the same default, the
-- `tenant` policy, and the composite foreign keys (see the bottom of this file).

CREATE TABLE companies (
  id                         BIGSERIAL PRIMARY KEY,
  name                       TEXT NOT NULL,
  plan                       TEXT NOT NULL DEFAULT 'demo'
                             CHECK (plan IN ('demo', 'starter', 'team', 'business')),
  -- Stripe's subscription status; the demo company is always 'active'.
  subscription_status        TEXT NOT NULL DEFAULT 'active'
                             CHECK (subscription_status IN ('trialing', 'active', 'past_due',
                               'canceled', 'unpaid', 'incomplete', 'incomplete_expired',
                               'paused')),
  stripe_customer_id         TEXT,
  stripe_subscription_id     TEXT UNIQUE,
  stripe_checkout_session_id TEXT UNIQUE,
  trial_ends_at              TIMESTAMPTZ,
  current_period_end         TIMESTAMPTZ,
  cancel_at_period_end       BOOLEAN NOT NULL DEFAULT false,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE companies ENABLE ROW LEVEL SECURITY;

-- Everything that exists today belongs to the demo business.
INSERT INTO companies (id, name, plan) VALUES (1, 'Lyra Demo Co.', 'demo');
SELECT setval(pg_get_serial_sequence('companies', 'id'), 1);

-- The company of the current request, or NULL outside one.
CREATE FUNCTION app_company() RETURNS BIGINT
  LANGUAGE sql STABLE
  AS $$ SELECT NULLIF(current_setting('app.company_id', true), '')::bigint $$;

-- The role the app uses during signed-in requests. NOLOGIN: nobody connects as it.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lyra_app') THEN
    CREATE ROLE lyra_app NOLOGIN NOBYPASSRLS;
  END IF;
END
$$;
GRANT lyra_app TO CURRENT_USER;
GRANT USAGE ON SCHEMA public TO lyra_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO lyra_app;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO lyra_app;
GRANT EXECUTE ON FUNCTION app_company() TO lyra_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO lyra_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO lyra_app;

-- Sign-in bookkeeping isn't company data: lyra_app may use all of it. These policies
-- are for lyra_app only, so Supabase's anon and authenticated roles still see nothing.
CREATE POLICY app_all ON "session" TO lyra_app USING (true) WITH CHECK (true);
CREATE POLICY app_all ON auth_tokens TO lyra_app USING (true) WITH CHECK (true);
-- A company sees its own row.
CREATE POLICY tenant ON companies TO lyra_app
  USING (id = app_company()) WITH CHECK (id = app_company());

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['users', 'customers', 'accounts', 'contacts', 'files', 'services',
    'account_services', 'interaction_log', 'jobs', 'job_series', 'service_requests',
    'invoices', 'quotes', 'quote_lines', 'audit_log']
  LOOP
    EXECUTE format(
      'ALTER TABLE %I ADD COLUMN company_id BIGINT NOT NULL
         DEFAULT COALESCE(app_company(), 1) REFERENCES companies (id) ON DELETE CASCADE', t);
    EXECUTE format('CREATE INDEX %I ON %I (company_id)', t || '_company_idx', t);
    -- Lets other tables point at (company_id, id), below.
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I UNIQUE (company_id, id)',
      t, t || '_company_id_key');
    EXECUTE format(
      'CREATE POLICY tenant ON %I TO lyra_app
         USING (company_id = app_company()) WITH CHECK (company_id = app_company())', t);
  END LOOP;
END
$$;

-- Service names are unique within a company, not across Lyra.
ALTER TABLE services DROP CONSTRAINT services_name_key;
ALTER TABLE services ADD CONSTRAINT services_name_key UNIQUE (company_id, name);

-- Foreign keys don't see RLS, so without these a request could point a row at another
-- company's account, contact or technician by guessing its id. Each reference between
-- company tables gets a second key on (company_id, column) that must match the target's
-- company. The original key still does the ON DELETE work; this one only checks.
DO $$
DECLARE
  fk RECORD;
BEGIN
  FOR fk IN
    SELECT c.conrelid::regclass::text AS child, a.attname AS col,
           c.confrelid::regclass::text AS parent
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
     WHERE c.contype = 'f'
       AND cardinality(c.conkey) = 1
       AND c.confrelid::regclass::text <> 'companies'
       AND c.conrelid::regclass::text IN (SELECT tablename FROM pg_tables
                                           WHERE schemaname = 'public')
       AND EXISTS (SELECT 1 FROM pg_attribute p
                    WHERE p.attrelid = c.confrelid AND p.attname = 'company_id')
       AND EXISTS (SELECT 1 FROM pg_attribute p
                    WHERE p.attrelid = c.conrelid AND p.attname = 'company_id')
       -- People are referenced as authors (created_by, requested_by, user_id): always the
       -- signed-in user. Only an assigned technician is picked by id.
       AND (c.confrelid::regclass::text <> 'users' OR a.attname = 'assigned_to')
  LOOP
    EXECUTE format(
      'ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (company_id, %I) REFERENCES %I (company_id, id)',
      fk.child, left(fk.child || '_' || fk.col || '_same_company', 63), fk.col, fk.parent);
  END LOOP;
END
$$;
