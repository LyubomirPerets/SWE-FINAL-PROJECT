-- 014: when a job's reminder went out, so each visit gets one reminder.
ALTER TABLE jobs ADD COLUMN reminder_sent_at TIMESTAMPTZ;
CREATE INDEX jobs_reminder_due_idx ON jobs (scheduled_at) WHERE reminder_sent_at IS NULL;
