-- Additive DAKI Bot-only subscription list and Premium Custom Emoji library.
-- Existing Business data and all existing Bot data are preserved.
CREATE TABLE IF NOT EXISTS system_bot_subscription_chats (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  username TEXT,
  invite_link TEXT,
  chat_type TEXT NOT NULL DEFAULT 'channel',
  added_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_bot_subscription_chats_added ON system_bot_subscription_chats(added_at,id);

CREATE TABLE IF NOT EXISTS system_bot_emoji_packs (
  set_name TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  emoji_count INTEGER NOT NULL DEFAULT 0,
  added_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS system_bot_custom_emojis (
  emoji_id TEXT PRIMARY KEY,
  set_name TEXT NOT NULL,
  emoji TEXT NOT NULL DEFAULT '',
  sticker_file_id TEXT NOT NULL DEFAULT '',
  keywords TEXT NOT NULL DEFAULT '',
  is_favorite INTEGER NOT NULL DEFAULT 0,
  added_at INTEGER NOT NULL,
  FOREIGN KEY(set_name) REFERENCES system_bot_emoji_packs(set_name) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_bot_custom_emojis_pack ON system_bot_custom_emojis(set_name,emoji_id);
CREATE INDEX IF NOT EXISTS idx_bot_custom_emojis_favorite ON system_bot_custom_emojis(is_favorite,emoji_id);
