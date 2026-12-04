// Shared data-routing helpers for the two isolated systems.
// D1 is used only for operational controls and additive legacy imports here.
import { loadScopedConfig } from "./system-settings.js";
import { parseTursoConversationId } from "../database/memory-id.js";
import {
  getNeonConversation,
  loadNeonHistory,
  saveNeonMessage,
  claimNeonTelegramMessage,
  isNeonConversationId
} from "../database/neon.js";
import {
  initializeTursoGroupMemory,
  saveTursoGroupMemory,
  loadTursoGroupMemory,
  importLegacyTursoGroupMemory,
  claimTursoTelegramMessage
} from "../database/turso.js";
import {
  upsertUserProfile,
  upsertGroupProfile,
  getUserProfile,
  getUserSettings,
  getGroupSettings,
  saveGroupSettings,
  getLearningProfile,
  upsertLearningProfile
} from "../database/supabase.js";

const HISTORY_LIMIT = 20;

function safeString(value, max = 4000) {
  return String(value ?? "").slice(0, max);
}

function getUserId(from) {
  return from?.id == null ? "" : String(from.id);
}

function getTursoConversationRef(conversationId) {
  const parsed = parseTursoConversationId(conversationId);
  if (parsed) return parsed;

  const value = typeof conversationId === "string"
    ? conversationId
    : String(conversationId?.id || "");

  if (value.startsWith("turso:")) {
    throw new TypeError("Invalid Turso conversation reference");
  }

  return null;
}

async function upsertUser(env, from, business = false) {
  if (!from?.id) return;

  const scope = business ? "business" : "bot";

  // Supabase is the sole source of truth for user profiles.
  // Import legacy D1 attributes only as a one-time fallback.
  const existing = await getUserProfile(env, scope, getUserId(from));

  let legacy = null;

  if (!existing && env?.DB) {
    legacy = await env.DB.prepare(
      "SELECT username,first_name,language,last_seen FROM system_users WHERE system_scope=? AND user_id=?"
    ).bind(scope, getUserId(from)).first();
  }

  await upsertUserProfile(env, scope, {
    telegram_user_id: getUserId(from),
    username: from.username ?? existing?.username ?? legacy?.username ?? null,
    first_name: from.first_name ?? existing?.first_name ?? legacy?.first_name ?? null,
    last_name: from.last_name ?? existing?.last_name ?? null,
    language_code: from.language_code ?? existing?.language_code ?? legacy?.language ?? null,
    last_seen_at: new Date().toISOString()
  });
}

async function getConversation(env, key, chatId, userId, connectionId, chatType) {
  const kind = String(chatType || "private");

  if (kind === "private") {
    if (!env?.NEON_DATABASE_URL) {
      throw new Error(
        "Neon is required for private conversation storage; refusing D1 fallback"
      );
    }

    return getNeonConversation(
      env,
      key,
      chatId,
      userId,
      connectionId,
      kind
    );
  }

  if (!env?.TURSO_DATABASE_URL || !env?.TURSO_AUTH_TOKEN) {
    throw new Error(
      "Turso is required for group memory; refusing D1 fallback"
    );
  }

  const scope = String(key).startsWith("business:")
    ? "business"
    : "bot";

  await initializeTursoGroupMemory(env);

  // One-time legacy migration only.
  // Runtime reads and writes always use Turso.
  const legacy = await env.DB.prepare(
    "SELECT id FROM conversations WHERE conversation_key=?"
  ).bind(String(key)).first();

  if (legacy?.id != null) {
    let lastId = 0;

    while (true) {
      const page = await env.DB.prepare(
        "SELECT id,sender,message_text,telegram_message_id,created_at FROM messages WHERE conversation_id=? AND id>? ORDER BY id ASC LIMIT 1000"
      ).bind(legacy.id, lastId).all();

      const rows = page.results || [];
      const complete = rows.length < 1000;

      await importLegacyTursoGroupMemory(
        env,
        scope,
        chatId,
        rows,
        complete
      );

      if (!rows.length || complete) break;

      lastId = Number(rows[rows.length - 1].id);
    }
  }

  return {
    id: `turso:${scope}:${String(chatId)}`,
    system_scope: scope,
    group_id: String(chatId)
  };
}

