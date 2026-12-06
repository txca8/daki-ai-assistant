// D1 adapter configuration. Existing runtime queries remain unchanged in this stage.
export function getD1(env) {
  if (!env?.DB) throw new Error("Missing Cloudflare D1 binding: DB");
  return env.DB;
}


// Retain operational history for 30 days without touching configuration,
// administrators, permissions, commands, profiles, or backup contents.
export async function purgeExpiredD1OperationalData(env) {
  const db = getD1(env);
  const statements = [
    "DELETE FROM system_error_logs WHERE datetime(created_at) < datetime('now','-30 days')",
    "DELETE FROM system_audit_logs WHERE datetime(created_at) < datetime('now','-30 days')",
    "DELETE FROM system_alerts WHERE datetime(created_at) < datetime('now','-30 days')",
    "DELETE FROM system_usage_stats WHERE date(event_date) < date('now','-30 days')",
    "DELETE FROM system_group_usage_stats WHERE date(event_date) < date('now','-30 days')",
    "DELETE FROM system_bot_group_activity_daily WHERE date(event_date) < date('now','-30 days')",
    "DELETE FROM system_group_instruction_events WHERE datetime(created_at) < datetime('now','-30 days')",
    "DELETE FROM system_welcome_events WHERE datetime(created_at) < datetime('now','-30 days')",
    "DELETE FROM system_bot_trace_journal WHERE system_scope='bot' AND datetime(created_at) < datetime('now','-3 days')",
    "DELETE FROM system_bot_heart_context WHERE created_at < (CAST(strftime('%s','now') AS INTEGER)*1000 - 86400000)",
    "DELETE FROM system_bot_heart_state WHERE last_activity_at < (CAST(strftime('%s','now') AS INTEGER)*1000 - 86400000)",
    "DELETE FROM error_logs WHERE datetime(created_at) < datetime('now','-30 days')",
    "DELETE FROM audit_logs WHERE datetime(created_at) < datetime('now','-30 days')",
    "DELETE FROM alerts WHERE datetime(created_at) < datetime('now','-30 days')",
    "DELETE FROM usage_stats WHERE date(event_date) < date('now','-30 days')",
    "DELETE FROM welcome_events WHERE datetime(created_at) < datetime('now','-30 days')"
  ];
  let deleted = 0;
  for (const statement of statements) {
    try {
      const result = await db.prepare(statement).run();
      deleted += Number(result?.meta?.changes || 0);
    } catch (error) {
      // Some legacy tables may not exist on installations created from newer
      // migration paths. Missing-table errors are safe to skip; other errors fail.
      if (!/no such table/i.test(String(error?.message || error))) throw error;
    }
  }
  return deleted;
}
