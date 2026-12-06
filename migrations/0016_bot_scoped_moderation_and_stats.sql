-- Move legacy Bot-only moderation, group, instruction and stats rows into scoped tables.
-- Business data is never copied from legacy tables into Business scope.
-- Legacy installations may not have timestamp columns on these source tables.
-- Omit optional timestamps so the scoped tables apply their CURRENT_TIMESTAMP defaults.
INSERT OR IGNORE INTO system_bans(system_scope,user_id,reason,blocked_by,created_at)
SELECT 'bot',user_id,COALESCE(reason,''),COALESCE(blocked_by,''),COALESCE(created_at,CURRENT_TIMESTAMP) FROM blocked_users;
INSERT OR IGNORE INTO system_warnings(system_scope,user_id,reason,issued_by,created_at)
SELECT 'bot',user_id,COALESCE(reason,''),COALESCE(issued_by,''),COALESCE(created_at,CURRENT_TIMESTAMP) FROM warnings;
INSERT OR IGNORE INTO system_mutes(system_scope,user_id,chat_id,until_ts,reason,muted_by)
SELECT 'bot',user_id,chat_id,until_ts,reason,muted_by FROM mutes;
INSERT OR IGNORE INTO system_groups(system_scope,chat_id,title,enabled,mode)
SELECT 'bot',chat_id,COALESCE(title,''),COALESCE(enabled,1),COALESCE(mode,'mention') FROM groups;
INSERT OR IGNORE INTO system_instructions(system_scope,instruction,active,created_by)
SELECT 'bot',instruction,COALESCE(active,1),COALESCE(created_by,'') FROM instructions;
INSERT OR IGNORE INTO system_usage_stats(system_scope,user_id,event_type,event_date,quantity)
SELECT 'bot',user_id,event_type,event_date,quantity FROM usage_stats;
INSERT OR IGNORE INTO system_users(system_scope,user_id,username,first_name,language,last_seen)
SELECT 'bot',user_id,username,first_name,language,COALESCE(last_seen,CURRENT_TIMESTAMP) FROM users;
INSERT OR IGNORE INTO system_learning_profiles(system_scope,user_id,total_exercises,progress_notes)
SELECT 'bot',user_id,COALESCE(total_exercises,0),COALESCE(progress_notes,'') FROM learning_profiles;
