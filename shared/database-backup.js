const BACKUP_SCHEMA_VERSION = 1;
const SCOPE_TABLES = new Set(["system_config","system_instructions","system_bans","system_users","system_blocked_users","system_groups","system_rules","system_rate_limits","system_group_rate_limits","system_group_settings","system_mutes","system_usage_stats","system_learning_profiles","system_warnings","system_group_command_settings","system_command_settings","role_permission_templates","system_custom_commands","system_group_bans","system_broadcast_jobs","system_daki_state","system_audit_logs","system_error_logs","system_alerts","system_welcome_events","system_profile_settings","system_backup_logs","system_group_alerts","system_group_instruction_events"]);
// These tables are Bot-only and intentionally have no system_scope column.
const BOT_ONLY_TABLES = new Set(["system_bot_registrations","system_group_instructions","system_group_usage_stats","system_group_instruction_archive","system_bot_group_activity_daily","system_bot_group_challenges","system_bot_group_challenge_entries","system_bot_group_challenge_attempts","system_bot_group_challenge_meta"]);
const LEGACY_BUSINESS_EXCLUDED = new Set(["users","conversations","messages","learning_profiles","recurring_mistakes","admins","admin_custom_commands","blocked_users","warnings","groups","bot_settings","instructions","audit_logs","alerts","usage_stats","error_logs","backup_logs","mutes","welcome_events","daki_state","bot_profile_settings","bot_instructions","group_command_settings"]);
export async function createBackupSnapshot(env, tables, limit = 5000, version = "unknown", scope = "bot") {
  if (!['bot','business'].includes(scope)) throw new Error('نطاق النسخة الاحتياطية غير صالح.');
  const snapshot = { app: "DAKI", schema_version: BACKUP_SCHEMA_VERSION, version, scope,
    created_at: new Date().toISOString(), row_counts: {}, truncated_tables: [], tables: {} };
  const scopedConversationIds = new Set();
  const scopedBroadcastJobIds = new Set();
  for (const table of tables) {
    if (scope === 'business' && (LEGACY_BUSINESS_EXCLUDED.has(table) || BOT_ONLY_TABLES.has(table))) continue;
    let query, binds;
    if (table === "conversations") {
      query = "SELECT * FROM conversations WHERE conversation_key LIKE ? AND conversation_key NOT LIKE ? LIMIT ?";
      binds = [scope === "bot" ? "bot:%" : "business:%", scope === "bot" ? "business:%" : "bot:%", limit + 1];
      if (scope === "bot") { query = "SELECT * FROM conversations WHERE (conversation_key LIKE 'bot:%' OR conversation_key LIKE 'chat:%') AND conversation_key NOT LIKE 'business:%' LIMIT ?"; binds = [limit+1]; }
    } else if (table === "messages") {
      // Filter by the parent conversation namespace for either runtime.
      query = scope === "bot"
        ? `SELECT * FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE (conversation_key LIKE 'bot:%' OR conversation_key LIKE 'chat:%') AND conversation_key NOT LIKE 'business:%') LIMIT ?`
        : `SELECT * FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE conversation_key LIKE 'business:%') LIMIT ?`;
      binds = [limit+1];
    } else if (table === "system_broadcast_recipients") {
      // Join against the scoped parent job; do not depend on table iteration order.
      query = `SELECT r.* FROM system_broadcast_recipients r JOIN system_broadcast_jobs j ON j.id=r.job_id WHERE j.system_scope=? AND r.system_scope=? LIMIT ?`;
      binds = [scope, scope, limit+1];
    } else {
      const scoped = SCOPE_TABLES.has(table);
      query = scoped ? `SELECT * FROM ${table} WHERE system_scope=? LIMIT ?` : `SELECT * FROM ${table} LIMIT ?`;
      binds = scoped ? [scope,limit+1] : [limit+1];
    }
    const result = await env.DB.prepare(query).bind(...binds).all();
    const rows = result.results || [];
    snapshot.tables[table] = rows.slice(0,limit);
    snapshot.row_counts[table] = Math.min(rows.length,limit);
    if (rows.length>limit) snapshot.truncated_tables.push(table);
    if (table === "conversations") for (const row of rows.slice(0,limit)) if (row?.id != null) scopedConversationIds.add(row.id);
    if (table === "system_broadcast_jobs") for (const row of rows.slice(0,limit)) if (row?.id != null) scopedBroadcastJobIds.add(row.id);
  }
  snapshot.external_supabase = { scope, data: null, unavailable: [] };
  if (env?.SUPABASE_URL && env?.SUPABASE_SECRET_KEY) {
    const { exportSupabaseScopedData } = await import("../database/supabase.js");
    snapshot.external_supabase.data = await exportSupabaseScopedData(env, scope, limit);
  } else snapshot.external_supabase.unavailable.push("supabase");
  snapshot.external_memory = { scope, neon: null, turso: null, unavailable: [] };
  snapshot.external_knowledge = { scope, mongodb: null, qdrant: null, unavailable: [] };
  if (env?.NEON_DATABASE_URL) {
    const { exportNeonPrivateMemory } = await import("../database/neon.js");
    snapshot.external_memory.neon = await exportNeonPrivateMemory(env, scope, limit);
  } else snapshot.external_memory.unavailable.push("neon");
  if (env?.TURSO_DATABASE_URL && env?.TURSO_AUTH_TOKEN) {
    const { exportTursoGroupMemory } = await import("../database/turso.js");
    snapshot.external_memory.turso = await exportTursoGroupMemory(env, scope, limit);
  } else snapshot.external_memory.unavailable.push("turso");
  if (env?.MONGODB_URI) {
    const { exportKnowledgeDocuments } = await import("../database/mongodb.js");
    snapshot.external_knowledge.mongodb = await exportKnowledgeDocuments(env, scope, limit, "knowledge");
  } else snapshot.external_knowledge.unavailable.push("mongodb");
  if (env?.QDRANT_URL && env?.QDRANT_API_KEY) {
    const { exportQdrantPoints } = await import("../memory/qdrant.js");
    snapshot.external_knowledge.qdrant = await exportQdrantPoints(env, "daki_knowledge", scope, limit);
  } else snapshot.external_knowledge.unavailable.push("qdrant");
  return snapshot;
}
export function validateExternalRestoreAvailability(backup, env, expectedScope) {
  if (!["bot", "business"].includes(expectedScope)) throw new Error("نطاق الاستعادة غير صالح.");
  if (backup?.scope !== expectedScope) throw new Error("نطاق النسخة لا يطابق النظام المستهدف.");
  const supabase = backup?.external_supabase;
  const memory = backup?.external_memory;
  const knowledge = backup?.external_knowledge;
  if (!supabase || !memory || !knowledge) {
    throw new Error("النسخة لا تحتوي على أقسام الخدمات الخارجية الثلاثة؛ أُوقفت الاستعادة قبل تعديل أي بيانات.");
  }
  if (supabase.scope !== expectedScope || !Array.isArray(supabase.unavailable) || supabase.unavailable.length ||
      !supabase.data || typeof supabase.data !== "object" || Array.isArray(supabase.data)) {
    throw new Error("بيانات Supabase مفقودة أو غير مكتملة أو من نطاق مختلف؛ أُوقفت الاستعادة.");
  }
  if (!env?.SUPABASE_URL || !env?.SUPABASE_SECRET_KEY) throw new Error("بيانات Supabase موجودة لكن الاتصال غير مضبوط؛ أُوقفت الاستعادة.");
  if (memory.scope !== expectedScope || !Array.isArray(memory.unavailable) || memory.unavailable.length ||
      !memory.neon || typeof memory.neon !== "object" || !Array.isArray(memory.neon.conversations) ||
      !Array.isArray(memory.neon.messages) || !Array.isArray(memory.neon.long_term_memories) || !Array.isArray(memory.turso)) {
    throw new Error("بيانات Neon أو Turso مفقودة أو غير مكتملة أو من نطاق مختلف؛ أُوقفت الاستعادة.");
  }
  if (!env?.NEON_DATABASE_URL || !env?.TURSO_DATABASE_URL || !env?.TURSO_AUTH_TOKEN) {
    throw new Error("بيانات Neon أو Turso موجودة لكن إعدادات الاتصال غير مكتملة؛ أُوقفت الاستعادة.");
  }
  if (knowledge.scope !== expectedScope || !Array.isArray(knowledge.unavailable) || knowledge.unavailable.length ||
      !Array.isArray(knowledge.mongodb) || !Array.isArray(knowledge.qdrant)) {
    throw new Error("بيانات MongoDB أو Qdrant مفقودة أو غير مكتملة أو من نطاق مختلف؛ أُوقفت الاستعادة.");
  }
  if (!env?.MONGODB_URI || !env?.QDRANT_URL || !env?.QDRANT_API_KEY) {
    throw new Error("بيانات MongoDB أو Qdrant موجودة لكن إعدادات الاتصال غير مكتملة؛ أُوقفت الاستعادة.");
  }
  return true;
}

