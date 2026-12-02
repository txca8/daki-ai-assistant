-- DAKI v3.1.2 additive Neon migration. Safe to rerun; does not delete chat rows.
-- Apply in Neon SQL Editor before deploying the matching Worker files.
ALTER TABLE public.daki_private_messages
  ADD COLUMN IF NOT EXISTS legacy_d1_message_id BIGINT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_daki_private_messages_legacy_source
  ON public.daki_private_messages(conversation_id, legacy_d1_message_id)
  WHERE legacy_d1_message_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.daki_private_message_claims (
  conversation_id BIGINT NOT NULL REFERENCES public.daki_private_conversations(id) ON DELETE CASCADE,
  telegram_message_id TEXT NOT NULL,
  claimed_until TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (conversation_id, telegram_message_id)
);
CREATE INDEX IF NOT EXISTS idx_daki_private_message_claims_expiry
  ON public.daki_private_message_claims(claimed_until);

CREATE TABLE IF NOT EXISTS public.daki_private_conversation_migrations (
  system_scope TEXT NOT NULL CHECK (system_scope IN ('bot','business')),
  conversation_key TEXT NOT NULL,
  legacy_conversation_id BIGINT NOT NULL,
  last_legacy_message_id BIGINT NOT NULL DEFAULT 0,
  completed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (system_scope, conversation_key)
);
