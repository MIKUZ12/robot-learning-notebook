CREATE TABLE members (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT UNIQUE,
  account_id TEXT UNIQUE
);
--> statement-breakpoint
CREATE TABLE entries (
  week TEXT NOT NULL,
  member_id TEXT NOT NULL REFERENCES members(id),
  project_id TEXT NOT NULL,
  progress TEXT NOT NULL,
  blockers TEXT NOT NULL,
  next_steps TEXT NOT NULL,
  done INTEGER,
  total INTEGER,
  revision INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (week, member_id, project_id),
  CHECK ((done IS NULL AND total IS NULL) OR (done IS NOT NULL AND total IS NOT NULL AND done >= 0 AND total > 0 AND done <= total))
);
