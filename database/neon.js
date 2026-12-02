// Neon PostgreSQL adapter for private Bot and Telegram Business conversations.
// Group memory is owned exclusively by the Turso adapter.
import { neon } from "@neondatabase/serverless";
import { isNeonConversationId } from "./memory-id.js";
export { isNeonConversationId } from "./memory-id.js";

const HISTORY_LIMIT = 20;
const sqlCache = new WeakMap();

export function getNeonConfig(env) {
  const connectionString = String(env?.NEON_DATABASE_URL || "").trim();
  if (!connectionString) throw new Error("Neon is not configured: NEON_DATABASE_URL is required");
  return { connectionString };
}

function getSql(env) {
  const { connectionString } = getNeonConfig(env);
  if (env && typeof env === "object") {
    const cached = sqlCache.get(env);
    if (cached?.connectionString === connectionString) return cached.sql;
    const sql = neon(connectionString);
    sqlCache.set(env, { connectionString, sql });
    return sql;
  }
  return neon(connectionString);
}

function scopeFromKey(key) {
  const value = String(key || "");
  if (value.startsWith("business:")) return "business";
  if (value.startsWith("bot:")) return "bot";
  throw new TypeError("Cannot determine private memory scope from conversation key");
}

function asNeonConversationId(id) {
  return `neon:${String(id)}`;
}

function parseNeonConversationId(id) {
  const value = String(id ?? "");
  if (!value.startsWith("neon:")) return null;
  const numeric = value.slice(5);
  if (!/^\d+$/.test(numeric)) throw new TypeError("Invalid Neon conversation identifier");
  return numeric;
}

async function importLegacyMessages(env, sql, neonConversationId, legacyConversationId, scope, conversationKey) {
  if (!env?.DB || legacyConversationId == null) return;
  await sql`INSERT INTO daki_private_conversation_migrations
    (system_scope, conversation_key, legacy_conversation_id, last_legacy_message_id)
    VALUES (${scope}, ${String(conversationKey)}, ${legacyConversationId}, 0)
    ON CONFLICT (system_scope, conversation_key) DO NOTHING`;
  const state = await sql`SELECT legacy_conversation_id, last_legacy_message_id, completed_at
    FROM daki_private_conversation_migrations
    WHERE system_scope=${scope} AND conversation_key=${String(conversationKey)} LIMIT 1`;
  if (!state.length || state[0].completed_at) return;
  if (String(state[0].legacy_conversation_id) !== String(legacyConversationId)) {
    throw new Error("Legacy Neon migration source changed for an existing conversation key");
  }
  let cursor = Number(state[0].last_legacy_message_id || 0);
  while (true) {
    const legacy = await env.DB.prepare(
      "SELECT id,sender,message_text,telegram_message_id,created_at FROM messages WHERE conversation_id=? AND id>? ORDER BY id ASC LIMIT 500"
    ).bind(legacyConversationId, cursor).all();
    const rows = legacy.results || [];
    if (!rows.length) {
      await sql`UPDATE daki_private_conversation_migrations SET completed_at=NOW(), updated_at=NOW()
        WHERE system_scope=${scope} AND conversation_key=${String(conversationKey)}`;
      return;
    }
    for (const row of rows) {
      const sender = row.sender === "assistant" ? "assistant" : "user";
      const createdAt = row.created_at ? new Date(row.created_at) : new Date();
      const safeCreatedAt = Number.isNaN(createdAt.getTime()) ? new Date() : createdAt;
      let matched = [];
      // Reconcile rows imported by the old non-resumable importer before inserting
      // new source-keyed rows. Prefer Telegram ID; otherwise use exact content/time.
      if (row.telegram_message_id != null) {
        matched = await sql`SELECT id FROM daki_private_messages
          WHERE conversation_id=${neonConversationId} AND sender=${sender}
            AND telegram_message_id=${String(row.telegram_message_id)}
            AND legacy_d1_message_id IS NULL ORDER BY id ASC LIMIT 1`;
      } else {
        matched = await sql`SELECT id FROM daki_private_messages
          WHERE conversation_id=${neonConversationId} AND sender=${sender}
            AND message_text=${String(row.message_text ?? "")} AND created_at=${safeCreatedAt}
            AND legacy_d1_message_id IS NULL ORDER BY id ASC LIMIT 1`;
      }
      if (matched.length) {
        await sql`UPDATE daki_private_messages SET legacy_d1_message_id=${Number(row.id)}
          WHERE id=${matched[0].id} AND legacy_d1_message_id IS NULL`;
      } else {
        await sql`INSERT INTO daki_private_messages
          (conversation_id, sender, message_text, telegram_message_id, legacy_d1_message_id, created_at)
          VALUES (${neonConversationId}, ${sender}, ${String(row.message_text ?? "")},
            ${row.telegram_message_id == null ? null : String(row.telegram_message_id)}, ${Number(row.id)}, ${safeCreatedAt})
          ON CONFLICT DO NOTHING`;
      }
    }
    cursor = Number(rows[rows.length - 1].id);
    await sql`UPDATE daki_private_conversation_migrations SET last_legacy_message_id=${cursor}, updated_at=NOW()
      WHERE system_scope=${scope} AND conversation_key=${String(conversationKey)}`;
    if (rows.length < 500) {
      await sql`UPDATE daki_private_conversation_migrations SET completed_at=NOW(), updated_at=NOW()
        WHERE system_scope=${scope} AND conversation_key=${String(conversationKey)}`;
      return;
    }
  }
}

