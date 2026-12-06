-- Move the remaining Bot runtime reads/writes off unscoped legacy profile,
-- instruction, welcome-event and backup-log tables.
-- Legacy bot_instructions tables may lack timestamp columns; use scoped-table defaults.
INSERT INTO system_instructions(system_scope,instruction,active,created_by)
SELECT 'bot',instruction,COALESCE(active,1),COALESCE(created_by,'')
FROM bot_instructions;