/**
 * Load conversation history.
 *
 * The default remains 20 messages for the ordinary bot.
 * Business callers can request 19 previous messages so the current
 * incoming user message makes the complete AI context 20 messages.
 */
async function loadHistory(env, conversationId, limit = HISTORY_LIMIT, userId = null) {
  const requestedLimit = Math.trunc(Number(limit));
  const safeLimit = Number.isFinite(requestedLimit)
    ? Math.max(1, Math.min(HISTORY_LIMIT, requestedLimit))
    : HISTORY_LIMIT;

  if (isNeonConversationId(conversationId)) {
    return loadNeonHistory(env, conversationId, safeLimit);
  }

  const tursoRef = getTursoConversationRef(conversationId);

  if (tursoRef) {
    return (
      await loadTursoGroupMemory(
        env,
        tursoRef.scope,
        tursoRef.groupId,
        safeLimit,
        userId
      )
    ).map(row => ({
      role: row.sender === "assistant" ? "assistant" : "user",
      content: row.message_text
    }));
  }

  throw new Error(
    "Unknown conversation storage reference; refusing D1 history fallback"
  );
}

async function saveMessage(
  env,
  conversationId,
  sender,
  content,
  messageId = null,
  userId = null
) {
  const tursoRef = getTursoConversationRef(conversationId);

  if (tursoRef) {
    return saveTursoGroupMemory(
      env,
      tursoRef.scope,
      tursoRef.groupId,
      userId == null ? null : String(userId),
      safeString(content, 4000),
      sender,
      messageId
    );
  }

  if (isNeonConversationId(conversationId)) {
    return saveNeonMessage(
      env,
      conversationId,
      sender,
      content,
      messageId
    );
  }

  throw new Error(
    "Unknown conversation storage reference; refusing D1 message write"
  );
}

// Fixed: accept both the conversation descriptor object and raw ID.
async function claimStoredMessage(env, conversationId, telegramMessageId) {
  if (telegramMessageId == null) return true;

  const id = conversationId && typeof conversationId === "object"
    ? conversationId.id
    : conversationId;

  if (isNeonConversationId(id)) {
    return claimNeonTelegramMessage(
      env,
      id,
      telegramMessageId
    );
  }

  const tursoRef = getTursoConversationRef(id);

  if (tursoRef) {
    return claimTursoTelegramMessage(
      env,
      tursoRef.scope,
      tursoRef.groupId,
      telegramMessageId
    );
  }

  throw new Error(
    "Unknown conversation storage reference while claiming message idempotency"
  );
}

async function upsertGroupProfileMirror(env, scope, chat) {
  if (!chat?.id) return;

  await upsertGroupProfile(env, scope, {
    telegram_chat_id: String(chat.id),
    title: chat.title || null,
    chat_type: chat.type || null,
    is_active: true
  });
}

async function loadSystemGroupConfig(env, scope, chatId) {
  const rows = await getGroupSettings(env, scope, chatId);
  const settings = rows?.[0]?.settings;

  if (
    settings &&
    typeof settings === "object" &&
    !Array.isArray(settings) &&
    Object.keys(settings).length
  ) {
    return settings;
  }

  // One-time additive import of legacy group preferences.
  // Supabase wins after import.
  const legacy = await env.DB.prepare(
    "SELECT setting_key,setting_value FROM system_group_settings WHERE system_scope=? AND chat_id=?"
  ).bind(scope, String(chatId)).all();

  const imported = Object.fromEntries(
    (legacy.results || []).map(row => [
      String(row.setting_key),
      String(row.setting_value)
    ])
  );

  if (Object.keys(imported).length) {
    await saveGroupSettings(env, scope, chatId, imported);
    return imported;
  }

  return settings &&
    typeof settings === "object" &&
    !Array.isArray(settings)
    ? settings
    : {};
}