export async function getNeonConversation(env, key, chatId, userId, connectionId, chatType) {
  if (String(chatType || "private") !== "private") {
    throw new TypeError("Neon private memory cannot store group conversations");
  }
  const scope = scopeFromKey(key);
  const sql = getSql(env);

  // Read the old D1 row before inserting so its history can be imported once.
  const legacy = env?.DB
    ? await env.DB.prepare("SELECT id FROM conversations WHERE conversation_key=?").bind(String(key)).first()
    : null;

  const inserted = await sql`
    INSERT INTO daki_private_conversations
      (system_scope, conversation_key, chat_id, user_id, business_connection_id, chat_type)
    VALUES
      (${scope}, ${String(key)}, ${String(chatId)}, ${String(userId)},
       ${connectionId ? String(connectionId) : null}, 'private')
    ON CONFLICT (system_scope, conversation_key)
    DO UPDATE SET updated_at = NOW()
    RETURNING id
  `;
  const id = inserted?.[0]?.id;
  if (id == null) throw new Error("Neon did not return a private conversation ID");

  if (legacy?.id != null) {
    await importLegacyMessages(env, sql, id, legacy.id, scope, key);
  }
  return { id: asNeonConversationId(id) };
}

export async function loadNeonHistory(env, conversationId, limit = HISTORY_LIMIT) {
  const id = parseNeonConversationId(conversationId);
  if (id == null) throw new TypeError("Expected a Neon conversation identifier");

  const requestedLimit = Math.trunc(Number(limit));
  const safeLimit = Number.isFinite(requestedLimit)
    ? Math.max(1, Math.min(HISTORY_LIMIT, requestedLimit))
    : HISTORY_LIMIT;

  const sql = getSql(env);
  const rows = await sql`
    SELECT sender, message_text
    FROM daki_private_messages
    WHERE conversation_id = ${id}
    ORDER BY id DESC
    LIMIT ${safeLimit}
  `;

  return rows.reverse().map(row => ({
    role: row.sender === "assistant" ? "assistant" : "user",
    content: row.message_text
  }));
}

export async function saveNeonMessage(env, conversationId, sender, content, messageId = null) {
  const id = parseNeonConversationId(conversationId);
  if (id == null) throw new TypeError("Expected a Neon conversation identifier");
  if (sender !== "user" && sender !== "assistant") throw new TypeError("Invalid memory sender");
  const sql = getSql(env);
  await sql`
    INSERT INTO daki_private_messages
      (conversation_id, sender, message_text, telegram_message_id)
    VALUES
      (${id}, ${sender}, ${String(content ?? "").slice(0, 4000)},
       ${messageId == null ? null : String(messageId)})
    ON CONFLICT DO NOTHING
  `;
  if (sender === "user" && messageId != null) {
    await sql`DELETE FROM daki_private_message_claims
      WHERE conversation_id=${id} AND telegram_message_id=${String(messageId)}`;
  }

  // Telegram Business keeps only the latest 20 messages and never more than 7 days.
  // The ordinary Bot conversation history is intentionally left unchanged.
  const scopeRows = await sql`SELECT system_scope FROM daki_private_conversations
    WHERE id=${id} LIMIT 1`;
  if (scopeRows?.[0]?.system_scope === "business") {
    await pruneBusinessConversationMessages(sql, id);
  }
}

