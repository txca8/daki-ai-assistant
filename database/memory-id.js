// Pure identifier helpers shared by the runtime and tests; accepts the descriptor
// returned by getNeonConversation as well as the raw prefixed ID.
export function isNeonConversationId(value) {
  const id = value && typeof value === "object" && !Array.isArray(value) ? value.id : value;
  return typeof id === "string" && /^neon:\d+$/.test(id);
}


export function parseTursoConversationId(value) {
  const id = value && typeof value === "object" && !Array.isArray(value) ? value.id : value;
  if (typeof id !== "string") return null;
  const match = /^turso:(bot|business):(.+)$/.exec(id);
  return match ? { scope: match[1], groupId: match[2] } : null;
}
