-- Form outro text (shown after the last question in preview).
-- Intro reuses the existing `description` column; outro is its pair.
-- Both are optional form metadata, edited after creation, never prompted
-- during creation (which asks only for the title).

ALTER TABLE forms ADD COLUMN outro TEXT;
