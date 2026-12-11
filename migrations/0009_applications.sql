-- Phase 4 foundations (PLAN §7–§10, §14, §16.6, §17, §18, §12):
-- applications with draft/resume, review queue, capacity + waitlist,
-- eligibility criteria, payments/refunds, attendance, comm prefs,
-- announcements, feedback, rep applications, scheduled messages.
-- One application per (event, person), enforced by UNIQUE (§8.3).

CREATE TABLE IF NOT EXISTS applications (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id),
  form_id TEXT NOT NULL REFERENCES forms(id),
  form_version_id TEXT NOT NULL REFERENCES form_versions(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'in_progress'
    CHECK (status IN ('in_progress','submitted','under_review','approved','rejected','waitlisted','confirmed','withdrawn','cancelled')),
  is_priority INTEGER NOT NULL DEFAULT 0,
  meeting_sessions_json TEXT,  -- recurring per-session picks (session indexes), §6.3
  answers_json TEXT NOT NULL DEFAULT '{}',
  submitted_at TEXT,
  decided_at TEXT,
  decided_by_user_id TEXT,
  decision_note TEXT,
  last_activity_at TEXT NOT NULL,
  abandonment_reminder_sent_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(event_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_applications_event_status
  ON applications(event_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_applications_user
  ON applications(user_id, created_at DESC);

-- File answers (§5.1): Telegram/Bale file_id per platform; bytes stay on the
-- platform, the bot only re-sends by id.
CREATE TABLE IF NOT EXISTS application_files (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES applications(id),
  stable_key TEXT NOT NULL,
  telegram_file_id TEXT,
  bale_file_id TEXT,
  file_name TEXT,
  mime_type TEXT,
  file_size INTEGER,
  created_at TEXT NOT NULL
);

-- §7: hard filters + priorities over profile fields.
CREATE TABLE IF NOT EXISTS event_criteria (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id),
  profile_field_key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('hard','priority')),
  values_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_event_criteria_event ON event_criteria(event_id);

-- §7: per-event communication / payment / refund configuration (set after
-- core setup, §12). Defaults mirror PLAN: outcome notices are asked,
-- routine reminders are asked, no refund rule until configured.
CREATE TABLE IF NOT EXISTS events_comm_config (
  event_id TEXT PRIMARY KEY REFERENCES events(id),
  outcome_notices TEXT NOT NULL DEFAULT 'ask' CHECK (outcome_notices IN ('auto','ask')),
  reminders TEXT NOT NULL DEFAULT 'ask' CHECK (reminders IN ('auto','ask','off')),
  refund_rule TEXT NOT NULL DEFAULT 'none' CHECK (refund_rule IN ('none','always','min_participants')),
  refund_threshold INTEGER,
  payment_amount_text TEXT,
  payment_destination TEXT,
  payment_instructions TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- §9: manual payment verification. One row per application.
CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES applications(id),
  state TEXT NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending','receipt_submitted','verified','rejected')),
  receipt_telegram_file_id TEXT,
  receipt_bale_file_id TEXT,
  transaction_ref TEXT,
  verification_note TEXT,
  verified_by_user_id TEXT,
  verified_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(application_id)
);

-- §9.2: refund processing (consequence of cancellation only).
CREATE TABLE IF NOT EXISTS refunds (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES applications(id),
  state TEXT NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending','processing','completed')),
  bank_card_number TEXT,
  processed_by_user_id TEXT,
  processed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(application_id)
);

-- §18: organizer marks attendance manually.
CREATE TABLE IF NOT EXISTS attendance (
  application_id TEXT PRIMARY KEY REFERENCES applications(id),
  state TEXT NOT NULL CHECK (state IN ('attended','absent')),
  marked_by_user_id TEXT NOT NULL,
  marked_at TEXT NOT NULL
);

-- §12.1/§12.4: creator campaigns to a status segment (deduplicated users).
CREATE TABLE IF NOT EXISTS announcements (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id),
  segment TEXT NOT NULL,
  text TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_announcements_event ON announcements(event_id, created_at DESC);

-- §14: post-event feedback (experience rating + free text).
CREATE TABLE IF NOT EXISTS feedback (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES applications(id),
  experience INTEGER,
  organization TEXT,
  suggestions TEXT,
  would_repeat INTEGER,
  created_at TEXT NOT NULL,
  UNIQUE(application_id)
);

-- §16.2: applications to represent an organization (admin/representative).
CREATE TABLE IF NOT EXISTS rep_applications (
  id TEXT PRIMARY KEY,
  requester_user_id TEXT NOT NULL REFERENCES users(id),
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  target_role TEXT NOT NULL CHECK (target_role IN ('admin','representative')),
  claimed_position TEXT,
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  decided_by_user_id TEXT,
  decided_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rep_applications_org_status
  ON rep_applications(organization_id, status);
CREATE INDEX IF NOT EXISTS idx_rep_applications_requester
  ON rep_applications(requester_user_id, status);

-- §12.3/§12.2: explicit due_at for the scheduled-job dispatcher.
CREATE TABLE IF NOT EXISTS scheduled_messages (
  message_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  platform TEXT NOT NULL,
  chat_id TEXT NOT NULL,
  kind TEXT NOT NULL,               -- 'abandonment' | 'event_reminder' | 'feedback'
  event_id TEXT,
  application_id TEXT,
  due_at TEXT NOT NULL,
  sent_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_scheduled_messages_due
  ON scheduled_messages(due_at) WHERE sent_at IS NULL;
