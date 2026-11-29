-- Move legacy Bot-only moderation, group, instruction and stats rows into scoped tables.
-- Business data is never copied from legacy tables into Business scope.
INSERT OR IGNORE INTO system_bans(system_scope,user_id,reason,blocked_by,created_at)
SELECT 'bot',user_id,COALESCE(reason,''),COALESCE(blocked_by,''),COALESCE(created_at,CURRENT_TIMESTAMP) FROM blocked_users;
INSERT OR IGNORE INTO system_warnings(system_scope,user_id,reason,issued_by,created_at)
SELECT 'bot',user_id,COALESCE(reason,''),COALESCE(issued_by,''),COALESCE(created_at,CURRENT_TIMESTAMP) FROM warnings;
INSERT OR IGNORE INTO system_mutes(system_scope,user_id,chat_id,until_ts,reason,muted_by)
SELECT 'bot',user_id,chat_id,until_ts,reason,muted_by FROM mutes;
INSERT OR IGNORE INTO system_groups(system_scope,chat_id,title,enabled,mode,updated_at)
SELECT 'bot',chat_id,COALESCE(title,''),COALESCE(enabled,1),COALESCE(mode,'mention'),COALESCE(updated_at,CURRENT_TIMESTAMP) FROM groups;
INSERT OR IGNORE INTO system_instructions(system_scope,instruction,active,created_by,created_at,updated_at)
SELECT 'bot',instruction,COALESCE(active,1),COALESCE(created_by,''),COALESCE(created_at,CURRENT_TIMESTAMP),COALESCE(updated_at,CURRENT_TIMESTAMP) FROM instructions;
INSERT OR IGNORE INTO system_usage_stats(system_scope,user_id,event_type,event_date,quantity)
SELECT 'bot',user_id,event_type,event_date,quantity FROM usage_stats;
INSERT OR IGNORE INTO system_users(system_scope,user_id,username,first_name,language,last_seen)
SELECT 'bot',user_id,username,first_name,language,COALESCE(last_seen,CURRENT_TIMESTAMP) FROM users;
INSERT OR IGNORE INTO system_learning_profiles(system_scope,user_id,total_exercises,progress_notes,updated_at)
SELECT 'bot',user_id,COALESCE(total_exercises,0),COALESCE(progress_notes,''),COALESCE(updated_at,CURRENT_TIMESTAMP) FROM learning_profiles;
