-- 010: jobs. One scheduled visit to do work for an account (a converted customer).
-- Office staff schedule and assign jobs; technicians see and update the ones assigned to them.

CREATE TABLE jobs (
  id           BIGSERIAL PRIMARY KEY,
  -- Deleting an account deletes its jobs, like its contacts and files.
  account_id   BIGINT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  -- A trade key from src/lib/trades.ts, the same list customers.service uses.
  service_type TEXT NOT NULL
               CHECK (service_type IN ('hvac', 'garage_door', 'painting_interior',
                                       'painting_exterior', 'plumbing', 'flooring', 'tree',
                                       'lawn')),
  scheduled_at TIMESTAMPTZ NOT NULL,
  -- The technician doing the work. Unassigned until the office picks someone, and back to
  -- unassigned if that user is deleted.
  assigned_to  BIGINT REFERENCES users (id) ON DELETE SET NULL,
  status       TEXT NOT NULL DEFAULT 'scheduled'
               CHECK (status IN ('scheduled', 'in_progress', 'completed', 'cancelled')),
  notes        TEXT,
  created_by   BIGINT REFERENCES users (id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX jobs_scheduled_at_idx ON jobs (scheduled_at);
CREATE INDEX jobs_account_id_idx ON jobs (account_id, scheduled_at);
CREATE INDEX jobs_assigned_to_idx ON jobs (assigned_to, scheduled_at);

-- No policies: blocks Supabase's public REST API (see 004_enable_rls.sql).
ALTER TABLE jobs ENABLE ROW LEVEL SECURITY;