async function saveSystemGroupConfig(env, scope, chatId, key, value) {
  const rows = await getGroupSettings(env, scope, chatId);
  const current = rows?.[0]?.settings;

  const settings =
    current && typeof current === "object" && !Array.isArray(current)
      ? current
      : {};

  return saveGroupSettings(env, scope, chatId, {
    ...settings,
    [String(key)]: String(value)
  });
}

async function loadSystemUserSettings(env, scope, userId) {
  const rows = await getUserSettings(env, scope, userId);
  const settings = rows?.[0]?.settings;

  return settings &&
    typeof settings === "object" &&
    !Array.isArray(settings)
    ? settings
    : {};
}

async function loadSystemConfig(env, scope) {
  return loadScopedConfig(env, scope);
}

async function loadSystemInstructions(env, scope) {
  const rows = await env.DB.prepare(
    "SELECT instruction FROM system_instructions WHERE system_scope=? AND active=1 ORDER BY id ASC LIMIT 30"
  ).bind(scope).all();

  return (rows.results || [])
    .map(row => row.instruction)
    .join("\n");
}

async function isSystemBanned(env, scope, userId) {
  const row = await env.DB.prepare(
    "SELECT user_id FROM system_bans WHERE system_scope=? AND user_id=?"
  ).bind(scope, String(userId)).first();

  return !!row;
}

async function isSystemContentBlocked(
  env,
  scope,
  text,
  groupConfig = null
) {
  const rows = await env.DB.prepare(
    "SELECT rule_type,rule_value FROM system_rules WHERE system_scope=? AND enabled=1"
  ).bind(scope).all();

  const source = String(text || "").toLocaleLowerCase();
  const config = await loadSystemConfig(env, scope);

  const blockLinks =
    groupConfig &&
    Object.prototype.hasOwnProperty.call(groupConfig, "block_links")
      ? groupConfig.block_links === "1"
      : config.block_links === "1";

  if (
    blockLinks &&
    /(?:https?:\/\/|www\.|t\.me\/)/i.test(source)
  ) {
    return true;
  }

  for (const rule of rows.results || []) {
    const value = String(rule.rule_value || "")
      .toLocaleLowerCase()
      .trim();

    if (!value) continue;

    if (
      rule.rule_type === "banned_word" &&
      source.includes(value)
    ) {
      return true;
    }

    if (
      rule.rule_type === "blocked_link" &&
      source.includes(value)
    ) {
      return true;
    }
  }

  return false;
}

async function updateLearning(env, scope, userId, userText, answer) {
  const id = String(userId);

  let profile = await getLearningProfile(env, scope, id);

  if (!profile && env?.DB) {
    const legacy = await env.DB.prepare(
      "SELECT total_exercises,progress_notes,updated_at FROM system_learning_profiles WHERE system_scope=? AND user_id=?"
    ).bind(scope, id).first();

    if (legacy) {
      await upsertLearningProfile(env, scope, id, {
        total_exercises: Number(legacy.total_exercises || 0),
        progress_notes: legacy.progress_notes || null,
        updated_at: legacy.updated_at || new Date().toISOString()
      });

      profile = legacy;
    }
  }

  const isGerman =
    /[äöüß]|\b(ich|du|der|die|das|und|ist|nicht|haben|sein)\b/i
      .test(userText);

  await upsertLearningProfile(env, scope, id, {
    total_exercises:
      Number(profile?.total_exercises || 0) + (isGerman ? 1 : 0),

    progress_notes: isGerman
      ? safeString(
          `آخر نشاط ألماني: ${String(userText || "").slice(0, 180)}`,
          300
        )
      : (profile?.progress_notes || null),

    updated_at: new Date().toISOString()
  });
}

export {
  upsertUser,
  getConversation,
  loadHistory,
  saveMessage,
  claimStoredMessage,
  loadSystemGroupConfig,
  saveSystemGroupConfig,
  loadSystemConfig,
  loadSystemInstructions,
  isSystemBanned,
  isSystemContentBlocked,
  updateLearning,
  upsertGroupProfileMirror,
  loadSystemUserSettings
};
