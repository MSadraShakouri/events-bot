-- Phase 3 gaps (PLAN §15, §16.1, §16.6): event co-organizers.
-- FAQs (§15) and organization members (§16.1) already have tables
-- (0006: event_faqs, organization_members) — this migration only adds
-- the missing co-organizer roster. Co-organizers get full operational
-- access to one event except cancelling/deleting it (§16.6, §8.4);
-- that rule is enforced in src/db/events.ts + src/core/events.ts.

CREATE TABLE IF NOT EXISTS event_co_organizers (
  event_id TEXT NOT NULL REFERENCES events(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  added_by_user_id TEXT NOT NULL REFERENCES users(id),  -- the creator (§16.6)
  created_at TEXT NOT NULL,
  PRIMARY KEY (event_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_event_co_organizers_user
  ON event_co_organizers(user_id, created_at DESC);
