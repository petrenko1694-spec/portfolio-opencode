ALTER TABLE word_patterns
  ADD COLUMN box_level integer NOT NULL DEFAULT 1 CHECK (box_level BETWEEN 1 AND 5),
  ADD COLUMN next_review_at timestamptz;

UPDATE word_patterns
SET next_review_at = created_at;

ALTER TABLE word_patterns
  ALTER COLUMN next_review_at SET NOT NULL;
