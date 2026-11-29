-- Add metadata required by Telegram Business and shared conversation persistence.
-- Safe for legacy installations: add missing columns only.
ALTER TABLE conversations ADD COLUMN business_connection_id TEXT;
ALTER TABLE conversations ADD COLUMN chat_type TEXT DEFAULT 'private';
