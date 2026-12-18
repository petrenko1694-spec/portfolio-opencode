CREATE TABLE word_patterns (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  word text NOT NULL UNIQUE,
  clue_note text,
  tag text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE solve_attempts (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  attempt_id text NOT NULL UNIQUE,
  pattern_id integer NOT NULL REFERENCES word_patterns (id) ON DELETE CASCADE,
  solved boolean NOT NULL,
  solve_time_ms integer NOT NULL,
  mode text NOT NULL,
  prompt text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX solve_attempts_pattern_id_idx ON solve_attempts (pattern_id);

CREATE TABLE app_meta (
  key text PRIMARY KEY
);
