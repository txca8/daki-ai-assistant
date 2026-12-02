// Readiness predicates are deliberately split: MongoDB can accept canonical
// documents without activating Qdrant or paying for embedding inference.
export function knowledgeDocumentsEnabled(env) {
  return Boolean(env?.MONGODB_URI);
}

export function knowledgeStoresEnabled(env) {
  return knowledgeDocumentsEnabled(env) && Boolean(env?.QDRANT_URL && env?.QDRANT_API_KEY);
}

export function knowledgeEmbeddingEnabled(env) {
  // Explicit double opt-in: a configured model name alone must never trigger inference.
  return knowledgeStoresEnabled(env) && env?.QDRANT_EMBEDDING_ENABLED === "true" && Boolean(env?.QDRANT_EMBEDDING_MODEL && env?.AI?.run);
}
