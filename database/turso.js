// Turso/libSQL HTTP adapter for group memory. No Node sockets required.
const schemaInitializations = new WeakMap();
export function getTursoConfig(env) {
  const url = String(env?.TURSO_DATABASE_URL || '').replace(/\/$/, '');
  const authToken = String(env?.TURSO_AUTH_TOKEN || '');
  if (!url || !authToken) throw new Error('Turso is not configured: TURSO_DATABASE_URL and TURSO_AUTH_TOKEN are required');
  return { url: url.replace(/^libsql:/, 'https:'), authToken };
}
function encodeArg(value) {
  if (value === null || value === undefined) return { type: 'null' };
  if (typeof value === 'number') return Number.isInteger(value) ? { type: 'integer', value: String(value) } : { type: 'float', value };
  if (typeof value === 'boolean') return { type: 'integer', value: value ? '1' : '0' };
  return { type: 'text', value: String(value) };
}
export async function tursoExecute(env, sql, args = []) {
  const { url, authToken } = getTursoConfig(env);
  const response = await fetch(`${url}/v2/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${authToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests: [
      { type: 'execute', stmt: { sql, args: args.map(encodeArg) } },
      { type: 'close' }
    ] })
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body?.results?.[0]?.type === 'error') {
    throw new Error(`Turso request failed (${response.status}): ${String(body?.results?.[0]?.error?.message || body?.error || 'unknown error').slice(0, 300)}`);
  }
  const result = body?.results?.[0]?.response?.result;
  if (!result) throw new Error('Turso returned an invalid libSQL response');
  const columns = result.cols?.map(c => c.name) || [];
  const rows = (result.rows || []).map(row => Object.fromEntries(row.map((cell, i) => [columns[i], cell?.value ?? null])));
  return { rows, rowsAffected: result.affected_row_count || 0, lastInsertRowid: result.last_insert_rowid || null };
}
export async function initializeTursoGroupMemory(env) {
  if (!env || typeof env !== 'object') throw new TypeError('Turso environment is required');
  const pending = schemaInitializations.get(env);
  if (pending) return pending;
  const initialization = (async () => {
  await tursoExecute(env, `CREATE TABLE IF NOT EXISTS daki_group_memory (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    system_scope TEXT NOT NULL CHECK(system_scope IN ('bot','business')),
    group_id TEXT NOT NULL,
    user_id TEXT,
    sender TEXT NOT NULL DEFAULT 'user',
    message_text TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    legacy_message_id TEXT,
    telegram_message_id TEXT
  )`);
  await tursoExecute(env, "ALTER TABLE daki_group_memory ADD COLUMN legacy_message_id TEXT").catch(error => {
    if (!String(error?.message || error).toLowerCase().includes("duplicate column")) throw error;
  });
  await tursoExecute(env, "ALTER TABLE daki_group_memory ADD COLUMN telegram_message_id TEXT").catch(error => {
    if (!String(error?.message || error).toLowerCase().includes("duplicate column")) throw error;
  });
  await tursoExecute(env, "CREATE UNIQUE INDEX IF NOT EXISTS idx_daki_group_memory_legacy ON daki_group_memory(system_scope,legacy_message_id)");
  await tursoExecute(env, "CREATE INDEX IF NOT EXISTS idx_daki_group_memory_telegram_id ON daki_group_memory(system_scope,group_id,telegram_message_id,sender) WHERE telegram_message_id IS NOT NULL");
  await tursoExecute(env, `CREATE TABLE IF NOT EXISTS daki_group_memory_migrations (
    system_scope TEXT NOT NULL CHECK(system_scope IN ('bot','business')),
    group_id TEXT NOT NULL,
    completed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    PRIMARY KEY(system_scope,group_id)
  )`);
  // Upgrade installations created by the earlier schema without losing rows.
  await tursoExecute(env, "ALTER TABLE daki_group_memory ADD COLUMN sender TEXT NOT NULL DEFAULT 'user'").catch(error => {
    if (!String(error?.message || error).toLowerCase().includes("duplicate column")) throw error;
  });
  await tursoExecute(env, `CREATE INDEX IF NOT EXISTS idx_daki_group_memory_lookup ON daki_group_memory(system_scope,group_id,id DESC)`);
  await tursoExecute(env, `CREATE TABLE IF NOT EXISTS daki_group_memory_delete_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT, memory_id INTEGER NOT NULL UNIQUE,
    attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, queued_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  )`);
  await tursoExecute(env, `CREATE TABLE IF NOT EXISTS daki_group_message_claims (
    system_scope TEXT NOT NULL CHECK(system_scope IN ('bot','business')),
    group_id TEXT NOT NULL,
    telegram_message_id TEXT NOT NULL,
    claimed_until TEXT NOT NULL,
    PRIMARY KEY(system_scope,group_id,telegram_message_id)
  )`);
  await tursoExecute(env, "CREATE INDEX IF NOT EXISTS idx_daki_group_message_claims_expiry ON daki_group_message_claims(claimed_until)");
  })();
  schemaInitializations.set(env, initialization);
  try { await initialization; } catch (error) { schemaInitializations.delete(env); throw error; }
}
export async function saveTursoGroupMemory(env, scope, groupId, userId, messageText, sender = "user", telegramMessageId = null) {
  if (!['bot','business'].includes(scope)) throw new TypeError('Invalid system scope');
  if (!['user','assistant'].includes(sender)) throw new TypeError('Invalid memory sender');
  const result = await tursoExecute(env, 'INSERT OR IGNORE INTO daki_group_memory(system_scope,group_id,user_id,sender,message_text,telegram_message_id) VALUES(?,?,?,?,?,?)', [scope, groupId, userId, sender, String(messageText).slice(0,4000), telegramMessageId == null ? null : String(telegramMessageId)]);
  if (sender === 'user' && telegramMessageId != null) {
    await tursoExecute(env, 'DELETE FROM daki_group_message_claims WHERE system_scope=? AND group_id=? AND telegram_message_id=?', [scope, groupId, String(telegramMessageId)]);
  }
  return result;
}

// Atomic 15-minute lease: concurrent Telegram deliveries cannot both enter AI.
export async function claimTursoTelegramMessage(env, scope, groupId, telegramMessageId) {
  if (!['bot','business'].includes(scope)) throw new TypeError('Invalid system scope');
  if (telegramMessageId == null) return true;
  await initializeTursoGroupMemory(env);
  const value = String(telegramMessageId);
  const result = await tursoExecute(env, `INSERT INTO daki_group_message_claims
    (system_scope,group_id,telegram_message_id,claimed_until)
    SELECT ?,?,?,datetime('now','+15 minutes')
    WHERE NOT EXISTS (SELECT 1 FROM daki_group_memory
      WHERE system_scope=? AND group_id=? AND sender='user' AND telegram_message_id=?)
    ON CONFLICT(system_scope,group_id,telegram_message_id)
    DO UPDATE SET claimed_until=datetime('now','+15 minutes')
      WHERE julianday(daki_group_message_claims.claimed_until) <= julianday('now')
    RETURNING telegram_message_id`, [scope, groupId, value, scope, groupId, value]);
  return result.rows.length > 0;
}
export async function loadTursoGroupMemory(env, scope, groupId, limit = 20, userId = null) {
  if (!['bot','business'].includes(scope)) throw new TypeError('Invalid system scope');
  const n = Math.max(1, Math.min(100, Number(limit) || 20));
  // Group chat history is private to the member who generated it. Never
  // include another member's messages or legacy rows with unknown ownership.
  if (userId == null || String(userId).trim() === '') return [];
  const r = await tursoExecute(env, `SELECT id,user_id,sender,message_text,created_at FROM daki_group_memory WHERE system_scope=? AND group_id=? AND user_id=? AND created_at > strftime('%Y-%m-%dT%H:%M:%fZ','now','-30 days') ORDER BY id DESC LIMIT ${n}`, [scope, groupId, String(userId)]);
  return r.rows.reverse();
}
// One-time, idempotent import of old D1 group messages into Turso.
export async function importLegacyTursoGroupMemory(env, scope, groupId, rows, complete = true) {
  if (!["bot", "business"].includes(scope)) throw new TypeError("Invalid system scope");
  if (!Array.isArray(rows) || rows.length > 5000) throw new TypeError("Invalid legacy group history");
  await initializeTursoGroupMemory(env);
  const group = String(groupId);
  const marker = await tursoExecute(env, "SELECT group_id FROM daki_group_memory_migrations WHERE system_scope=? AND group_id=? LIMIT 1", [scope, group]);
  if (marker.rows.length) return 0;
  let imported = 0;
  for (const row of rows) {
    if (row?.id == null || !["user", "assistant"].includes(row.sender) || typeof row.message_text !== "string") continue;
    const result = await tursoExecute(env, `INSERT OR IGNORE INTO daki_group_memory
      (system_scope,group_id,user_id,sender,message_text,created_at,legacy_message_id,telegram_message_id)
      VALUES(?,?,?,?,?,?,?,?)`, [scope, group, null, row.sender, row.message_text.slice(0,4000), row.created_at || new Date().toISOString(), String(row.id), row.telegram_message_id == null ? null : String(row.telegram_message_id)]);
    imported += Number(result.rowsAffected || 0);
  }
  if (complete) await tursoExecute(env, "INSERT OR IGNORE INTO daki_group_memory_migrations(system_scope,group_id) VALUES(?,?)", [scope, group]);
  return imported;
}

// Expired rows are queued before deletion; failures remain retryable.
export async function purgeExpiredTursoGroupMemory(env, batchSize = 200) {
  await initializeTursoGroupMemory(env);
  const limit = Math.max(1, Math.min(1000, Math.trunc(Number(batchSize) || 200)));
  await tursoExecute(env, "DELETE FROM daki_group_message_claims WHERE julianday(claimed_until) <= julianday('now')");

  // Queue first so an interrupted or failed delete remains visible for retry.
  await tursoExecute(env, `INSERT OR IGNORE INTO daki_group_memory_delete_queue(memory_id)
    SELECT id FROM daki_group_memory
    WHERE created_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now','-30 days')`);

  const before = await tursoExecute(env,
    `SELECT COUNT(*) AS count FROM daki_group_memory_delete_queue`);
  const queued = Number(before.rows?.[0]?.count || 0);
  if (!queued) return { deleted: 0, failed: 0, queued: 0 };

  // Delete a bounded batch in one database statement instead of issuing up to
  // three HTTP requests per row. The queue is cleared only for rows no longer
  // present in the memory table; failed rows stay queued for the next cron run.
  let removed;
  try {
    removed = await tursoExecute(env, `DELETE FROM daki_group_memory
      WHERE id IN (SELECT memory_id FROM daki_group_memory_delete_queue ORDER BY id LIMIT ${limit})`);
    await tursoExecute(env, `DELETE FROM daki_group_memory_delete_queue
      WHERE memory_id NOT IN (SELECT id FROM daki_group_memory)`);
  } catch (error) {
    // Queue entries survive failed deletes and carry a retry count without storing message content.
    await tursoExecute(env, `UPDATE daki_group_memory_delete_queue
      SET attempts=attempts+1,last_error=? WHERE memory_id IN
      (SELECT memory_id FROM daki_group_memory_delete_queue ORDER BY id LIMIT ${limit})`,
      [String(error?.message || error).slice(0, 240)]).catch(() => {});
    throw error;
  }
  const remaining = await tursoExecute(env,
    `SELECT COUNT(*) AS count FROM daki_group_memory_delete_queue`);
  const left = Number(remaining.rows?.[0]?.count || 0);
  return { deleted: Number(removed?.rowsAffected || 0), failed: left, queued };
}

