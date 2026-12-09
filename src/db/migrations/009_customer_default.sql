-- 009: a user row created without a role is a customer, never staff.
ALTER TABLE users ALTER COLUMN role SET DEFAULT 'customer';
