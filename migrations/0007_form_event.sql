-- Phase 3 UX fix: a form is a sub-object of exactly one event.
-- One event may have multiple forms (multiple rounds); a form may be
-- attached to at most one event. Forms created before this migration
-- stay unattached (event_id NULL) and can be claimed from the event's
-- forms menu. events.form_id remains as the "latest form" pointer.

ALTER TABLE forms ADD COLUMN event_id TEXT REFERENCES events(id);

CREATE INDEX IF NOT EXISTS idx_forms_event ON forms(event_id, created_at DESC);

-- Backfill from the legacy single-form pointer on events.
UPDATE forms
SET event_id = (SELECT id FROM events WHERE events.form_id = forms.id)
WHERE EXISTS (SELECT 1 FROM events WHERE events.form_id = forms.id);