// Apply the Business rolling retention policy to one conversation.
async function pruneBusinessConversationMessages(sql, conversationId) {
  await sql`WITH ranked AS (
    SELECT id, created_at,
      ROW_NUMBER() OVER (ORDER BY id DESC) AS position
    FROM daki_private_messages
    WHERE conversation_id=${conversationId}
  ), doomed AS (
    SELECT id FROM ranked
    WHERE position > 20 OR created_at < NOW() - INTERVAL '7 days'
  )
  DELETE FROM daki_private_messages messages
  USING doomed
  WHERE messages.id = doomed.id`;
}

// Periodic cleanup for all Business conversations, including inactive ones.
// The Bot scope is explicitly excluded through the conversation join.
export async function purgeExpiredBusinessMessages(env, limit = 1000) {
  const safeLimit = Math.max(1, Math.min(5000, Math.trunc(Number(limit) || 1000)));
  const sql = getSql(env);
  const rows = await sql`WITH ranked AS (
    SELECT messages.id, messages.created_at,
      ROW_NUMBER() OVER (
        PARTITION BY messages.conversation_id
        ORDER BY messages.id DESC
      ) AS position
    FROM daki_private_messages messages
    INNER JOIN daki_private_conversations conversations
      ON conversations.id = messages.conversation_id
    WHERE conversations.system_scope = 'business'
  ), expired AS (
    SELECT messages.id
    FROM daki_private_messages messages
    INNER JOIN daki_private_conversations conversations
      ON conversations.id = messages.conversation_id
    WHERE conversations.system_scope = 'business'
      AND messages.created_at < NOW() - INTERVAL '7 days'
    ORDER BY messages.created_at ASC
    LIMIT ${safeLimit}
  ), excess AS (
    SELECT id FROM ranked
    WHERE position > 20
    ORDER BY id ASC
    LIMIT ${safeLimit}
  ), doomed AS (
    SELECT id FROM expired
    UNION
    SELECT id FROM excess
  )
  DELETE FROM daki_private_messages messages
  USING doomed
  WHERE messages.id = doomed.id
  RETURNING messages.id`;
  return rows.length;
}

// Bot private conversations: delete each message 30 days after its own creation.
// Business has its separate 7-day / latest-20 policy above.
export async function purgeExpiredBotMessages(env, limit = 2000) {
  const safeLimit = Math.max(1, Math.min(5000, Math.trunc(Number(limit) || 2000)));
  const sql = getSql(env);
  const rows = await sql`WITH expired AS (
    SELECT messages.id
    FROM daki_private_messages messages
    INNER JOIN daki_private_conversations conversations
      ON conversations.id = messages.conversation_id
    WHERE conversations.system_scope = 'bot'
      AND messages.created_at < NOW() - INTERVAL '30 days'
    ORDER BY messages.created_at ASC
    LIMIT ${safeLimit}
  )
  DELETE FROM daki_private_messages messages
  USING expired
  WHERE messages.id = expired.id
  RETURNING messages.id`;
  return rows.length;
}

// Atomically claim a Telegram message before AI processing. Returns true only
// for the invocation that acquired the lease; duplicate/concurrent deliveries stop.
export async function purgeExpiredNeonMessageClaims(env, limit = 1000) {
  const safeLimit = Math.max(1, Math.min(5000, Math.trunc(Number(limit) || 1000)));
  const sql = getSql(env);
  const rows = await sql`WITH expired AS (
    SELECT ctid FROM daki_private_message_claims
    WHERE claimed_until <= NOW() ORDER BY claimed_until LIMIT ${safeLimit}
  ) DELETE FROM daki_private_message_claims claims
    USING expired WHERE claims.ctid=expired.ctid RETURNING 1`;
  return rows.length;
}

export async function claimNeonTelegramMessage(env, conversationId, messageId) {
  const id = parseNeonConversationId(conversationId);
  if (id == null) throw new TypeError("Expected a Neon conversation identifier");
  if (messageId == null) return true;
  const sql = getSql(env);
  const value = String(messageId);
  const rows = await sql`INSERT INTO daki_private_message_claims
      (conversation_id, telegram_message_id, claimed_until)
    SELECT ${id}, ${value}, NOW() + INTERVAL '15 minutes'
    WHERE NOT EXISTS (
      SELECT 1 FROM daki_private_messages
      WHERE conversation_id=${id} AND sender='user' AND telegram_message_id=${value}
    )
    ON CONFLICT (conversation_id, telegram_message_id)
    DO UPDATE SET claimed_until=EXCLUDED.claimed_until
      WHERE daki_private_message_claims.claimed_until <= NOW()
    RETURNING telegram_message_id`;
  return rows.length > 0;
}


