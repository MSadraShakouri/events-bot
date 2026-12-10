-- Phase 2: two-way Telegram <-> Bale linking + owner-mediated recovery tickets.
-- link_codes gains the generating platform: a code only works on the OTHER
-- platform (cross-platform linking). Same-platform swaps move to tickets.
ALTER TABLE link_codes ADD COLUMN platform TEXT NOT NULL DEFAULT 'telegram';

CREATE TABLE IF NOT EXISTS support_tickets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),   -- requester = the NEW (placeholder) person
  platform TEXT NOT NULL,                        -- platform of the move
  old_identifier TEXT NOT NULL,                  -- claimed old username (no @) or numeric uid
  reason TEXT NOT NULL,
  chat_id TEXT NOT NULL,                         -- where to report the outcome
  new_username TEXT,
  new_first_name TEXT,
  status TEXT NOT NULL DEFAULT 'pending',        -- pending | approved | rejected
  created_at TEXT NOT NULL,
  resolved_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_tickets_status ON support_tickets(status);
