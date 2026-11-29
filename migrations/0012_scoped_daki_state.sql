-- Add system-scoped state storage; preserve the legacy table and rows.
CREATE TABLE IF NOT EXISTS system_daki_state (
  system_scope TEXT NOT NULL CHECK(system_scope IN ('bot','business')),
  state_key TEXT NOT NULL,
  state_value TEXT NOT NULL,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(system_scope,state_key)
);
-- Migrate keys with explicit Business markers. Unknown/legacy generic keys are retained in Bot scope.
INSERT OR IGNORE INTO system_daki_state(system_scope,state_key,state_value,updated_at)
SELECT CASE WHEN state_key LIKE '%:business:%' OR state_key LIKE 'assistant_pause:business:%' OR state_key LIKE 'business:%' THEN 'business' ELSE 'bot' END,
       state_key,state_value,COALESCE(updated_at,CURRENT_TIMESTAMP)
FROM daki_state;
