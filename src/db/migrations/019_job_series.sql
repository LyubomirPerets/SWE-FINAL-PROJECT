-- 019: repeating visits. A series is the rule ("every 2 weeks, Tuesdays at 9:00, with
-- Sam"); its visits are ordinary jobs, booked ~60 days ahead and topped up daily.
-- series_index numbers each visit in the series (0 = the first), so a visit deleted by
-- hand is never booked again: generated_through says how far the series has got.

CREATE TABLE job_series (
  id                BIGSERIAL PRIMARY KEY,
  account_id        BIGINT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  service_type      TEXT NOT NULL
                    CHECK (service_type IN ('hvac', 'garage_door', 'painting_interior',
                                            'painting_exterior', 'plumbing', 'flooring',
                                            'tree', 'lawn')),
  assigned_to       BIGINT REFERENCES users (id) ON DELETE SET NULL,
  frequency         TEXT NOT NULL CHECK (frequency IN ('weekly', 'biweekly', 'monthly', 'yearly')),
  -- The first visit; the rest keep its local time of day.
  starts_at         TIMESTAMPTZ NOT NULL,
  -- Last day a visit may fall on (business time); null = until stopped.
  ends_on           DATE,
  notes             TEXT,
  generated_through INTEGER NOT NULL DEFAULT -1,
  stopped_at        TIMESTAMPTZ,
  created_by        BIGINT REFERENCES users (id) ON DELETE SET NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX job_series_account_idx ON job_series (account_id);

ALTER TABLE jobs ADD COLUMN series_id BIGINT REFERENCES job_series (id) ON DELETE SET NULL;
ALTER TABLE jobs ADD COLUMN series_index INTEGER;
CREATE UNIQUE INDEX jobs_series_visit_idx ON jobs (series_id, series_index)
  WHERE series_id IS NOT NULL;

ALTER TABLE job_series ENABLE ROW LEVEL SECURITY;
