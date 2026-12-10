-- Phase 0 schema (PLAN §3, §4, §19). Later phases add organizations, events,
-- forms, applications, payments, etc. — see PLAN.md, do not shoehorn them here.

-- Person-centric identity: one internal user, many linked platform accounts.
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Linked messaging accounts (Telegram now, Bale later) keyed by platform UID.
CREATE TABLE IF NOT EXISTS platform_accounts (
  user_id TEXT NOT NULL REFERENCES users(id),
  platform TEXT NOT NULL,               -- 'telegram' | 'bale'
  platform_user_id TEXT NOT NULL,       -- platform UID as text
  username TEXT,
  first_name TEXT,
  last_name TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (platform, platform_user_id),
  UNIQUE (user_id, platform)           -- one account per platform per person (relink overwrites)
);

-- The 14 reusable profile fields (PLAN §3). Only these are saved to the
-- profile; all other form answers stay attached to their application.
CREATE TABLE IF NOT EXISTS profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  first_name TEXT,
  last_name TEXT,
  gender TEXT,
  education_level TEXT,
  field_of_study TEXT,
  entry_year TEXT,
  phone_number TEXT,
  student_number TEXT,
  national_id TEXT,
  father_name TEXT,
  date_of_birth TEXT,
  dormitory_residency TEXT,           -- 'dorm' | 'non-dorm' | NULL
  medical_info TEXT,
  bank_card_number TEXT,              -- for refunds only; restricted access (PLAN §9.2)
  updated_at TEXT NOT NULL
);

-- Webhook idempotency (PLAN §19): ignore duplicate updates by (platform, update_id).
CREATE TABLE IF NOT EXISTS processed_updates (
  platform TEXT NOT NULL,
  update_id INTEGER NOT NULL,
  received_at TEXT NOT NULL,
  PRIMARY KEY (platform, update_id)
);

-- Persisted wizard/flow state (PLAN §5.2): survives /start and interruptions so
-- an unfinished interaction can be resumed or abandoned without losing answers.
CREATE TABLE IF NOT EXISTS flow_sessions (
  user_id TEXT NOT NULL REFERENCES users(id),
  platform TEXT NOT NULL,
  -- JSON: { flow: string, step: string, context: object }
  state_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, platform)
);
