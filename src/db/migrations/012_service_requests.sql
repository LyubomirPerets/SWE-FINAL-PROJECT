-- 012: service requests from the customer portal.
-- A customer whose account is linked (a contact has their confirmed email) asks for work.
-- The office schedules it as a job or declines it. Customers without an account get a
-- lead in the sales pipeline instead (customers table), so no request row.

CREATE TABLE service_requests (
  id             BIGSERIAL PRIMARY KEY,
  account_id     BIGINT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  -- The customer who asked. Kept if their login is deleted, as a record of the request.
  requested_by   BIGINT REFERENCES users (id) ON DELETE SET NULL,
  service_type   TEXT NOT NULL
                 CHECK (service_type IN ('hvac', 'garage_door', 'painting_interior',
                                         'painting_exterior', 'plumbing', 'flooring', 'tree',
                                         'lawn')),
  preferred_date DATE,
  details        TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'open'
                 CHECK (status IN ('open', 'scheduled', 'declined', 'cancelled')),
  -- The job it became, once scheduled.
  job_id         BIGINT REFERENCES jobs (id) ON DELETE SET NULL,
  -- Why the office declined, shown to the customer.
  response       TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX service_requests_status_idx ON service_requests (status, created_at);
CREATE INDEX service_requests_account_id_idx ON service_requests (account_id, created_at DESC);

-- No policies: blocks Supabase's public REST API (see 004_enable_rls.sql).
ALTER TABLE service_requests ENABLE ROW LEVEL SECURITY;