export async function getNeonUserHistory(env, scope, userId, limit = 10) {
  if (scope !== "bot" && scope !== "business") throw new TypeError("Memory scope must be 'bot' or 'business'");
  const safeLimit = Math.max(1, Math.min(50, Number(limit) || 10));
  const sql = getSql(env);
  const conversations = await sql`
    SELECT id FROM daki_private_conversations
    WHERE system_scope = ${scope} AND user_id = ${String(userId)}
    ORDER BY updated_at DESC LIMIT 1
  `;
  if (!conversations.length) return [];
  return sql`
    SELECT sender, message_text, created_at
    FROM daki_private_messages
    WHERE conversation_id = ${conversations[0].id}
    ORDER BY id DESC LIMIT ${safeLimit}
  `.then(rows => rows.reverse());
}

export async function deleteNeonUserConversations(env, scope, userId) {
  if (scope !== "bot" && scope !== "business") throw new TypeError("Memory scope must be 'bot' or 'business'");
  const sql = getSql(env);
  const result = await sql`
    DELETE FROM daki_private_conversations
    WHERE system_scope = ${scope} AND user_id = ${String(userId)}
    RETURNING id
  `;
  return result.length;
}

export async function deleteNeonUserLongTermMemories(env, scope, userId) {
  if (scope !== "bot" && scope !== "business") throw new TypeError("Memory scope must be 'bot' or 'business'");
  const sql = getSql(env);
  const result = await sql`
    DELETE FROM daki_long_term_memories
    WHERE system_scope = ${scope} AND user_id = ${String(userId)}
    RETURNING id
  `;
  return result.length;
}

// Performs a real round-trip query; never returns the connection string.
export async function testNeonConnection(env) {
  const sql = getSql(env);
  const rows = await sql`SELECT 1 AS ok`;
  if (rows?.[0]?.ok !== 1) return false;
  // A successful TCP/HTTP query is not enough: verify the schema expected by DAKI.
  const schema = await sql`SELECT to_regclass('public.daki_private_conversations') AS conversations,
    to_regclass('public.daki_private_messages') AS messages,
    to_regclass('public.daki_long_term_memories') AS long_term_memories,
    to_regclass('public.daki_private_message_claims') AS message_claims,
    to_regclass('public.daki_private_conversation_migrations') AS conversation_migrations`;
  return Boolean(schema?.[0]?.conversations && schema?.[0]?.messages && schema?.[0]?.long_term_memories
    && schema?.[0]?.message_claims && schema?.[0]?.conversation_migrations);
}

// External-memory backup helpers. Export is bounded and strictly scope-filtered.
export async function exportNeonPrivateMemory(env, scope, limit = 5000) {
  if (scope !== "bot" && scope !== "business") throw new TypeError("Invalid memory scope");
  const safeLimit = Math.max(1, Math.min(5000, Math.trunc(Number(limit) || 5000)));
  const sql = getSql(env);
  const conversations = await sql`
    SELECT id, conversation_key, chat_id, user_id, business_connection_id, chat_type, created_at, updated_at
    FROM daki_private_conversations WHERE system_scope = ${scope}
    ORDER BY id LIMIT ${safeLimit + 1}
  `;
  if (conversations.length > safeLimit) throw new Error("Neon backup exceeds 5000 conversations; export is incomplete");
  const messages = [];
  for (const conversation of conversations) {
    const rows = await sql`
      SELECT sender, message_text, telegram_message_id, created_at
      FROM daki_private_messages WHERE conversation_id = ${conversation.id}
      ORDER BY id LIMIT ${safeLimit + 1}
    `;
    if (rows.length > safeLimit || messages.length + rows.length > safeLimit) {
      throw new Error("Neon backup exceeds 5000 messages; export is incomplete");
    }
    for (const row of rows) messages.push({ conversation_key: conversation.conversation_key, ...row });
  }
  const longTermMemories = await sql`SELECT user_id, memory_key, memory_text, created_at, updated_at
    FROM daki_long_term_memories WHERE system_scope = ${scope} ORDER BY id LIMIT ${safeLimit + 1}`;
  if (longTermMemories.length > safeLimit) throw new Error("Neon backup exceeds 5000 long-term memories; export is incomplete");
  return { conversations: conversations.map(({ id, ...row }) => row), messages, long_term_memories: longTermMemories };
}

