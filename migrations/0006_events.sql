-- Phase 3 foundation (PLAN §6, §16): events, tags, organizations and
-- publication approval. No UI yet — this is storage + core rules only,
-- mirroring the Phase 2 foundation commit (68c3bc8) for forms.

CREATE TABLE IF NOT EXISTS organizations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Formal organizational authority (§16): admin or representative per org.
-- Never grants operational access to someone else's event.
CREATE TABLE IF NOT EXISTS organization_members (
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  role TEXT NOT NULL CHECK (role IN ('admin', 'representative')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (organization_id, user_id)
);

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  creator_user_id TEXT NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  description TEXT,
  location TEXT,
  support_contact TEXT,
  form_id TEXT REFERENCES forms(id),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived', 'cancelled')),
  is_hidden INTEGER NOT NULL DEFAULT 0,
  hidden_reason TEXT,
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  registration_opens_at TEXT,
  registration_closes_at TEXT,
  duration_pattern TEXT NOT NULL DEFAULT 'one_day' CHECK (duration_pattern IN ('one_day', 'multi_day', 'recurring')),
  duration_config_json TEXT,
  capacity_mode TEXT NOT NULL DEFAULT 'unlimited' CHECK (capacity_mode IN ('unlimited', 'fixed')),
  capacity INTEGER,
  payment_placement TEXT NOT NULL DEFAULT 'none' CHECK (payment_placement IN ('none', 'before_review', 'after_acceptance')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_events_creator ON events(creator_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_events_status_start ON events(status, starts_at);

-- Association identifies whose name an event is presented under; it is NOT
-- approval and does NOT transfer ownership (§4, §16.3).
CREATE TABLE IF NOT EXISTS event_organizations (
  event_id TEXT NOT NULL REFERENCES events(id),
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending', 'approved', 'rejected')),
  decided_by_user_id TEXT REFERENCES users(id),
  decided_at TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (event_id, organization_id)
);

-- Tags describe content; they are a separate concept from organizations
-- (§6.2). Anyone can use any tag.
CREATE TABLE IF NOT EXISTS tags (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS event_tags (
  event_id TEXT NOT NULL REFERENCES events(id),
  tag_id TEXT NOT NULL REFERENCES tags(id),
  PRIMARY KEY (event_id, tag_id)
);

CREATE TABLE IF NOT EXISTS event_faqs (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id),
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

-- Append-only audit history for consequential admin actions (§16.5).
CREATE TABLE IF NOT EXISTS admin_actions (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT NOT NULL REFERENCES users(id),
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  details_json TEXT,
  created_at TEXT NOT NULL
);
