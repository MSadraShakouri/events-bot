-- Phase 2 foundation (PLAN §5): versioned registration forms.
-- A form is an owner-created, private-by-default object. Each edit creates a
-- new immutable version; submitted applications will reference the exact
-- versionId they used. Form fields are stored both in the version JSON (the
-- portable definition) and as queryable rows (for preview/answers later).

CREATE TABLE IF NOT EXISTS forms (
  id TEXT PRIMARY KEY,
  creator_user_id TEXT NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  current_version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_forms_creator ON forms(creator_user_id, created_at);

CREATE TABLE IF NOT EXISTS form_versions (
  id TEXT PRIMARY KEY,
  form_id TEXT NOT NULL REFERENCES forms(id),
  version_number INTEGER NOT NULL,
  definition_json TEXT NOT NULL,
  is_current INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE (form_id, version_number)
);

-- Exactly one current version per form.
CREATE UNIQUE INDEX IF NOT EXISTS idx_form_versions_current
  ON form_versions(form_id)
  WHERE is_current = 1;

CREATE INDEX IF NOT EXISTS idx_form_versions_form ON form_versions(form_id, version_number);

CREATE TABLE IF NOT EXISTS form_fields (
  id TEXT PRIMARY KEY,
  form_version_id TEXT NOT NULL REFERENCES form_versions(id),
  stable_key TEXT NOT NULL,
  label TEXT NOT NULL,
  field_type TEXT NOT NULL,
  required INTEGER NOT NULL DEFAULT 0,
  options_json TEXT,
  condition_json TEXT,
  profile_field_key TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  UNIQUE (form_version_id, stable_key)
);

CREATE INDEX IF NOT EXISTS idx_form_fields_version ON form_fields(form_version_id, sort_order);
