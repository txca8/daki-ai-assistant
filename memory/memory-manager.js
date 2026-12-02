// Long-term memory is deliberately separate from the rolling 20-message context.
// Memories are explicit, editable records; ordinary chat is never auto-promoted.

export const MEMORY_SCOPES = Object.freeze(["bot", "business"]);
export function assertMemoryScope(scope) {
  if (!MEMORY_SCOPES.includes(scope)) throw new TypeError("Memory scope must be exactly 'bot' or 'business'");
  return scope;
}
function validOwner(ownerId) {
  const value = String(ownerId ?? "").trim();
  if (!value || value.length > 128) throw new TypeError("A valid Telegram owner ID is required");
  return value;
}
export async function listLongTermMemories(env, scope, ownerId, limit = 20) {
  assertMemoryScope(scope);
  const { listNeonLongTermMemories } = await import("../database/neon.js");
  return listNeonLongTermMemories(env, scope, validOwner(ownerId), limit);
}
export async function getLongTermMemoryContext(env, scope, ownerId, limit = 20) {
  const rows = await listLongTermMemories(env, scope, ownerId, limit);
  return rows.map(row => `- ${String(row.memory_text).slice(0, 1200)}`).join("\n").slice(0, 6000);
}
export async function rememberLongTermFact(env, scope, ownerId, memoryKey, memoryText) {
  assertMemoryScope(scope);
  const owner = validOwner(ownerId);
  const key = String(memoryKey ?? "").trim();
  const value = String(memoryText ?? "").trim();
  if (!key || key.length > 120 || !value || value.length > 2000) throw new TypeError("Memory key (1-120) and text (1-2000) are required");
  const { upsertNeonLongTermMemory } = await import("../database/neon.js");
  return upsertNeonLongTermMemory(env, scope, owner, key, value);
}
export async function forgetLongTermFact(env, scope, ownerId, memoryKey) {
  assertMemoryScope(scope);
  const key = String(memoryKey ?? "").trim();
  if (!key || key.length > 120) throw new TypeError("A valid memory key is required");
  const { deleteNeonLongTermMemory } = await import("../database/neon.js");
  return deleteNeonLongTermMemory(env, scope, validOwner(ownerId), key);
}