export function validateBackupSnapshot(backup, allowedTables) {
  if (!backup || backup.app !== "DAKI" || backup.schema_version !== BACKUP_SCHEMA_VERSION ||
      !backup.tables || typeof backup.tables !== "object" || Array.isArray(backup.tables) ||
      !backup.row_counts || typeof backup.row_counts !== "object" || Array.isArray(backup.row_counts) ||
      !Array.isArray(backup.truncated_tables)) {
    throw new Error("صيغة النسخة أو إصدار مخططها غير مدعوم؛ لم يتم تغيير قاعدة البيانات.");
  }
  if (backup.truncated_tables.length) {
    throw new Error(`النسخة غير مكتملة والجداول التالية تجاوزت الحد: ${backup.truncated_tables.join(", ")}. أنشئ نسخة كاملة قبل الاستعادة.`);
  }
  if (!backup.external_supabase || !backup.external_memory || !backup.external_knowledge) {
    throw new Error("النسخة لا تحتوي على جميع أقسام الخدمات الخارجية المطلوبة.");
  }
  if (backup.external_supabase !== undefined) {
    const supabase = backup.external_supabase;
    const requiredTables = ["daki_user_profiles", "daki_group_profiles", "daki_user_settings", "daki_group_settings", "daki_usage_counters"];
    const optionalTables = ["daki_usage_events", "daki_learning_profiles", "daki_file_metadata"];
    const allTables = [...requiredTables, ...optionalTables];
    if (!supabase || !["bot", "business"].includes(supabase.scope) || !Array.isArray(supabase.unavailable) ||
      supabase.unavailable.length || !supabase.data || typeof supabase.data !== "object" || Array.isArray(supabase.data) ||
      (
        requiredTables.some(table => !Array.isArray(supabase.data[table]) || supabase.data[table].length > 5000 || supabase.data[table].some(row => row?.system_scope !== supabase.scope)) ||
        optionalTables.some(table => supabase.data[table] !== undefined && (!Array.isArray(supabase.data[table]) || supabase.data[table].length > 5000 || supabase.data[table].some(row => row?.system_scope !== supabase.scope))) ||
        Object.keys(supabase.data).some(table => !allTables.includes(table)))) {
      throw new Error("بيانات Supabase في النسخة غير صالحة أو تحتوي على نطاق مختلف.");
    }
    if (backup.scope !== undefined && backup.scope !== supabase.scope) throw new Error("نطاق Supabase لا يطابق نطاق النسخة.");
  }
  if (backup.external_memory !== undefined) {
    const external = backup.external_memory;
    if (!external || !["bot", "business"].includes(external.scope) ||
        !Array.isArray(external.unavailable) || external.unavailable.length ||
        !external.neon || !Array.isArray(external.neon?.conversations) || !Array.isArray(external.neon?.messages) || !Array.isArray(external.neon?.long_term_memories) || external.neon.conversations.length > 5000 || external.neon.messages.length > 5000 || external.neon.long_term_memories.length > 5000 ||
        !Array.isArray(external.turso) || external.turso.length > 5000) {
      throw new Error("بيانات الذاكرة الخارجية في النسخة غير صالحة؛ لم يتم تغيير قاعدة البيانات.");
    }
    if (backup.scope !== undefined && backup.scope !== external.scope) {
      throw new Error("نطاق النسخة لا يطابق نطاق الذاكرة الخارجية؛ تم إيقاف الاستعادة.");
    }
    if (external.neon?.conversations?.some(row => !String(row?.conversation_key || "").startsWith(`${external.scope}:`)) ||
        external.neon?.messages?.some(row => !String(row?.conversation_key || "").startsWith(`${external.scope}:`)) ||
        external.turso?.some(row => row?.system_scope !== external.scope)) {
      throw new Error("تحتوي النسخة على ذاكرة من نطاق مختلف؛ تم إيقاف الاستعادة.");
    }
  }
  if (backup.external_knowledge !== undefined) {
    const knowledge = backup.external_knowledge;
    if (!knowledge || !["bot", "business"].includes(knowledge.scope) || !Array.isArray(knowledge.unavailable) || knowledge.unavailable.length ||
      !Array.isArray(knowledge.mongodb) || knowledge.mongodb.length > 5000 || knowledge.mongodb.some(row => row?.system_scope !== knowledge.scope) ||
      !Array.isArray(knowledge.qdrant) || knowledge.qdrant.length > 5000 || knowledge.qdrant.some(point => point?.payload?.system_scope !== knowledge.scope || !Array.isArray(point?.vector))) {
      throw new Error("بيانات قاعدة المعرفة الخارجية غير صالحة أو تحتوي على نطاق مختلف.");
    }
    if (backup.scope !== undefined && backup.scope !== knowledge.scope) throw new Error("نطاق قاعدة المعرفة لا يطابق نطاق النسخة.");
  }
  const allowed = new Set(allowedTables);
  for (const table of Object.keys(backup.tables)) {
    if (!allowed.has(table)) throw new Error(`النسخة تحتوي على جدول غير مسموح: ${table}.`);
  }
  let total = 0;
  for (const table of allowedTables) {
    const rows = backup.tables[table];
    if (rows === undefined) {
      if (Object.hasOwn(backup.row_counts, table)) throw new Error(`عداد جدول ${table} لا يطابق محتوى النسخة.`);
      continue;
    }
    if (!Array.isArray(rows) || rows.length > 5000) throw new Error(`بيانات جدول ${table} غير صالحة أو تتجاوز 5000 سجل.`);
    if (!Number.isInteger(backup.row_counts[table]) || backup.row_counts[table] !== rows.length) {
      throw new Error(`عداد سجلات جدول ${table} لا يطابق محتوى النسخة.`);
    }
    total += rows.length;
    if (total > 100000) throw new Error("حجم النسخة يتجاوز الحد الآمن للاستعادة (100000 سجل).");
    for (const row of rows) {
      if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error(`يوجد سجل غير صالح في جدول ${table}.`);
      for (const [key, value] of Object.entries(row)) {
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) ||
            value !== null && !["string", "number"].includes(typeof value) ||
            typeof value === "number" && !Number.isFinite(value)) {
          throw new Error(`قيمة أو عمود غير صالح في جدول ${table}.`);
        }
      }
    }
  }
  for (const table of Object.keys(backup.row_counts)) {
    if (!allowed.has(table) || !Object.hasOwn(backup.tables, table)) {
      throw new Error(`بيانات عداد النسخة غير متطابقة عند جدول ${table}.`);
    }
  }
  return true;
}


