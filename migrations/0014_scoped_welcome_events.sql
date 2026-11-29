CREATE TABLE IF NOT EXISTS system_welcome_events (
  system_scope TEXT NOT NULL CHECK(system_scope IN ('bot','business')),
  user_id TEXT NOT NULL,
  chat_id TEXT NOT NULL,
  connection_id TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(system_scope,user_id,chat_id,connection_id)
);
-- Existing welcome records are Bot-owned legacy records. Preserve them under Bot scope.
INSERT OR IGNORE INTO system_welcome_events(system_scope,user_id,chat_id,connection_id,created_at)
SELECT 'bot',user_id,chat_id,connection_id,COALESCE(created_at,CURRENT_TIMESTAMP) FROM welcome_events;
