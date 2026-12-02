// MongoDB adapter for Cloudflare Workers using the official Node.js driver.
// The Worker compatibility date enables nodejs_compat; connections are short-lived
// per operation (a Durable Object can be added later if connection reuse is needed).
import { MongoClient } from "mongodb";
import { buildKnowledgeTextFilter, rankKnowledgeDocumentsBM25 } from "./knowledge-search.js";
export { buildKnowledgeTextFilter } from "./knowledge-search.js";

export function getMongoDBConfig(env) {
  const uri = String(env?.MONGODB_URI || "");
  if (!uri) throw new Error("MongoDB is not configured: MONGODB_URI is required");
  return { uri, database: String(env?.MONGODB_DATABASE || "daki") };
}

export async function withMongoDB(env, operation) {
  const { uri, database } = getMongoDBConfig(env);
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000, connectTimeoutMS: 8000, maxPoolSize: 2 });
  try {
    await client.connect();
    return await operation(client.db(database));
  } finally {
    await client.close().catch(() => {});
  }
}

export async function ensureKnowledgeIndexes(env, collection = "knowledge") {
  return withMongoDB(env, async db => {
    await db.collection(collection).createIndexes([
      { key: { system_scope: 1, source_id: 1 }, name: "scope_source_id", unique: true },
      { key: { system_scope: 1, domain: 1, category: 1, updated_at: -1 }, name: "scope_domain_category_updated" }
    ]);
    await db.collection("knowledge_vector_delete_queue").createIndex({ system_scope: 1, source_id: 1 }, { unique: true, name: "scope_source_delete_queue" });
    await db.collection("knowledge_vector_upsert_queue").createIndex({ system_scope: 1, source_id: 1 }, { unique: true, name: "scope_source_upsert_queue" });
  });
}

export async function upsertKnowledgeDocument(env, document, collection = "knowledge") {
  if (!document || typeof document !== "object" || Array.isArray(document) || !document.source_id || !["bot", "business"].includes(document.system_scope))
    throw new TypeError("Knowledge document requires source_id and an explicit system_scope");
  const { created_at, ...fields } = document;
  const safe = { ...fields, source_id: String(document.source_id), updated_at: new Date() };
  return withMongoDB(env, db => db.collection(collection).updateOne(
    { system_scope: safe.system_scope, source_id: safe.source_id },
    { $set: safe, $setOnInsert: { created_at: created_at || new Date() } }, { upsert: true }
  ));
}

export async function searchKnowledgeDocuments(env, { domain, category, query = {}, limit = 20 } = {}, collection = "knowledge") {
  const filter = { ...query };
  if (!["bot", "business"].includes(filter.system_scope)) throw new TypeError("Knowledge search requires an explicit system_scope");
  if (domain) filter.domain = String(domain);
  if (category) filter.category = String(category);
  return withMongoDB(env, db => db.collection(collection).find(filter).sort({ updated_at: -1 })
    .limit(Math.max(1, Math.min(100, Number(limit) || 20))).toArray());
}


export async function searchKnowledgeDocumentsByText(env, scope, queryText, limit = 8, collection = 'knowledge') {
  const filter = buildKnowledgeTextFilter(scope, queryText);
  if (!filter) return [];
  const safeLimit = Math.max(1, Math.min(100, Math.trunc(Number(limit) || 8)));
  return withMongoDB(env, async db => {
    // Bound candidate retrieval before BM25 ranking to keep Worker CPU and memory predictable.
    const rows = await db.collection(collection).find(filter).sort({ updated_at: -1 })
      .limit(Math.min(500, Math.max(40, safeLimit * 20))).toArray();
    return rankKnowledgeDocumentsBM25(rows, queryText, safeLimit);
  });
}

export async function testMongoDBConnection(env) {
  return withMongoDB(env, async db => { await db.command({ ping: 1 }); return true; });
}

// Bounded, scope-isolated knowledge backup helpers.
export async function exportKnowledgeDocuments(env, scope, limit = 5000, collection = "knowledge") {
  if (!["bot", "business"].includes(scope)) throw new TypeError("Invalid knowledge scope");
  const safeLimit = Math.max(1, Math.min(5000, Math.trunc(Number(limit) || 5000)));
  return withMongoDB(env, async db => {
    const rows = await db.collection(collection).find({ system_scope: scope }).sort({ _id: 1 }).limit(safeLimit + 1).toArray();
    if (rows.length > safeLimit) throw new Error("MongoDB knowledge backup exceeds 5000 documents; export is incomplete");
    return rows.map(({ _id, ...row }) => row);
  });
}

