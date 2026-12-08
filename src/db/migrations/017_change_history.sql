-- 017: change history. One row per change to a lead, account, job, invoice or quote:
-- who did it, when, and each field's old and new value.
--
-- No foreign keys to the changed rows on purpose: the history of a deleted job or account
-- stays. account_id / customer_id say whose history the row belongs in, so an account's
-- page can show its jobs, invoices and quotes too (and its history as a lead).

CREATE TABLE audit_log (
  id          BIGSERIAL PRIMARY KEY,
  entity      TEXT NOT NULL
              CHECK (entity IN ('customer', 'account', 'job', 'invoice', 'quote')),
  entity_id   BIGINT NOT NULL,
  account_id  BIGINT,
  customer_id BIGINT,
  action      TEXT NOT NULL CHECK (action IN ('created', 'updated', 'deleted', 'converted')),
  -- What it was, in words ("HVAC visit on Dec 9"), for created/deleted rows and headings.
  label       TEXT NOT NULL,
  -- { "status": { "from": "sent", "to": "accepted" }, ... } for updates.
  changes     JSONB NOT NULL DEFAULT '{}',
  user_id     BIGINT REFERENCES users (id) ON DELETE SET NULL,
  -- Who, as their name at the time ("Online payment" for Stripe).
  actor       TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX audit_log_account_idx ON audit_log (account_id, created_at DESC)
  WHERE account_id IS NOT NULL;
CREATE INDEX audit_log_customer_idx ON audit_log (customer_id, created_at DESC)
  WHERE customer_id IS NOT NULL;
CREATE INDEX audit_log_entity_idx ON audit_log (entity, entity_id, created_at DESC);

ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
