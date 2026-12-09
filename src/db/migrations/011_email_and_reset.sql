-- 011: email verification and password reset.
--
-- users.email_verified_at: when the user proved they own their email address. A customer's
-- portal shows the accounts whose contacts have that address, so it must be proven first.
-- Existing staff were created by managers or the seed, so they count as verified.

ALTER TABLE users ADD COLUMN email_verified_at TIMESTAMPTZ;
UPDATE users SET email_verified_at = created_at WHERE role <> 'customer';

-- One-time links. Only a hash of the token is stored; using a token deletes it.
CREATE TABLE auth_tokens (
  id         BIGSERIAL PRIMARY KEY,
  user_id    BIGINT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  purpose    TEXT NOT NULL CHECK (purpose IN ('verify_email', 'reset_password')),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX auth_tokens_user_id_idx ON auth_tokens (user_id, purpose);

-- No policies: blocks Supabase's public REST API (see 004_enable_rls.sql).
ALTER TABLE auth_tokens ENABLE ROW LEVEL SECURITY;
