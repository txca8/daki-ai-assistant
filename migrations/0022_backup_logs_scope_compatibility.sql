-- Ensure backup history is isolated by system scope on both fresh and legacy databases.
CREATE TABLE IF NOT EXISTS system_backup_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  system_scope TEXT NOT NULL DEFAULT 'bot' CHECK(system_scope IN ('business','bot')),
  backup_type TEXT NOT NULL,
  status TEXT NOT NULL,
  details TEXT DEFAULT '',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
