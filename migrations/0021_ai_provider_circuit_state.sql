-- Persist provider cooldowns independently for Bot and Business.
-- No existing data is modified or removed.
CREATE TABLE IF NOT EXISTS system_ai_provider_circuit (
  system_scope TEXT NOT NULL CHECK(system_scope IN ('business','bot')),
  provider TEXT NOT NULL,
  retry_at INTEGER NOT NULL,
  category TEXT NOT NULL,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(system_scope,provider)
);
