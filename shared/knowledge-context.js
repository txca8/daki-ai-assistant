// Scope-isolated knowledge pipeline: MongoDB stores canonical source documents.
// Qdrant vectors are an optional derived index and require an explicitly approved model.
import { ensureKnowledgeIndexes, upsertKnowledgeDocument, searchKnowledgeDocuments, searchKnowledgeDocumentsByText, deleteKnowledgeDocument,
  queueKnowledgeVectorDelete, listPendingKnowledgeVectorDeletes, completeKnowledgeVectorDelete, recordKnowledgeVectorDeleteFailure,
  queueKnowledgeVectorUpsert, listPendingKnowledgeVectorUpserts, completeKnowledgeVectorUpsert, recordKnowledgeVectorUpsertFailure } from "../database/mongodb.js";
import { embedText, ensureQdrantCollection, upsertQdrantPoints, searchQdrant, deleteQdrantSource } from "../memory/qdrant.js";
import { knowledgeDocumentsEnabled, knowledgeStoresEnabled, knowledgeEmbeddingEnabled } from "./knowledge-config.js";

const COLLECTION = "daki_knowledge";

async function stablePointId(scope, sourceId) {
  const bytes = new TextEncoder().encode(`${scope}:${sourceId}`);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).slice(0, 16);
  digest[6] = (digest[6] & 0x0f) | 0x50;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = [...digest].map(v => v.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}

export async function upsertKnowledgeEntry(env, scope, document) {
  if (!["bot", "business"].includes(scope)) throw new TypeError("Invalid knowledge scope");
  if (!knowledgeDocumentsEnabled(env)) throw new Error("MongoDB is required to store knowledge documents");
  const sourceId = String(document?.source_id || "");
  const content = String(document?.content || document?.text || "").trim();
  if (!sourceId || !content) throw new TypeError("Knowledge entry requires source_id and content");
  await ensureKnowledgeIndexes(env);
  await upsertKnowledgeDocument(env, { ...document, source_id: sourceId, system_scope: scope, content });
  await completeKnowledgeVectorDelete(env, scope, sourceId).catch(() => {});

  // MongoDB remains useful without a vector model. Indexing is opt-in and never
  // silently selects a model or consumes Workers AI quota.
  if (!knowledgeEmbeddingEnabled(env)) {
    return { source_id: sourceId, system_scope: scope, vector_indexed: false, reason: "embedding_not_approved_or_configured" };
  }

  await queueKnowledgeVectorUpsert(env, scope, sourceId);
  try {
    const vector = await embedText(env, content);
    await ensureQdrantCollection(env, COLLECTION, vector.length);
    await upsertQdrantPoints(env, COLLECTION, [{
      id: await stablePointId(scope, sourceId), vector,
      payload: { source_id: sourceId, system_scope: scope, domain: String(document.domain || "general"), category: String(document.category || "general") }
    }]);
    await completeKnowledgeVectorUpsert(env, scope, sourceId);
    return { source_id: sourceId, system_scope: scope, vector_indexed: true };
  } catch (error) {
    await recordKnowledgeVectorUpsertFailure(env, scope, sourceId, error).catch(() => {});
    throw new Error(`Knowledge source saved in MongoDB; Qdrant indexing queued for retry: ${String(error?.message || error).slice(0, 180)}`);
  }
}

export async function retrieveKnowledgeContext(env, scope, queryText, limit = 4) {
  if (!['bot', 'business'].includes(scope)) throw new TypeError('Invalid knowledge scope');
  const query = String(queryText || '').trim();
  if (!query || !knowledgeDocumentsEnabled(env)) return '';

  const render = documents => documents.map(doc => String(doc.content || doc.text || '').trim().slice(0, 1800))
    .filter(Boolean).join('\n\n').slice(0, 6000);

  // Prefer semantic retrieval only when the owner explicitly configured a model.
  if (knowledgeEmbeddingEnabled(env)) {
    try {
      const vector = await embedText(env, query);
      const result = await searchQdrant(env, COLLECTION, vector, limit, {
        must: [{ key: 'system_scope', match: { value: scope } }]
      });
      const hits = result?.result || [];
      const ids = [...new Set(hits.map(hit => String(hit?.payload?.source_id || '')).filter(Boolean))];
      if (ids.length) {
        const documents = await searchKnowledgeDocuments(env, {
          query: { system_scope: scope, source_id: { $in: ids }, active: { $ne: false } }, limit: ids.length
        });
        const byId = new Map(documents.map(doc => [String(doc.source_id), doc]));
        const ordered = ids.map(id => byId.get(id)).filter(Boolean);
        if (ordered.length) return render(ordered);
      }
    } catch (error) {
      console.error('DAKI semantic knowledge retrieval failed; trying MongoDB text search:', String(error?.message || error).slice(0, 220));
    }
  }

  // MongoDB provides the primary no-embedding path: multilingual query expansion
  // plus BM25 ranking over bounded, scope-filtered candidates.
  try {
    return render(await searchKnowledgeDocumentsByText(env, scope, query, limit));
  } catch (error) {
    console.error('DAKI MongoDB text knowledge retrieval skipped:', String(error?.message || error).slice(0, 220));
    return '';
  }
}