export async function restoreNeonPrivateMemory(env, scope, data) {
  if (scope !== "bot" && scope !== "business") throw new TypeError("Invalid memory scope");
  if (!data || !Array.isArray(data.conversations) || !Array.isArray(data.messages) || !Array.isArray(data.long_term_memories || []) || data.conversations.length > 5000 || data.messages.length > 5000 || (data.long_term_memories || []).length > 5000) {
    throw new TypeError("Invalid or oversized Neon backup payload");
  }
  const sql = getSql(env);
  const ids = new Map();
  for (const row of data.conversations) {
    if (!row || typeof row.conversation_key !== "string" || scopeFromKey(row.conversation_key) !== scope) continue;
    const inserted = await sql`
      INSERT INTO daki_private_conversations
        (system_scope, conversation_key, chat_id, user_id, business_connection_id, chat_type, created_at, updated_at)
      VALUES (${scope}, ${row.conversation_key}, ${String(row.chat_id ?? "")}, ${String(row.user_id ?? "")},
        ${row.business_connection_id ?? null}, 'private', ${row.created_at ?? new Date().toISOString()}, ${row.updated_at ?? new Date().toISOString()})
      ON CONFLICT (system_scope, conversation_key) DO UPDATE SET updated_at = GREATEST(daki_private_conversations.updated_at, EXCLUDED.updated_at)
      RETURNING id
    `;
    if (inserted?.[0]?.id != null) ids.set(row.conversation_key, inserted[0].id);
  }
  let restored = 0;
  for (const row of data.messages) {
    const id = ids.get(row?.conversation_key);
    if (id == null || !["user", "assistant"].includes(row.sender) || typeof row.message_text !== "string") continue;
    await sql`INSERT INTO daki_private_messages (conversation_id, sender, message_text, telegram_message_id, created_at)
      SELECT ${id}, ${row.sender}, ${row.message_text.slice(0, 4000)}, ${row.telegram_message_id ?? null}, ${row.created_at ?? new Date().toISOString()}
      WHERE NOT EXISTS (SELECT 1 FROM daki_private_messages WHERE conversation_id=${id} AND sender=${row.sender} AND message_text=${row.message_text.slice(0,4000)} AND created_at=${row.created_at ?? new Date().toISOString()})`;
    restored++;
  }
  for (const row of (data.long_term_memories || [])) {
    if (!row || !row.user_id || !row.memory_key || typeof row.memory_text !== "string") continue;
    await sql`INSERT INTO daki_long_term_memories (system_scope,user_id,memory_key,memory_text,created_at,updated_at)
      VALUES (${scope},${String(row.user_id)},${String(row.memory_key)},${row.memory_text.slice(0,2000)},${row.created_at ?? new Date().toISOString()},${row.updated_at ?? new Date().toISOString()})
      ON CONFLICT (system_scope,user_id,memory_key) DO UPDATE SET memory_text=EXCLUDED.memory_text, updated_at=GREATEST(daki_long_term_memories.updated_at,EXCLUDED.updated_at)`;
    restored++;
  }
  return restored;
}

// Explicit long-term facts live separately from conversation messages and are
// never removed by the rolling 20-message context window.
export async function listNeonLongTermMemories(env, scope, userId, limit = 20) {
  if (scope !== "bot" && scope !== "business") throw new TypeError("Invalid memory scope");
  const safeLimit = Math.max(1, Math.min(50, Math.trunc(Number(limit) || 20)));
  const sql = getSql(env);
  return sql`SELECT memory_key, memory_text, updated_at FROM daki_long_term_memories
    WHERE system_scope = ${scope} AND user_id = ${String(userId)}
    ORDER BY updated_at DESC LIMIT ${safeLimit}`;
}
export async function upsertNeonLongTermMemory(env, scope, userId, memoryKey, memoryText) {
  if (scope !== "bot" && scope !== "business") throw new TypeError("Invalid memory scope");
  const sql = getSql(env);
  const rows = await sql`INSERT INTO daki_long_term_memories
    (system_scope, user_id, memory_key, memory_text)
    VALUES (${scope}, ${String(userId)}, ${String(memoryKey)}, ${String(memoryText)})
    ON CONFLICT (system_scope, user_id, memory_key)
    DO UPDATE SET memory_text = EXCLUDED.memory_text, updated_at = NOW()
    RETURNING memory_key, memory_text, updated_at`;
  return rows[0] || null;
}
export async function deleteNeonLongTermMemory(env, scope, userId, memoryKey) {
  if (scope !== "bot" && scope !== "business") throw new TypeError("Invalid memory scope");
  const sql = getSql(env);
  const rows = await sql`DELETE FROM daki_long_term_memories
    WHERE system_scope = ${scope} AND user_id = ${String(userId)} AND memory_key = ${String(memoryKey)}
    RETURNING memory_key`;
  return rows.length;
}