export async function testTursoConnection(env) {
  // Read-only diagnostic: never create or alter production tables.
  const result = await tursoExecute(env, `SELECT name FROM sqlite_master
    WHERE type='table' AND name IN (
      'daki_group_memory',
      'daki_group_memory_migrations',
      'daki_group_memory_delete_queue',
      'daki_group_message_claims'
    )`);

  const found = new Set(
    (result.rows || []).map(row => String(row.name || ''))
  );

  return [
    'daki_group_memory',
    'daki_group_memory_migrations',
    'daki_group_memory_delete_queue',
    'daki_group_message_claims'
  ].every(name => found.has(name));
}

// Export and merge-restore only one system namespace; no queue internals are exported.
export async function exportTursoGroupMemory(env, scope, limit = 5000) {
  if (scope !== 'bot' && scope !== 'business') throw new TypeError('Invalid system scope');
  await initializeTursoGroupMemory(env);
  const safeLimit = Math.max(1, Math.min(5000, Math.trunc(Number(limit) || 5000)));
  const result = await tursoExecute(env, `SELECT system_scope,group_id,user_id,sender,message_text,created_at
    FROM daki_group_memory WHERE system_scope=? ORDER BY id LIMIT ${safeLimit + 1}`, [scope]);
  if (result.rows.length > safeLimit) throw new Error('Turso backup exceeds 5000 group-memory rows; export is incomplete');
  return result.rows;
}
export async function restoreTursoGroupMemory(env, scope, rows) {
  if (scope !== 'bot' && scope !== 'business') throw new TypeError('Invalid system scope');
  if (!Array.isArray(rows) || rows.length > 5000) throw new TypeError('Invalid or oversized Turso backup payload');
  await initializeTursoGroupMemory(env);
  let restored = 0;
  for (const row of rows) {
    if (!row || row.system_scope !== scope || !row.group_id || !['user','assistant'].includes(row.sender) || typeof row.message_text !== 'string') continue;
    await tursoExecute(env, `INSERT INTO daki_group_memory(system_scope,group_id,user_id,sender,message_text,created_at)
      SELECT ?,?,?,?,?,? WHERE NOT EXISTS (
        SELECT 1 FROM daki_group_memory WHERE system_scope=? AND group_id=? AND sender=? AND message_text=? AND created_at=?
      )`, [scope, row.group_id, row.user_id ?? null, row.sender, row.message_text.slice(0,4000), row.created_at,
        scope, row.group_id, row.sender, row.message_text.slice(0,4000), row.created_at]);
    restored++;
  }
  const groups = [...new Set(rows.filter(row => row?.system_scope === scope && row?.group_id).map(row => String(row.group_id)))];
  for (const group of groups) await tursoExecute(env, "INSERT OR IGNORE INTO daki_group_memory_migrations(system_scope,group_id) VALUES(?,?)", [scope, group]);
  return restored;
}
