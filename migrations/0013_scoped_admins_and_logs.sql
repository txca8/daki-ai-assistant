-- Additive scope separation for admin records and operational logs.
CREATE TABLE IF NOT EXISTS system_admins (
  system_scope TEXT NOT NULL CHECK(system_scope IN ('bot','business')),
  user_id TEXT NOT NULL,
  role TEXT NOT NULL,
  permissions_json TEXT NOT NULL DEFAULT '{}',
  added_by TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(system_scope,user_id)
);
CREATE TABLE IF NOT EXISTS system_audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  system_scope TEXT NOT NULL CHECK(system_scope IN ('bot','business')),
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  target_id TEXT DEFAULT '',
  reason TEXT DEFAULT '',
  details TEXT DEFAULT '',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS system_error_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  system_scope TEXT NOT NULL CHECK(system_scope IN ('bot','business')),
  error_type TEXT NOT NULL,
  error_message TEXT NOT NULL,
  details TEXT DEFAULT '',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS system_alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  system_scope TEXT NOT NULL CHECK(system_scope IN ('bot','business')),
  alert_type TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
-- Preserve the legacy admin list exclusively as Bot administrators.
INSERT OR IGNORE INTO system_admins(system_scope,user_id,role,permissions_json,added_by,created_at)
SELECT 'bot',user_id,role,COALESCE(permissions_json,'{}'),added_by,COALESCE(created_at,CURRENT_TIMESTAMP) FROM admins;
-- Preserve historical Bot logs. No legacy log is copied into Business scope.
INSERT INTO system_audit_logs(system_scope,actor_id,action,target_id,reason,details,created_at)
SELECT 'bot',actor_id,action,COALESCE(target_id,''),COALESCE(reason,''),COALESCE(details,''),COALESCE(created_at,CURRENT_TIMESTAMP) FROM audit_logs;
INSERT INTO system_error_logs(system_scope,error_type,error_message,details,created_at)
SELECT 'bot',error_type,error_message,COALESCE(details,''),COALESCE(created_at,CURRENT_TIMESTAMP) FROM error_logs;
INSERT INTO system_alerts(system_scope,alert_type,message,created_at)
SELECT 'bot',alert_type,message,COALESCE(created_at,CURRENT_TIMESTAMP) FROM alerts;
