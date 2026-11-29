-- Business profile settings and backup logs receive explicit scope.
CREATE TABLE IF NOT EXISTS system_profile_settings (
  system_scope TEXT NOT NULL CHECK(system_scope IN ('bot','business')),
  setting_key TEXT NOT NULL,
  setting_value TEXT NOT NULL,
  updated_by TEXT,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(system_scope,setting_key)
);
-- Existing profile settings belong to the Bot only; do not copy them to Business.
INSERT OR IGNORE INTO system_profile_settings(system_scope,setting_key,setting_value,updated_by,updated_at)
SELECT 'bot',setting_key,setting_value,updated_by,COALESCE(updated_at,CURRENT_TIMESTAMP) FROM bot_profile_settings;
CREATE TABLE IF NOT EXISTS system_backup_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  system_scope TEXT NOT NULL CHECK(system_scope IN ('bot','business')),
  backup_type TEXT NOT NULL,
  status TEXT NOT NULL,
  details TEXT DEFAULT '',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
-- Historical backup log rows remain associated with Bot.
INSERT INTO system_backup_logs(system_scope,backup_type,status,details,created_at)
SELECT 'bot',backup_type,status,COALESCE(details,''),COALESCE(created_at,CURRENT_TIMESTAMP) FROM backup_logs;