// Delete the scoped source document and its vector index. The MongoDB source is
// removed first; if Qdrant deletion fails, retrieval still filters missing docs.
export async function deleteKnowledgeEntry(env, scope, sourceId) {
  if (!["bot", "business"].includes(scope)) throw new TypeError("Invalid knowledge scope");
  if (!knowledgeDocumentsEnabled(env)) throw new Error("MongoDB is required for knowledge deletion");
  await completeKnowledgeVectorUpsert(env, scope, sourceId).catch(() => {});
  await queueKnowledgeVectorDelete(env, scope, sourceId);
  let deleted;
  try {
    deleted = await deleteKnowledgeDocument(env, scope, sourceId);
  } catch (error) {
    await completeKnowledgeVectorDelete(env, scope, sourceId).catch(() => {});
    throw error;
  }
  if (!knowledgeStoresEnabled(env)) {
    return { deleted: Number(deleted?.deletedCount || 0), source_id: String(sourceId), system_scope: scope, vector_deleted: false, cleanup_pending: true };
  }
  try {
    await deleteQdrantSource(env, COLLECTION, sourceId, scope);
    await completeKnowledgeVectorDelete(env, scope, sourceId);
  } catch (error) {
    await recordKnowledgeVectorDeleteFailure(env, scope, sourceId, error).catch(() => {});
    return { deleted: Number(deleted?.deletedCount || 0), source_id: String(sourceId), system_scope: scope, vector_deleted: false, cleanup_pending: true };
  }
  return { deleted: Number(deleted?.deletedCount || 0), source_id: String(sourceId), system_scope: scope, vector_deleted: true, cleanup_pending: false };
}

export async function retryPendingKnowledgeVectorDeletes(env, limit = 100) {
  const pending = await listPendingKnowledgeVectorDeletes(env, limit);
  let completed = 0, failed = 0;
  for (const item of pending) {
    try {
      await deleteQdrantSource(env, COLLECTION, item.source_id, item.system_scope);
      await completeKnowledgeVectorDelete(env, item.system_scope, item.source_id);
      completed++;
    } catch (error) {
      await recordKnowledgeVectorDeleteFailure(env, item.system_scope, item.source_id, error).catch(() => {});
      failed++;
    }
  }
  return { attempted: pending.length, completed, failed };
}


export async function retryPendingKnowledgeVectorUpserts(env, limit = 20) {
  if (!knowledgeEmbeddingEnabled(env)) return { attempted: 0, completed: 0, failed: 0, disabled: true };
  const pending = await listPendingKnowledgeVectorUpserts(env, limit);
  let completed = 0, failed = 0;
  for (const item of pending) {
    try {
      const docs = await searchKnowledgeDocuments(env, {
        query: { system_scope: item.system_scope, source_id: String(item.source_id) }, limit: 1
      });
      const doc = docs[0];
      if (!doc) {
        await completeKnowledgeVectorUpsert(env, item.system_scope, item.source_id);
        completed++;
        continue;
      }
      const content = String(doc.content || doc.text || "").trim();
      if (!content) throw new Error("Canonical knowledge document has no content");
      const vector = await embedText(env, content);
      await ensureQdrantCollection(env, COLLECTION, vector.length);
      await upsertQdrantPoints(env, COLLECTION, [{
        id: await stablePointId(item.system_scope, item.source_id), vector,
        payload: { source_id: String(item.source_id), system_scope: item.system_scope,
          domain: String(doc.domain || "general"), category: String(doc.category || "general") }
      }]);
      await completeKnowledgeVectorUpsert(env, item.system_scope, item.source_id);
      completed++;
    } catch (error) {
      await recordKnowledgeVectorUpsertFailure(env, item.system_scope, item.source_id, error).catch(() => {});
      failed++;
    }
  }
  return { attempted: pending.length, completed, failed, disabled: false };
}
