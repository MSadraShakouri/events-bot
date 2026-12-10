-- Phase 1 (PLAN §3): one-time account-linking codes for relink/recovery.
-- A code is generated from the already-linked account, then entered from a
-- new account (/link CODE) to bind that new platform UID to the same person.
-- Only the SHA-256 hash is stored; the plain code is shown once.
CREATE TABLE IF NOT EXISTS link_codes (
  code_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_link_codes_user ON link_codes(user_id);
