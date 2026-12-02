// Supabase REST client for Cloudflare Workers.
// Keep SUPABASE_SECRET_KEY server-side; never return it to callers or log it.
export function getSupabaseConfig(env) {
  const url = String(env?.SUPABASE_URL || "").replace(/\/+$/, "");
  const key = String(env?.SUPABASE_SECRET_KEY || "");
  if (!url || !key) {
    throw new Error("Supabase is not configured: SUPABASE_URL and SUPABASE_SECRET_KEY are required");
  }
  return { url, key };
}

export function assertSupabaseScope(scope) {
  if (scope !== "bot" && scope !== "business") {
    throw new TypeError("Supabase scope must be exactly 'bot' or 'business'");
  }
  return scope;
}

export async function supabaseRequest(env, table, {
  method = "GET", query = "", body, prefer = "return=representation"
} = {}) {
  if (!/^[a-z][a-z0-9_]*$/.test(String(table))) throw new TypeError("Invalid Supabase table name");
  const { url, key } = getSupabaseConfig(env);
  const headers = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json"
  };
  if (prefer) headers.Prefer = prefer;
  const response = await fetch(`${url}/rest/v1/${table}${query ? `?${query}` : ""}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  const raw = await response.text();
  if (!response.ok) {
    // Do not include request headers or secrets in thrown errors.
    throw new Error(`Supabase ${method} ${table} failed (${response.status}): ${raw.slice(0, 500)}`);
  }
  if (!raw) return null;
  return JSON.parse(raw);
}

export async function upsertUserProfile(env, scope, profile) {
  assertSupabaseScope(scope);
  if (!profile?.telegram_user_id) throw new TypeError("telegram_user_id is required");
  return supabaseRequest(env, "daki_user_profiles", {
    method: "POST",
    query: "on_conflict=system_scope%2Ctelegram_user_id",
    prefer: "resolution=merge-duplicates,return=representation",
    body: { ...profile, system_scope: scope, telegram_user_id: String(profile.telegram_user_id) }
  });
}

export async function upsertGroupProfile(env, scope, group) {
  assertSupabaseScope(scope);
  if (!group?.telegram_chat_id) throw new TypeError("telegram_chat_id is required");
  return supabaseRequest(env, "daki_group_profiles", {
    method: "POST",
    query: "on_conflict=system_scope%2Ctelegram_chat_id",
    prefer: "resolution=merge-duplicates,return=representation",
    body: { ...group, system_scope: scope, telegram_chat_id: String(group.telegram_chat_id) }
  });
}

export async function getUserSettings(env, scope, telegramUserId) {
  assertSupabaseScope(scope);
  return supabaseRequest(env, "daki_user_settings", {
    query: `select=settings&system_scope=eq.${scope}&telegram_user_id=eq.${encodeURIComponent(String(telegramUserId))}&limit=1`
  });
}

export async function saveUserSettings(env, scope, telegramUserId, settings) {
  assertSupabaseScope(scope);
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
    throw new TypeError("settings must be a JSON object");
  }
  return supabaseRequest(env, "daki_user_settings", {
    method: "POST",
    query: "on_conflict=system_scope%2Ctelegram_user_id",
    prefer: "resolution=merge-duplicates,return=representation",
    body: { system_scope: scope, telegram_user_id: String(telegramUserId), settings }
  });
}

export async function getGroupSettings(env, scope, telegramChatId) {
  assertSupabaseScope(scope);
  return supabaseRequest(env, "daki_group_settings", {
    query: `select=settings&system_scope=eq.${scope}&telegram_chat_id=eq.${encodeURIComponent(String(telegramChatId))}&limit=1`
  });
}

export async function saveGroupSettings(env, scope, telegramChatId, settings) {
  assertSupabaseScope(scope);
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
    throw new TypeError("settings must be a JSON object");
  }
  return supabaseRequest(env, "daki_group_settings", {
    method: "POST",
    query: "on_conflict=system_scope%2Ctelegram_chat_id",
    prefer: "resolution=merge-duplicates,return=representation",
    body: { system_scope: scope, telegram_chat_id: String(telegramChatId), settings }
  });
}

export async function incrementUsageCounter(env, scope, entityType, entityId, metricKey, amount = 1) {
  assertSupabaseScope(scope);
  if (!["user", "group"].includes(entityType)) throw new TypeError("entityType must be 'user' or 'group'");
  if (!Number.isSafeInteger(amount) || amount < 1) throw new TypeError("amount must be a positive safe integer");
  const { url, key } = getSupabaseConfig(env);
  const response = await fetch(`${url}/rest/v1/rpc/daki_increment_usage_counter`, {
    method: "POST",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      p_scope: scope, p_entity_type: entityType,
      p_entity_id: String(entityId), p_metric_key: String(metricKey),
      p_amount: amount
    })
  });
  const raw = await response.text();
  if (!response.ok) throw new Error(`Supabase usage counter increment failed (${response.status}): ${raw.slice(0, 500)}`);
  return raw ? JSON.parse(raw) : null;
}



export async function getUserProfile(env, scope, telegramUserId) {
  assertSupabaseScope(scope);
  const rows = await supabaseRequest(env, "daki_user_profiles", {
    query: `select=system_scope,telegram_user_id,username,first_name,last_name,language_code,account_status,registered_at,last_seen_at&system_scope=eq.${scope}&telegram_user_id=eq.${encodeURIComponent(String(telegramUserId))}&limit=1`
  });
  return Array.isArray(rows) ? rows[0] || null : null;
}

export async function findUserProfileByUsername(env, scope, username) {
  assertSupabaseScope(scope);
  const value = String(username || "").replace(/^@/, "").trim();
  if (!value) return null;
  const rows = await supabaseRequest(env, "daki_user_profiles", {
    query: `select=system_scope,telegram_user_id,username,first_name,last_name,language_code,last_seen_at&system_scope=eq.${scope}&username=ilike.${encodeURIComponent(value)}&limit=1`
  });
  return Array.isArray(rows) ? rows[0] || null : null;
}

export async function countUserProfiles(env, scope) {
  assertSupabaseScope(scope);
  const { url, key } = getSupabaseConfig(env);
  const response = await fetch(`${url}/rest/v1/daki_user_profiles?select=telegram_user_id&system_scope=eq.${scope}`, {
    headers: { apikey: key, Authorization: `Bearer ${key}`, Prefer: "count=exact", Range: "0-0" }
  });
  if (!response.ok) throw new Error(`Supabase profile count failed (${response.status})`);
  const range = response.headers.get("content-range") || "";
  const total = Number(range.split("/").pop());
  if (!Number.isFinite(total)) throw new Error("Supabase did not return an exact profile count");
  return total;
}


export async function countGroupProfiles(env, scope) {
  assertSupabaseScope(scope);
  const { url, key } = getSupabaseConfig(env);
  const response = await fetch(`${url}/rest/v1/daki_group_profiles?select=telegram_chat_id&system_scope=eq.${scope}`, {
    headers: { apikey: key, Authorization: `Bearer ${key}`, Prefer: "count=exact", Range: "0-0" }
  });
  if (!response.ok) throw new Error(`Supabase group count failed (${response.status})`);
  const total = Number((response.headers.get("content-range") || "").split("/").pop());
  if (!Number.isFinite(total)) throw new Error("Supabase did not return an exact group count");
  return total;
}

export async function getUsageSummary(env, scope, since = null) {
  assertSupabaseScope(scope);
  const { url, key } = getSupabaseConfig(env);
  const response = await fetch(`${url}/rest/v1/rpc/daki_usage_summary`, {
    method: "POST", headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ p_scope: scope, p_since: since })
  });
  const raw = await response.text();
  if (!response.ok) throw new Error(`Supabase usage summary failed (${response.status}): ${raw.slice(0, 300)}`);
  const data = raw ? JSON.parse(raw) : null;
  return Array.isArray(data) ? (data[0] || { messages: 0, users: 0, groups: 0 }) : (data || { messages: 0, users: 0, groups: 0 });
}

export async function getTopUsageEntities(env, scope, entityType, metricKey, since = null, limit = 10) {
  assertSupabaseScope(scope);
  if (!["user", "group"].includes(entityType)) throw new TypeError("Invalid usage entity type");
  const { url, key } = getSupabaseConfig(env);
  const response = await fetch(`${url}/rest/v1/rpc/daki_top_usage`, {
    method: "POST", headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ p_scope: scope, p_entity_type: entityType, p_metric_key: metricKey, p_since: since,
      p_limit: Math.max(1, Math.min(50, Number(limit) || 10)) })
  });
  const raw = await response.text();
  if (!response.ok) throw new Error(`Supabase top usage query failed (${response.status}): ${raw.slice(0, 300)}`);
  return raw ? JSON.parse(raw) : [];
}

export async function getUserUsage(env, scope, userId, metricKey = "private_message") {
  assertSupabaseScope(scope);
  const { url, key } = getSupabaseConfig(env);
  const response = await fetch(`${url}/rest/v1/rpc/daki_entity_usage`, {
    method: "POST", headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ p_scope: scope, p_entity_type: "user", p_entity_id: String(userId), p_metric_key: metricKey })
  });
  const raw = await response.text();
  if (!response.ok) throw new Error(`Supabase user usage query failed (${response.status}): ${raw.slice(0, 300)}`);
  return Number(raw ? JSON.parse(raw) : 0) || 0;
}



export async function getLearningProfile(env, scope, telegramUserId) {
  assertSupabaseScope(scope);
  const rows = await supabaseRequest(env, "daki_learning_profiles", {
    query: `select=system_scope,telegram_user_id,total_exercises,progress_notes,updated_at&system_scope=eq.${scope}&telegram_user_id=eq.${encodeURIComponent(String(telegramUserId))}&limit=1`
  });
  return Array.isArray(rows) ? rows[0] || null : null;
}

export async function upsertLearningProfile(env, scope, telegramUserId, profile) {
  assertSupabaseScope(scope);
  return supabaseRequest(env, "daki_learning_profiles", {
    method: "POST", query: "on_conflict=system_scope%2Ctelegram_user_id",
    prefer: "resolution=merge-duplicates,return=representation",
    body: { ...profile, system_scope: scope, telegram_user_id: String(telegramUserId) }
  });
}

export async function deleteLearningProfile(env, scope, telegramUserId) {
  assertSupabaseScope(scope);
  return supabaseRequest(env, "daki_learning_profiles", {
    method: "DELETE", query: `system_scope=eq.${scope}&telegram_user_id=eq.${encodeURIComponent(String(telegramUserId))}`, prefer: "return=minimal"
  });
}

export async function upsertFileMetadata(env, scope, metadata) {
  assertSupabaseScope(scope);
  if (!metadata?.file_id || !metadata?.owner_id || !["user", "group"].includes(metadata.owner_type)) throw new TypeError("File metadata requires file_id, owner_type and owner_id");
  return supabaseRequest(env, "daki_file_metadata", {
    method: "POST", query: "on_conflict=system_scope%2Cfile_id",
    prefer: "resolution=merge-duplicates,return=representation",
    body: { ...metadata, system_scope: scope, file_id: String(metadata.file_id), owner_id: String(metadata.owner_id) }
  });
}



export async function deleteFileMetadata(env, scope, fileId, ownerType, ownerId) {
  assertSupabaseScope(scope);
  if (!["user", "group"].includes(ownerType) || !ownerId || !fileId) throw new TypeError("File owner and ID are required");
  return supabaseRequest(env, "daki_file_metadata", {
    method: "DELETE", query: `system_scope=eq.${scope}&file_id=eq.${encodeURIComponent(String(fileId))}&owner_type=eq.${ownerType}&owner_id=eq.${encodeURIComponent(String(ownerId))}`, prefer: "return=minimal"
  });
}

export async function testSupabaseConnection(env) {
  for (const table of Object.keys(SUPABASE_BACKUP_TABLES)) {
    const rows = await supabaseRequest(env, table, { query: "select=system_scope&limit=1" });
    if (!Array.isArray(rows)) return false;
  }
  // Also verify the read-only reporting RPC exists without mutating counters.
  await getUsageSummary(env, "bot", null);
  return true;
}


const SUPABASE_BACKUP_TABLES = Object.freeze({
  daki_user_profiles: "system_scope,telegram_user_id",
  daki_group_profiles: "system_scope,telegram_chat_id",
  daki_user_settings: "system_scope,telegram_user_id",
  daki_group_settings: "system_scope,telegram_chat_id",
  daki_usage_counters: "system_scope,entity_type,entity_id,metric_key",
  daki_usage_events: "event_id",
  daki_learning_profiles: "system_scope,telegram_user_id",
  daki_file_metadata: "system_scope,file_id"
});
export async function exportSupabaseScopedData(env, scope, limit = 5000) {
  assertSupabaseScope(scope);
  const safeLimit = Math.max(1, Math.min(5000, Math.trunc(Number(limit) || 5000)));
  const data = {};
  for (const table of Object.keys(SUPABASE_BACKUP_TABLES)) {
    const rows = await supabaseRequest(env, table, { query: `select=*&system_scope=eq.${scope}&limit=${safeLimit + 1}` });
    if (!Array.isArray(rows) || rows.length > safeLimit) throw new Error(`Supabase backup for ${table} exceeds ${safeLimit} rows or returned an invalid response`);
    data[table] = rows;
  }
  return data;
}
export async function restoreSupabaseScopedData(env, scope, data) {
  assertSupabaseScope(scope);
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new TypeError("Invalid Supabase backup payload");
  let restored = 0;
  for (const [table, conflict] of Object.entries(SUPABASE_BACKUP_TABLES)) {
    const optional = ["daki_usage_events", "daki_learning_profiles", "daki_file_metadata"].includes(table);
    const rows = data[table] ?? (optional ? [] : null);
    if (!Array.isArray(rows) || rows.length > 5000) throw new TypeError(`Invalid Supabase backup table ${table}`);
    if (rows.some(row => !row || row.system_scope !== scope)) throw new Error(`Supabase backup ${table} contains cross-scope data`);
    if (!rows.length) continue;
    await supabaseRequest(env, table, {
      method: "POST", query: `on_conflict=${encodeURIComponent(conflict)}`,
      prefer: "resolution=merge-duplicates,return=minimal", body: rows
    });
    restored += rows.length;
  }
  return restored;
}


// Delete detailed usage events after 30 days. Aggregate counters and learning
// profiles are intentionally retained; they represent cumulative progress.
export async function purgeExpiredSupabaseUsageEvents(env, limit = 1000) {
  const safeLimit = Math.max(1, Math.min(5000, Math.trunc(Number(limit) || 1000)));
  const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const rows = await supabaseRequest(env, "daki_usage_events", {
    query: `select=event_id&created_at=lt.${encodeURIComponent(cutoff)}&order=created_at.asc&limit=${safeLimit}`
  });
  if (!Array.isArray(rows) || !rows.length) return 0;
  const ids = rows.map(row => row.event_id).filter(Boolean);
  if (!ids.length) return 0;
  await supabaseRequest(env, "daki_usage_events", {
    method: "DELETE", query: `event_id=in.(${ids.map(encodeURIComponent).join(",")})`, prefer: "return=minimal"
  });
  return ids.length;
}

// Return old file metadata so the Worker can delete the actual Tigris objects
// first, then remove these metadata rows only after object deletion succeeds.
export async function listExpiredFileMetadata(env, limit = 100) {
  const safeLimit = Math.max(1, Math.min(500, Math.trunc(Number(limit) || 100)));
  const cutoff = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
  const rows = await supabaseRequest(env, "daki_file_metadata", {
    query: `select=system_scope,file_id,owner_type,owner_id,created_at&created_at=lt.${encodeURIComponent(cutoff)}&order=created_at.asc&limit=${safeLimit}`
  });
  return Array.isArray(rows) ? rows : [];
}
