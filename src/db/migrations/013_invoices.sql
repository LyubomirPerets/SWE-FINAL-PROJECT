-- 013: invoices for jobs, paid online through Stripe Checkout (test mode).
-- One live invoice per job: voiding one frees the job for a corrected invoice.
-- Amounts are whole cents, as Stripe expects.

CREATE TABLE invoices (
  id                BIGSERIAL PRIMARY KEY,
  job_id            BIGINT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
  amount_cents      INTEGER NOT NULL CHECK (amount_cents >= 50),
  description       TEXT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paid', 'void')),
  -- The Stripe Checkout Session of the latest payment attempt, and the payment once paid.
  stripe_session_id TEXT,
  stripe_payment_id TEXT,
  paid_at           TIMESTAMPTZ,
  created_by        BIGINT REFERENCES users (id) ON DELETE SET NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX invoices_one_per_job ON invoices (job_id) WHERE status <> 'void';
CREATE INDEX invoices_status_idx ON invoices (status);

-- No policies: blocks Supabase's public REST API (see 004_enable_rls.sql).
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
