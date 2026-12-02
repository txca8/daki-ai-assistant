-- Apply manually to the existing Neon neondb database. This is PostgreSQL SQL,
-- intentionally kept outside migrations/ because Wrangler applies that folder to D1.
CREATE TABLE IF NOT EXISTS daki_private_conversations (
  id BIGSERIAL PRIMARY KEY,
  system_scope TEXT NOT NULL CHECK (system_scope IN ('bot','business')),
  conversation_key TEXT NOT NULL, chat_id TEXT NOT NULL, user_id TEXT NOT NULL,
  business_connection_id TEXT,
  chat_type TEXT NOT NULL DEFAULT 'private' CHECK (chat_type = 'private'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (system_scope, conversation_key)
);
CREATE INDEX IF NOT EXISTS idx_daki_private_conversations_scope_user_updated
  ON daki_private_conversations(system_scope, user_id, updated_at DESC);
CREATE TABLE IF NOT EXISTS daki_private_messages (
  id BIGSERIAL PRIMARY KEY,
  conversation_id BIGINT NOT NULL REFERENCES daki_private_conversations(id) ON DELETE CASCADE,
  sender TEXT NOT NULL CHECK (sender IN ('user','assistant')),
  message_text TEXT NOT NULL, telegram_message_id TEXT,
  legacy_d1_message_id BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_daki_private_messages_conversation_id
  ON daki_private_messages(conversation_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_daki_private_messages_telegram_id
  ON daki_private_messages(conversation_id, sender, telegram_message_id)
  WHERE telegram_message_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_daki_private_messages_legacy_source
  ON daki_private_messages(conversation_id, legacy_d1_message_id)
  WHERE legacy_d1_message_id IS NOT NULL;

-- Atomic webhook claims prevent concurrent duplicate Telegram updates. Claims
-- expire after 15 minutes if an invocation crashes before saving its message.
CREATE TABLE IF NOT EXISTS daki_private_message_claims (
  conversation_id BIGINT NOT NULL REFERENCES daki_private_conversations(id) ON DELETE CASCADE,
  telegram_message_id TEXT NOT NULL,
  claimed_until TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (conversation_id, telegram_message_id)
);
CREATE INDEX IF NOT EXISTS idx_daki_private_message_claims_expiry
  ON daki_private_message_claims(claimed_until);

-- Resumable D1 -> Neon migration cursor; old D1 data is never deleted.
CREATE TABLE IF NOT EXISTS daki_private_conversation_migrations (
  system_scope TEXT NOT NULL CHECK (system_scope IN ('bot','business')),
  conversation_key TEXT NOT NULL,
  legacy_conversation_id BIGINT NOT NULL,
  last_legacy_message_id BIGINT NOT NULL DEFAULT 0,
  completed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (system_scope, conversation_key)
);

-- Explicit long-term facts, separate from chat history and the 20-message window.
CREATE TABLE IF NOT EXISTS daki_long_term_memories (
  id BIGSERIAL PRIMARY KEY,
  system_scope TEXT NOT NULL CHECK (system_scope IN ('bot','business')),
  user_id TEXT NOT NULL,
  memory_key TEXT NOT NULL,
  memory_text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (system_scope, user_id, memory_key)
);
CREATE INDEX IF NOT EXISTS idx_daki_long_term_memories_user
  ON daki_long_term_memories(system_scope, user_id, updated_at DESC);
