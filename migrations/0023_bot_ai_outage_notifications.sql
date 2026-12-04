CREATE TABLE IF NOT EXISTS system_bot_ai_outage (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  outage_id INTEGER NOT NULL DEFAULT 0,
  is_outage INTEGER NOT NULL DEFAULT 0 CHECK (is_outage IN (0, 1)),
  started_at TEXT,
  recovered_at TEXT
);

CREATE TABLE IF NOT EXISTS system_bot_ai_outage_notified (
  outage_id INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  notified_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (outage_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_system_bot_ai_outage_notified_user
  ON system_bot_ai_outage_notified (user_id, outage_id);
