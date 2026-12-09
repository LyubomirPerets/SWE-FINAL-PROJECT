-- 016: quotes. A priced offer of work, to a lead (before they're a customer) or to an
-- account. Lines hold the prices; total_cents is kept in step with them by the API so the
-- pipeline can be summed without adding up lines.

CREATE TABLE quotes (
  id           BIGSERIAL PRIMARY KEY,
  customer_id  BIGINT REFERENCES customers (id) ON DELETE CASCADE,
  account_id   BIGINT REFERENCES accounts (id) ON DELETE CASCADE,
  service_type TEXT NOT NULL
               CHECK (service_type IN ('hvac', 'garage_door', 'painting_interior',
                                       'painting_exterior', 'plumbing', 'flooring', 'tree',
                                       'lawn')),
  title        TEXT NOT NULL,
  notes        TEXT,
  status       TEXT NOT NULL DEFAULT 'draft'
               CHECK (status IN ('draft', 'sent', 'accepted', 'declined')),
  total_cents  INTEGER NOT NULL DEFAULT 0 CHECK (total_cents >= 0),
  valid_until  DATE,
  sent_at      TIMESTAMPTZ,
  decided_at   TIMESTAMPTZ,
  -- The visit booked from an accepted quote, once there is one.
  job_id       BIGINT REFERENCES jobs (id) ON DELETE SET NULL,
  created_by   BIGINT REFERENCES users (id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- For exactly one of: a lead, or an account.
  CONSTRAINT quotes_one_recipient CHECK ((customer_id IS NULL) <> (account_id IS NULL))
);

CREATE INDEX quotes_customer_idx ON quotes (customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX quotes_account_idx ON quotes (account_id) WHERE account_id IS NOT NULL;
CREATE INDEX quotes_status_idx ON quotes (status);

CREATE TABLE quote_lines (
  id               BIGSERIAL PRIMARY KEY,
  quote_id         BIGINT NOT NULL REFERENCES quotes (id) ON DELETE CASCADE,
  position         INTEGER NOT NULL,
  description      TEXT NOT NULL,
  quantity         NUMERIC(10, 2) NOT NULL CHECK (quantity > 0),
  unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0)
);

CREATE INDEX quote_lines_quote_idx ON quote_lines (quote_id, position);

-- A customer accepting a quote in the portal asks the office to book it, as a request.
ALTER TABLE service_requests ADD COLUMN quote_id BIGINT REFERENCES quotes (id) ON DELETE SET NULL;

ALTER TABLE quotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE quote_lines ENABLE ROW LEVEL SECURITY;
