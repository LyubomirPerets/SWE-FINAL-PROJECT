-- 015: what the insights page needs. Lost leads (so a win rate can be worked out), and
-- when each job actually started and finished (for completion times).

ALTER TABLE customers DROP CONSTRAINT customers_status_check;
ALTER TABLE customers ADD CONSTRAINT customers_status_check
  CHECK (status IN ('lead', 'opportunity', 'converted', 'lost'));
ALTER TABLE customers ADD COLUMN lost_at TIMESTAMPTZ;

ALTER TABLE jobs
  ADD COLUMN started_at   TIMESTAMPTZ,
  ADD COLUMN completed_at TIMESTAMPTZ;

-- Jobs finished before this migration: the last update is the best guess at when.
UPDATE jobs SET completed_at = updated_at WHERE status = 'completed';

-- The insights queries group by these dates.
CREATE INDEX jobs_completed_at_idx ON jobs (completed_at) WHERE completed_at IS NOT NULL;
CREATE INDEX invoices_paid_at_idx ON invoices (paid_at) WHERE paid_at IS NOT NULL;
CREATE INDEX customers_status_idx ON customers (status);
