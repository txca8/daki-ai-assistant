-- Move the remaining Bot runtime reads/writes off unscoped legacy profile,
-- instruction, welcome-event and backup-log tables.
INSERT INTO system_instructions(system_scope,instruction,active,created_by,created_at,updated_at)
SELECT 'bot',instruction,COALESCE(active,1),COALESCE(created_by,''),
       COALESCE(created_at,CURRENT_TIMESTAMP),COALESCE(updated_at,CURRENT_TIMESTAMP)
FROM bot_instructions;
