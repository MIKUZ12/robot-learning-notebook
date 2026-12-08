CREATE TABLE project_stars (
  project_id TEXT PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE project_todos (
  id TEXT PRIMARY KEY NOT NULL,
  project_id TEXT NOT NULL,
  text TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 200),
  done INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE INDEX project_todos_by_project ON project_todos (project_id, created_at);
