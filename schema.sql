CREATE TABLE IF NOT EXISTS workspace_state (
  id TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
