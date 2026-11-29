-- Scope broadcast recipients through explicit system scope, preserving association to each job.
CREATE TABLE system_broadcast_recipients_scoped (
  system_scope TEXT NOT NULL CHECK(system_scope IN ('business','bot')),
  job_id TEXT NOT NULL,
  chat_id TEXT NOT NULL,
  connection_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sending','sent','failed')),
  error_text TEXT NOT NULL DEFAULT '',
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(system_scope,job_id,chat_id,connection_id)
);
INSERT OR IGNORE INTO system_broadcast_recipients_scoped(system_scope,job_id,chat_id,connection_id,status,error_text,updated_at)
SELECT j.system_scope,r.job_id,r.chat_id,COALESCE(r.connection_id,''),r.status,COALESCE(r.error_text,''),COALESCE(r.updated_at,CURRENT_TIMESTAMP)
FROM system_broadcast_recipients r JOIN system_broadcast_jobs j ON j.id=r.job_id;
DROP TABLE system_broadcast_recipients;
ALTER TABLE system_broadcast_recipients_scoped RENAME TO system_broadcast_recipients;
CREATE INDEX idx_broadcast_recipients_pending ON system_broadcast_recipients(system_scope,job_id,status,chat_id);
