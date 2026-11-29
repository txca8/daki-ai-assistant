// Shared D1 access helpers for system-scoped data.
// Bot and Business share the physical D1 binding but pass explicit scopes.
import { loadScopedConfig, loadScopedGroupConfig } from "./system-settings.js";
const HISTORY_LIMIT = 20;
function safeString(value, max = 4000) { return String(value ?? "").slice(0, max); }
function getUserId(from) { return from?.id == null ? "" : String(from.id); }

async function upsertUser(env, from, business = false) {
  if (!from?.id) return;
  const scope = business ? "business" : "bot";
  await env.DB.prepare(`INSERT INTO system_users(system_scope,user_id,username,first_name,language,last_seen)
    VALUES(?,?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(system_scope,user_id) DO UPDATE SET
    username=excluded.username,first_name=excluded.first_name,language=excluded.language,last_seen=CURRENT_TIMESTAMP`)
    .bind(scope,getUserId(from),from.username || null,from.first_name || null,from.language_code || null).run();
}

async function getConversation(env, key, chatId, userId, connectionId, chatType) {
  await env.DB.prepare(`INSERT INTO conversations(conversation_key,chat_id,user_id,
    business_connection_id,chat_type) VALUES(?,?,?,?,?)
    ON CONFLICT(conversation_key) DO UPDATE SET updated_at=CURRENT_TIMESTAMP`)
    .bind(key, String(chatId), String(userId), connectionId || null, chatType || "private").run();
  return env.DB.prepare("SELECT id FROM conversations WHERE conversation_key=?").bind(key).first();
}

async function loadHistory(env, conversationId) {
  const rows = await env.DB.prepare(
    "SELECT sender,message_text FROM messages WHERE conversation_id=? ORDER BY id DESC LIMIT ?"
  ).bind(conversationId, HISTORY_LIMIT).all();
  return (rows.results || []).reverse().map(r => ({
    role: r.sender === "assistant" ? "assistant" : "user",
    content: r.message_text
  }));
}

async function saveMessage(env, conversationId, sender, content, messageId = null) {
  await env.DB.prepare(`INSERT INTO messages(conversation_id,sender,message_text,telegram_message_id)
    VALUES(?,?,?,?)`).bind(conversationId, sender, safeString(content, 4000),
      messageId == null ? null : String(messageId)).run();
  // Keep exactly the latest 20 messages per conversation in persistent memory.
  await env.DB.prepare(`DELETE FROM messages WHERE conversation_id=? AND id NOT IN
    (SELECT id FROM messages WHERE conversation_id=? ORDER BY id DESC LIMIT ?)`)
    .bind(conversationId, conversationId, HISTORY_LIMIT).run();
}

async function loadSystemGroupConfig(env, scope, chatId) {
  return loadScopedGroupConfig(env, scope, chatId);
}

async function loadSystemConfig(env, scope) {
  return loadScopedConfig(env, scope);
}

async function loadSystemInstructions(env, scope) {
  const rows = await env.DB.prepare("SELECT instruction FROM system_instructions WHERE system_scope=? AND active=1 ORDER BY id ASC LIMIT 30").bind(scope).all();
  return (rows.results || []).map(row => row.instruction).join("\n");
}

async function isSystemBanned(env, scope, userId) {
  const row = await env.DB.prepare("SELECT user_id FROM system_bans WHERE system_scope=? AND user_id=?").bind(scope,String(userId)).first();
  return !!row;
}

async function isSystemContentBlocked(env, scope, text, groupConfig = null) {
  const rows = await env.DB.prepare("SELECT rule_type,rule_value FROM system_rules WHERE system_scope=? AND enabled=1").bind(scope).all();
  const source = String(text || "").toLocaleLowerCase();
  const config = await loadSystemConfig(env, scope);
  const blockLinks = groupConfig && Object.prototype.hasOwnProperty.call(groupConfig,"block_links") ? groupConfig.block_links === "1" : config.block_links === "1";
  if (blockLinks && /(?:https?:\/\/|www\.|t\.me\/)/i.test(source)) return true;
  for (const rule of rows.results || []) {
    const value = String(rule.rule_value || "").toLocaleLowerCase().trim();
    if (!value) continue;
    if (rule.rule_type === "banned_word" && source.includes(value)) return true;
    if (rule.rule_type === "blocked_link" && source.includes(value)) return true;
  }
  return false;
}

async function updateLearning(env, scope, userId, userText, answer) {
  try {
    await env.DB.prepare(`INSERT INTO system_usage_stats(system_scope,user_id,event_type,event_date,quantity)
      VALUES(?,?,'message',CURRENT_DATE,1)
      ON CONFLICT(system_scope,user_id,event_type,event_date) DO UPDATE SET quantity=quantity+1`)
      .bind(scope,String(userId)).run();
    const isGerman = /[äöüß]|\b(ich|du|der|die|das|und|ist|nicht|haben|sein)\b/i.test(userText);
    await env.DB.prepare(`INSERT INTO system_learning_profiles(system_scope,user_id,updated_at)
      VALUES(?,?,CURRENT_TIMESTAMP) ON CONFLICT(system_scope,user_id) DO UPDATE SET updated_at=CURRENT_TIMESTAMP`)
      .bind(scope,String(userId)).run();
    if (isGerman) {
      await env.DB.prepare(`UPDATE system_learning_profiles SET total_exercises=total_exercises+1,
        progress_notes=?,updated_at=CURRENT_TIMESTAMP WHERE system_scope=? AND user_id=?`)
        .bind(safeString(`آخر نشاط ألماني: ${userText.slice(0,180)}`, 300),scope,String(userId)).run();
    }
  } catch (e) { console.error("learning update:", e.message); }
}

export { upsertUser, getConversation, loadHistory, saveMessage, loadSystemGroupConfig, loadSystemConfig, loadSystemInstructions, isSystemBanned, isSystemContentBlocked, updateLearning };
