-- Ensure the short-lived Bot-only context exists on fresh installations too.
CREATE TABLE IF NOT EXISTS system_bot_heart_context (
  chat_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  reply_to_message_id TEXT,
  message_text TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(chat_id, message_id)
);
CREATE INDEX IF NOT EXISTS idx_bot_heart_context_recent
  ON system_bot_heart_context(chat_id, created_at DESC);

-- Heart Layer no longer needs a per-group decision state or custom group instructions.
DROP TABLE IF EXISTS system_bot_heart_state;
DROP TABLE IF EXISTS system_group_instruction_events;
DROP TABLE IF EXISTS system_group_instruction_archive;
DROP TABLE IF EXISTS system_group_instructions;

-- Remove the old member-message transcript; only DAKI replies are retained now.
DELETE FROM system_bot_heart_context WHERE user_id <> '__daki_bot__';

-- Keep at most 30 recent context rows per Bot group without a second D1 call
-- after each incoming message. Context is still expired by the scheduled cleanup.
CREATE TRIGGER IF NOT EXISTS trg_bot_heart_context_limit
AFTER INSERT ON system_bot_heart_context
BEGIN
  DELETE FROM system_bot_heart_context
  WHERE chat_id = NEW.chat_id
    AND message_id NOT IN (
      SELECT message_id
      FROM system_bot_heart_context
      WHERE chat_id = NEW.chat_id
      ORDER BY rowid DESC
      LIMIT 30
    );
END;
