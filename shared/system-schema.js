// Centralized runtime schema for both scoped systems. Legacy unscoped schemas are intentionally excluded.
export const ADDITIONAL_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS system_config (
    system_scope TEXT NOT NULL CHECK(system_scope IN ('business','bot')),
    config_key TEXT NOT NULL, config_value TEXT NOT NULL,
    updated_by TEXT, updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(system_scope, config_key)
  )`,
  `CREATE TABLE IF NOT EXISTS system_instructions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    system_scope TEXT NOT NULL CHECK(system_scope IN ('business','bot')),
    instruction TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
    created_by TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS system_bans (
    system_scope TEXT NOT NULL CHECK(system_scope IN ('business','bot')),
    user_id TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', blocked_by TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(system_scope,user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS system_users (
    system_scope TEXT NOT NULL CHECK(system_scope IN ('business','bot')),
    user_id TEXT NOT NULL, username TEXT, first_name TEXT, language TEXT,
    last_seen TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(system_scope,user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS system_groups (
    system_scope TEXT NOT NULL CHECK(system_scope IN ('business','bot')),
    chat_id TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', enabled INTEGER NOT NULL DEFAULT 1,
    mode TEXT NOT NULL DEFAULT 'mention', updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(system_scope,chat_id)
  )`,
  `CREATE TABLE IF NOT EXISTS system_rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    system_scope TEXT NOT NULL CHECK(system_scope IN ('business','bot')),
    rule_type TEXT NOT NULL, rule_value TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1, created_by TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(system_scope,rule_type,rule_value)
  )`,
  `CREATE TABLE IF NOT EXISTS system_rate_limits (
    system_scope TEXT NOT NULL CHECK(system_scope IN ('business','bot')),
    user_id TEXT NOT NULL, window_started INTEGER NOT NULL, request_count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(system_scope,user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS system_group_rate_limits (
    system_scope TEXT NOT NULL CHECK(system_scope IN ('business','bot')),
    chat_id TEXT NOT NULL, user_id TEXT NOT NULL, window_started INTEGER NOT NULL,
    request_count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(system_scope,chat_id,user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS system_group_settings (
    system_scope TEXT NOT NULL CHECK(system_scope IN ('business','bot')),
    chat_id TEXT NOT NULL, setting_key TEXT NOT NULL, setting_value TEXT NOT NULL,
    updated_by TEXT, updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(system_scope,chat_id,setting_key)
  )`,
  `CREATE TABLE IF NOT EXISTS system_mutes (
    system_scope TEXT NOT NULL CHECK(system_scope IN ('business','bot')),
    user_id TEXT NOT NULL, chat_id TEXT NOT NULL, until_ts INTEGER NOT NULL,
    reason TEXT, muted_by TEXT, PRIMARY KEY(system_scope,user_id,chat_id)
  )`,
  `CREATE TABLE IF NOT EXISTS system_usage_stats (
    system_scope TEXT NOT NULL CHECK(system_scope IN ('business','bot')),
    user_id TEXT NOT NULL, event_type TEXT NOT NULL, event_date TEXT NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(system_scope,user_id,event_type,event_date)
  )`,
  `CREATE TABLE IF NOT EXISTS system_learning_profiles (
    system_scope TEXT NOT NULL CHECK(system_scope IN ('business','bot')),
    user_id TEXT NOT NULL, total_exercises INTEGER NOT NULL DEFAULT 0,
    progress_notes TEXT NOT NULL DEFAULT '', updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(system_scope,user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS system_warnings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    system_scope TEXT NOT NULL CHECK(system_scope IN ('business','bot')),
    user_id TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', issued_by TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS system_group_command_settings (
    system_scope TEXT NOT NULL CHECK(system_scope IN ('business','bot')),
    chat_id TEXT NOT NULL, command_name TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
    updated_by TEXT, updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(system_scope,chat_id,command_name)
  )`,
  `CREATE TABLE IF NOT EXISTS system_command_settings (
    system_scope TEXT NOT NULL CHECK(system_scope IN ('business','bot')),
    command_name TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
    updated_by TEXT, updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(system_scope,command_name)
  )`,
  `CREATE TABLE IF NOT EXISTS role_permission_templates (
    system_scope TEXT NOT NULL CHECK(system_scope IN ('business','bot')),
    role TEXT NOT NULL, permissions_json TEXT NOT NULL, updated_by TEXT,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(system_scope, role)
  )`,
  `CREATE TABLE IF NOT EXISTS system_custom_commands (
    system_scope TEXT NOT NULL CHECK(system_scope IN ('business','bot')),
    command_name TEXT NOT NULL, category TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '',
    response_text TEXT NOT NULL, min_rank INTEGER NOT NULL DEFAULT 5, enabled INTEGER NOT NULL DEFAULT 1,
    created_by TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(system_scope,command_name)
  )`,
  `CREATE TABLE IF NOT EXISTS system_group_bans (
    system_scope TEXT NOT NULL CHECK(system_scope = 'bot'),
    chat_id TEXT NOT NULL, user_id TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '',
    banned_by TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(system_scope,chat_id,user_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_system_group_bans_user ON system_group_bans(system_scope,user_id)`,
  `CREATE TABLE IF NOT EXISTS system_group_instructions (
    chat_id TEXT NOT NULL, instruction TEXT NOT NULL, created_by TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(chat_id)
  )`,
  `CREATE TABLE IF NOT EXISTS system_group_usage_stats (
    chat_id TEXT NOT NULL, event_date TEXT NOT NULL, quantity INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(chat_id,event_date)
  )`,
  `CREATE TABLE IF NOT EXISTS system_bot_registrations (
    user_id TEXT PRIMARY KEY, username TEXT, first_name TEXT,
    registered_at TEXT DEFAULT CURRENT_TIMESTAMP, last_start_at TEXT DEFAULT CURRENT_TIMESTAMP
  )`,
  `INSERT OR IGNORE INTO system_bot_registrations(user_id,registered_at,last_start_at)
    SELECT DISTINCT user_id,MIN(created_at),MAX(created_at) FROM system_welcome_events
    WHERE system_scope='bot' AND connection_id='|welcome-bot-admin-v1' GROUP BY user_id`,
  `CREATE TABLE IF NOT EXISTS system_blocked_users (
    system_scope TEXT NOT NULL CHECK(system_scope IN ('business','bot')),
    user_id TEXT NOT NULL, username TEXT, first_name TEXT,
    is_blocked INTEGER NOT NULL DEFAULT 1, updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(system_scope,user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS system_ai_provider_circuit (
    system_scope TEXT NOT NULL CHECK(system_scope IN ('business','bot')),
    provider TEXT NOT NULL,
    retry_at INTEGER NOT NULL,
    category TEXT NOT NULL,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(system_scope,provider)
  )`,
  `CREATE TABLE IF NOT EXISTS system_broadcast_jobs (
    id TEXT PRIMARY KEY, system_scope TEXT NOT NULL CHECK(system_scope IN ('business','bot')),
    message_text TEXT NOT NULL, created_by TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'preparing' CHECK(status IN ('preparing','running','completed','cancelled')),
    total INTEGER NOT NULL DEFAULT 0, sent INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS system_broadcast_recipients (
    system_scope TEXT NOT NULL CHECK(system_scope IN ('business','bot')),
    job_id TEXT NOT NULL, chat_id TEXT NOT NULL, connection_id TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sending','sent','failed')),
    error_text TEXT NOT NULL DEFAULT '', updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(system_scope,job_id,chat_id,connection_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_broadcast_recipients_pending ON system_broadcast_recipients(system_scope,job_id,status,chat_id)`,
  `CREATE TABLE IF NOT EXISTS system_backup_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    system_scope TEXT NOT NULL DEFAULT 'bot' CHECK(system_scope IN ('business','bot')),
    backup_type TEXT NOT NULL, status TEXT NOT NULL, details TEXT DEFAULT '',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  )`,
];


// Run the shared D1 schema once per isolate/database binding, not once per webhook.
// Failed initialization is throttled for 60 seconds so each webhook does not retry DDL.
const additionalSchemaInitialization = new WeakMap();

export async function ensureAdditionalSchemaOnce(db) {
  if (!db || (typeof db !== "object" && typeof db !== "function")) {
    throw new Error("D1 binding DB is missing");
  }

  let state = additionalSchemaInitialization.get(db);
  if (state?.promise) {
    await state.promise;
    return;
  }
  if (state?.error && Date.now() < state.retryAfter) {
    throw state.error;
  }

  const pending = (async () => {
    for (const sql of ADDITIONAL_SCHEMA) {
      await db.prepare(sql).run();
    }
    // Upgrade legacy backup logs created before system isolation.
    const backupInfoStatement = db.prepare("PRAGMA table_info(system_backup_logs)");
    // Lightweight test adapters may not implement .all(); production D1 does.
    if (typeof backupInfoStatement.all === "function") {
      const backupColumns = await backupInfoStatement.all();
      const names = (backupColumns.results || []).map(column => column.name);
      if (!names.includes("system_scope")) {
        await db.prepare("ALTER TABLE system_backup_logs ADD COLUMN system_scope TEXT NOT NULL DEFAULT 'bot'").run();
      }
      await db.prepare("CREATE INDEX IF NOT EXISTS idx_system_backup_logs_scope ON system_backup_logs(system_scope,id)").run();
    }
  })();
  additionalSchemaInitialization.set(db, { promise: pending });

  try {
    await pending;
  } catch (error) {
    additionalSchemaInitialization.set(db, {
      error,
      retryAfter: Date.now() + 60_000
    });
    throw error;
  }
}
