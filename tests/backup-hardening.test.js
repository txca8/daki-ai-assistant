import test from "node:test";
import assert from "node:assert/strict";
import { createBackupSnapshot, validateBackupSnapshot, validateExternalRestoreAvailability, filterBackupTablesForScope } from "../shared/database-backup.js";

const env = {
  SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret",
  NEON_DATABASE_URL: "postgresql://example", TURSO_DATABASE_URL: "libsql://example.turso.io", TURSO_AUTH_TOKEN: "token",
  MONGODB_URI: "mongodb://example", QDRANT_URL: "https://example.qdrant.io", QDRANT_API_KEY: "key"
};
function validBackup() {
  const scope = "bot";
  return {
    app: "DAKI", schema_version: 1, scope, tables: {}, row_counts: {}, truncated_tables: [],
    external_supabase: { scope, unavailable: [], data: {
      daki_user_profiles: [], daki_group_profiles: [], daki_user_settings: [], daki_group_settings: [], daki_usage_counters: [],
      daki_usage_events: [], daki_learning_profiles: [], daki_file_metadata: []
    } },
    external_memory: { scope, unavailable: [], neon: { conversations: [], messages: [], long_term_memories: [] }, turso: [] },
    external_knowledge: { scope, unavailable: [], mongodb: [], qdrant: [] }
  };
}

test("complete external backup validates, including legitimately empty datasets", () => {
  const backup = validBackup();
  assert.equal(validateBackupSnapshot(backup, []), true);
  assert.equal(validateExternalRestoreAvailability(backup, env, "bot"), true);
});

test("missing or null external datasets are rejected before restore", () => {
  for (const mutate of [
    b => { delete b.external_supabase; },
    b => { b.external_supabase.data = null; },
    b => { b.external_memory.neon = null; },
    b => { delete b.external_memory.neon.long_term_memories; },
    b => { b.external_memory.turso = null; },
    b => { b.external_knowledge.mongodb = null; },
    b => { b.external_knowledge.qdrant = null; },
    b => { b.external_knowledge.unavailable.push("qdrant"); }
  ]) {
    const backup = validBackup(); mutate(backup);
    assert.throws(() => validateBackupSnapshot(backup, []));
  }
});

test("restore requires all destination service credentials", () => {
  const backup = validBackup();
  assert.throws(() => validateExternalRestoreAvailability(backup, { ...env, QDRANT_API_KEY: "" }, "bot"), /Qdrant/);
});

test("backup scope cannot be restored into another system", () => {
  const backup = validBackup();
  assert.throws(() => validateExternalRestoreAvailability(backup, env, "business"), /نطاق/);
});

test("Business backups exclude Bot-only tables without system_scope", () => {
  const tables = ["system_group_instructions", "system_group_usage_stats", "system_bot_registrations", "system_bot_group_activity_daily", "system_bot_group_challenges", "system_bot_group_challenge_entries", "system_bot_group_challenge_meta", "system_group_instruction_archive", "system_groups"] ;
  const business = filterBackupTablesForScope(tables, "business");
  for (const table of tables.slice(0, 8)) assert.equal(business.includes(table), false, table);
  assert.equal(business.includes("system_groups"), true);
});

test("D1 export scopes operational tables and skips Bot-only tables for Business", async () => {
  const calls = [];
  const db = { prepare(sql) { return { bind(...args) { calls.push({ sql, args }); return { async all() { return { results: [] }; } }; } }; } };
  const tables = ["system_audit_logs", "system_error_logs", "system_alerts", "system_welcome_events", "system_profile_settings", "system_bot_registrations", "system_group_instructions", "system_group_usage_stats", "system_bot_group_activity_daily"];
  const snapshot = await createBackupSnapshot({ DB: db }, tables, 100, "test", "business");
  assert.deepEqual(Object.keys(snapshot.tables), ["system_audit_logs", "system_error_logs", "system_alerts", "system_welcome_events", "system_profile_settings"]);
  for (const call of calls) assert.match(call.sql, /WHERE system_scope=\?/);
  for (const call of calls) assert.deepEqual(call.args, ["business", 101]);
});
