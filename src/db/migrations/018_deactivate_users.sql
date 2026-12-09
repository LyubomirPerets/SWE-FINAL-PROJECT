-- 018: removing people from the team. A removed user keeps their row, so the jobs they
-- did, the invoices and quotes they wrote and the history of what they changed still show
-- their name; they just can't sign in, and they're left out of lists and pickers.
ALTER TABLE users ADD COLUMN deactivated_at TIMESTAMPTZ;
