CREATE TABLE deleted_entries (
  id TEXT PRIMARY KEY NOT NULL,
  week TEXT NOT NULL,
  project_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  progress TEXT NOT NULL,
  blockers TEXT NOT NULL,
  next_steps TEXT NOT NULL,
  done INTEGER,
  total INTEGER,
  tasks_json TEXT,
  revision INTEGER NOT NULL,
  deleted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE INDEX deleted_entries_week_member_project
  ON deleted_entries (week, member_id, project_id, revision);
