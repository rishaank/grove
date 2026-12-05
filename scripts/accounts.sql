CREATE TABLE IF NOT EXISTS grove_accounts (
  id uuid PRIMARY KEY,
  username text UNIQUE NOT NULL,
  password_hash text NOT NULL,
  recovery_hash text NOT NULL,
  experience text NOT NULL CHECK (experience IN ('beginner', 'familiar', 'experienced')),
  records jsonb NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS grove_sessions (
  token_hash text PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES grove_accounts(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS grove_sessions_account ON grove_sessions (account_id, expires_at);

CREATE TABLE IF NOT EXISTS grove_account_attempts (
  scope text NOT NULL,
  bucket bigint NOT NULL,
  attempts integer NOT NULL,
  PRIMARY KEY (scope, bucket)
);
CREATE INDEX IF NOT EXISTS grove_account_attempts_bucket ON grove_account_attempts (bucket);
