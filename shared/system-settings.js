// Scope-aware D1 configuration access. The physical database remains shared,
// but every system configuration read/write is keyed by its owning scope.
const VALID_SCOPES = new Set(["bot", "business"]);
function assertScope(scope) {
  if (!VALID_SCOPES.has(scope)) throw new TypeError(`Invalid system scope: ${scope}`);
}

export async function loadScopedConfig(env, scope) {
  assertScope(scope);
  const rows = await env.DB.prepare("SELECT config_key,config_value FROM system_config WHERE system_scope=?")
    .bind(scope).all();
  return Object.fromEntries((rows.results || []).map(row => [row.config_key, String(row.config_value ?? "")]));
}

export async function getScopedConfigValue(env, scope, key, fallback = "") {
  assertScope(scope);
  const row = await env.DB.prepare("SELECT config_value FROM system_config WHERE system_scope=? AND config_key=?")
    .bind(scope, String(key)).first();
  if (row?.config_value !== undefined && row?.config_value !== null) return String(row.config_value);
  // Backward compatibility for legacy master switches stored in bot_settings.
  const legacyKey = scope === "bot" ? key : null;
  if (legacyKey) {
    const legacy = await env.DB.prepare("SELECT setting_value FROM bot_settings WHERE setting_key=?")
      .bind(legacyKey).first();
    if (legacy?.setting_value !== undefined && legacy?.setting_value !== null) return String(legacy.setting_value);
  }
  return fallback;
}

export async function setScopedConfigValue(env, scope, key, value, actor = "") {
  assertScope(scope);
  await env.DB.prepare(`INSERT INTO system_config(system_scope,config_key,config_value,updated_by,updated_at)
    VALUES(?,?,?,?,CURRENT_TIMESTAMP)
    ON CONFLICT(system_scope,config_key) DO UPDATE SET config_value=excluded.config_value,
    updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP`)
    .bind(scope, String(key), String(value), actor == null ? null : String(actor)).run();
}

export async function loadScopedGroupConfig(env, scope, chatId) {
  assertScope(scope);
  const rows = await env.DB.prepare("SELECT setting_key,setting_value FROM system_group_settings WHERE system_scope=? AND chat_id=?")
    .bind(scope, String(chatId)).all();
  return Object.fromEntries((rows.results || []).map(row => [row.setting_key, String(row.setting_value)]));
}
