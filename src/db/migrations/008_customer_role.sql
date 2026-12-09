-- 008: everyone who signs up is a customer until a manager promotes them.
-- Postgres 12+ allows ADD VALUE inside a transaction as long as the new value
-- isn't used in that same transaction, so the default changes in 009.
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'customer';