export async function restoreKnowledgeDocuments(env, scope, documents, collection = "knowledge") {
  if (!["bot", "business"].includes(scope) || !Array.isArray(documents) || documents.length > 5000) throw new TypeError("Invalid MongoDB knowledge backup payload");
  if (documents.some(document => !document || document.system_scope !== scope || !document.source_id)) {
    throw new Error("MongoDB backup contains invalid or cross-scope knowledge");
  }
  if (!documents.length) return 0;
  await ensureKnowledgeIndexes(env, collection);
  return withMongoDB(env, async db => {
    const operations = documents.map(document => {
      const { created_at, ...fields } = document;
      const safe = { ...fields, source_id: String(document.source_id), updated_at: document.updated_at || new Date() };
      return { updateOne: { filter: { system_scope: scope, source_id: safe.source_id },
        update: { $set: safe, $setOnInsert: { created_at: created_at || new Date() } }, upsert: true } };
    });
    const result = await db.collection(collection).bulkWrite(operations, { ordered: true });
    return Number(result.upsertedCount || 0) + Number(result.modifiedCount || 0);
  });
}


export async function deleteKnowledgeDocument(env, scope, sourceId, collection = "knowledge") {
  if (!["bot", "business"].includes(scope)) throw new TypeError("Knowledge deletion requires an explicit system_scope");
  if (!String(sourceId || "")) throw new TypeError("source_id is required");
  return withMongoDB(env, db => db.collection(collection).deleteOne({ system_scope: scope, source_id: String(sourceId) }));
}


// MongoDB outbox for Qdrant cleanup. Failed vector deletion remains retryable.
export async function queueKnowledgeVectorDelete(env, scope, sourceId, reason = "source_deleted") {
  if (!["bot", "business"].includes(scope) || !String(sourceId || "")) throw new TypeError("Scoped source ID is required");
  await ensureKnowledgeIndexes(env);
  return withMongoDB(env, db => db.collection("knowledge_vector_delete_queue").updateOne(
    { system_scope: scope, source_id: String(sourceId) },
    { $set: { last_error: null, updated_at: new Date() }, $setOnInsert: { reason, attempts: 0, created_at: new Date() } },
    { upsert: true }
  ));
}

export async function listPendingKnowledgeVectorDeletes(env, limit = 100) {
  const safeLimit = Math.max(1, Math.min(500, Math.trunc(Number(limit) || 100)));
  return withMongoDB(env, db => db.collection("knowledge_vector_delete_queue")
    .find({}).sort({ created_at: 1 }).limit(safeLimit).toArray());
}

export async function completeKnowledgeVectorDelete(env, scope, sourceId) {
  if (!["bot", "business"].includes(scope)) throw new TypeError("Invalid knowledge scope");
  return withMongoDB(env, db => db.collection("knowledge_vector_delete_queue").deleteOne({ system_scope: scope, source_id: String(sourceId) }));
}

export async function recordKnowledgeVectorDeleteFailure(env, scope, sourceId, error) {
  if (!["bot", "business"].includes(scope)) throw new TypeError("Invalid knowledge scope");
  return withMongoDB(env, db => db.collection("knowledge_vector_delete_queue").updateOne(
    { system_scope: scope, source_id: String(sourceId) },
    { $inc: { attempts: 1 }, $set: { last_error: String(error?.message || error).slice(0, 240), updated_at: new Date() } }
  ));
}


// Retryable outbox for MongoDB -> Qdrant indexing. The canonical document remains in MongoDB.
export async function queueKnowledgeVectorUpsert(env, scope, sourceId) {
  if (!["bot", "business"].includes(scope) || !String(sourceId || "")) throw new TypeError("Scoped source ID is required");
  await ensureKnowledgeIndexes(env);
  return withMongoDB(env, db => db.collection("knowledge_vector_upsert_queue").updateOne(
    { system_scope: scope, source_id: String(sourceId) },
    { $set: { updated_at: new Date(), last_error: null }, $setOnInsert: { attempts: 0, created_at: new Date() } },
    { upsert: true }
  ));
}

export async function listPendingKnowledgeVectorUpserts(env, limit = 50) {
  const safeLimit = Math.max(1, Math.min(200, Math.trunc(Number(limit) || 50)));
  return withMongoDB(env, db => db.collection("knowledge_vector_upsert_queue")
    .find({}).sort({ created_at: 1 }).limit(safeLimit).toArray());
}

export async function completeKnowledgeVectorUpsert(env, scope, sourceId) {
  if (!["bot", "business"].includes(scope)) throw new TypeError("Invalid knowledge scope");
  return withMongoDB(env, db => db.collection("knowledge_vector_upsert_queue").deleteOne({ system_scope: scope, source_id: String(sourceId) }));
}

export async function recordKnowledgeVectorUpsertFailure(env, scope, sourceId, error) {
  if (!["bot", "business"].includes(scope)) throw new TypeError("Invalid knowledge scope");
  return withMongoDB(env, db => db.collection("knowledge_vector_upsert_queue").updateOne(
    { system_scope: scope, source_id: String(sourceId) },
    { $inc: { attempts: 1 }, $set: { last_error: String(error?.message || error).slice(0, 240), updated_at: new Date() } }
  ));
    }