export function filterBackupTablesForScope(tables, scope) {
  if (!["bot","business"].includes(scope)) throw new Error("نطاق الاستعادة غير صالح.");
  // Business permits explicit system-scoped tables and conversation history
  // whose parent conversation key is scoped. Unscoped legacy tables remain blocked.
  return scope === "business" ? tables.filter(t => !BOT_ONLY_TABLES.has(t) && (SCOPE_TABLES.has(t) || ["conversations","messages","system_broadcast_recipients"].includes(t))) : tables;
}
export function filterBackupRowsForScope(table, rows, scope, backupContext = null) {
  if (!['bot','business'].includes(scope)) throw new Error('نطاق الاستعادة غير صالح.');
  if (scope === "business" && (BOT_ONLY_TABLES.has(table) || (!SCOPE_TABLES.has(table) && !["conversations","messages","system_broadcast_recipients"].includes(table)))) return [];
  if (SCOPE_TABLES.has(table)) return rows.filter(row => row.system_scope === scope);
  if (table === "system_broadcast_recipients") { const jobs = backupContext?.tables?.system_broadcast_jobs || []; const ids = new Set(jobs.filter(j=>j.system_scope===scope).map(j=>j.id)); return rows.filter(r=>ids.has(r.job_id)); }
  if (table === "conversations") return rows.filter(row => scope === "bot" ? ((String(row.conversation_key||'').startsWith('bot:') || String(row.conversation_key||'').startsWith('chat:')) && !String(row.conversation_key||'').startsWith('business:')) : String(row.conversation_key||'').startsWith('business:'));
  if (table === "messages") {
    const conversations = backupContext?.tables?.conversations || [];
    const ids = new Set(filterBackupRowsForScope("conversations",conversations,scope).map(r=>r.id));
    return rows.filter(r=>ids.has(r.conversation_id));
  }
  return rows;
}


// Keep a second encrypted-at-rest-capable object-store copy when Tigris is
// configured. Partial credentials are treated as an error, not silently skipped.
export async function archiveBackupToTigris(env, scope, jsonBody) {
  if (!["bot", "business"].includes(scope)) throw new TypeError("Invalid backup scope");
  const names = ["TIGRIS_ENDPOINT", "TIGRIS_BUCKET", "TIGRIS_ACCESS_KEY_ID", "TIGRIS_SECRET_ACCESS_KEY"];
  const configured = names.some(name => env?.[name] != null && String(env[name]).trim() !== "");
  if (!configured) return null;
  const date = new Date().toISOString();
  const key = `backups/${scope}/${date.slice(0, 10)}/${date.replace(/[:.]/g, "-")}-${crypto.randomUUID()}.json`;
  const { putTigrisObject } = await import("../storage/tigris.js");
  await putTigrisObject(env, key, jsonBody, "application/json", { system_scope: scope, app: "DAKI" });
  return { key, scope };
}
