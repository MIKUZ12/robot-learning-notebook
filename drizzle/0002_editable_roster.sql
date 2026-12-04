ALTER TABLE members ADD COLUMN active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1));
--> statement-breakpoint
ALTER TABLE members ADD COLUMN roster_revision INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  roster_revision INTEGER NOT NULL DEFAULT 0
);
