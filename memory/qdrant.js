// Qdrant REST adapter. Embeddings are supplied by the caller; no paid model is assumed.
export function getQdrantConfig(env) {
  const url = String(env?.QDRANT_URL || '').replace(/\/$/, '');
  const apiKey = String(env?.QDRANT_API_KEY || '');
  if (!url || !apiKey) throw new Error('Qdrant is not configured: QDRANT_URL and QDRANT_API_KEY are required');
  return { url, apiKey };
}
async function qdrantRequest(env, path, method = 'GET', body) {
  const { url, apiKey } = getQdrantConfig(env);
  const response = await fetch(`${url}${path}`, { method, headers: { 'api-key': apiKey, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Qdrant ${method} failed (${response.status}): ${String(data?.status?.error || 'request failed').slice(0,300)}`);
  return data;
}
export async function ensureQdrantCollection(env, collection, vectorSize, distance = 'Cosine') {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(collection)) throw new TypeError('Invalid Qdrant collection name');
  if (!Number.isInteger(vectorSize) || vectorSize < 1) throw new TypeError('Invalid vector size');
  try {
    const existing = await qdrantRequest(env, `/collections/${encodeURIComponent(collection)}`);
    const existingSize = existing?.result?.config?.params?.vectors?.size;
    if (Number.isInteger(existingSize) && existingSize !== vectorSize) {
      throw new Error(`Qdrant collection vector size mismatch: existing=${existingSize}, requested=${vectorSize}. Do not recreate the collection automatically.`);
    }
    return existing;
  } catch (error) {
    if (!String(error.message).includes('(404)')) throw error;
    return qdrantRequest(env, `/collections/${encodeURIComponent(collection)}`, 'PUT', { vectors: { size: vectorSize, distance } });
  }
}
export async function upsertQdrantPoints(env, collection, points) {
  if (!Array.isArray(points) || !points.length) return null;
  for (const point of points) if (!point?.id || !Array.isArray(point.vector) || !point.payload) throw new TypeError('Each Qdrant point requires id, vector and payload');
  return qdrantRequest(env, `/collections/${encodeURIComponent(collection)}/points?wait=true`, 'PUT', { points: points.map(p => ({ id: p.id, vector: p.vector, payload: p.payload })) });
}
export async function searchQdrant(env, collection, vector, limit = 5, filter) {
  if (!Array.isArray(vector) || !vector.length) throw new TypeError('Embedding vector is required');
  return qdrantRequest(env, `/collections/${encodeURIComponent(collection)}/points/search`, 'POST', { vector, limit: Math.max(1,Math.min(50,Number(limit)||5)), with_payload: true, ...(filter ? { filter } : {}) });
}
export async function deleteQdrantSource(env, collection, sourceId, scope) {
  if (!['bot', 'business'].includes(scope)) throw new TypeError('Deleting Qdrant knowledge requires an explicit system scope');
  return qdrantRequest(env, `/collections/${encodeURIComponent(collection)}/points/delete?wait=true`, 'POST', {
    filter: { must: [
      { key: 'source_id', match: { value: String(sourceId) } },
      { key: 'system_scope', match: { value: scope } }
    ] }
  });
}
export async function testQdrantConnection(env) {
  const data = await qdrantRequest(env, '/collections');
  return Array.isArray(data?.result?.collections);
}

// Embeddings are opt-in because Workers AI model usage may be billable.
// Set QDRANT_EMBEDDING_MODEL only after approving its current price/allowance.
export async function embedText(env, text) {
  const model = String(env?.QDRANT_EMBEDDING_MODEL || "");
  if (!model) throw new Error("Embedding model is not configured; no paid model will be selected automatically");
  if (!env?.AI?.run) throw new Error("Workers AI binding is unavailable");
  const result = await env.AI.run(model, { text: [String(text).slice(0, 12000)] });
  const vector = result?.data?.[0] || result?.result?.data?.[0] || result?.embeddings?.[0];
  if (!Array.isArray(vector) || !vector.length || vector.some(value => !Number.isFinite(value))) throw new Error("Embedding model returned an invalid vector");
  return vector;
}

// Export and restore only points tagged with the requested DAKI system scope.
export async function exportQdrantPoints(env, collection, scope, limit = 5000) {
  if (!["bot", "business"].includes(scope)) throw new TypeError("Invalid Qdrant scope");
  try { await qdrantRequest(env, `/collections/${encodeURIComponent(collection)}`); }
  catch (error) { if (String(error?.message || error).includes("(404)")) return []; throw error; }
  const safeLimit = Math.max(1, Math.min(5000, Math.trunc(Number(limit) || 5000)));
  const points = [];
  let offset;
  while (points.length <= safeLimit) {
    const body = { limit: Math.min(256, safeLimit + 1 - points.length), with_payload: true, with_vector: true,
      filter: { must: [{ key: "system_scope", match: { value: scope } }] }, ...(offset === undefined ? {} : { offset }) };
    const page = await qdrantRequest(env, `/collections/${encodeURIComponent(collection)}/points/scroll`, "POST", body);
    const batch = page?.result?.points;
    if (!Array.isArray(batch)) throw new Error("Qdrant returned an invalid scroll response");
    points.push(...batch);
    if (points.length > safeLimit) throw new Error("Qdrant backup exceeds 5000 points; export is incomplete");
    offset = page?.result?.next_page_offset;
    if (offset === null || offset === undefined || !batch.length) break;
  }
  return points.map(point => ({ id: point.id, vector: point.vector, payload: point.payload }));
}

export async function restoreQdrantPoints(env, collection, scope, points) {
  if (!["bot", "business"].includes(scope) || !Array.isArray(points) || points.length > 5000) throw new TypeError("Invalid Qdrant backup payload");
  if (!points.length) return 0;
  const vectorSize = points[0]?.vector?.length;
  for (const point of points) {
    if (!point || !point.id || !Array.isArray(point.vector) || !point.vector.length ||
        point.vector.length !== vectorSize || point.vector.some(value => !Number.isFinite(value)) ||
        !point.payload || point.payload.system_scope !== scope) {
      throw new Error("Qdrant backup contains invalid, inconsistent, or cross-scope points");
    }
  }
  // A valid backup may be restored into a fresh Qdrant account. Create the
  // collection only when absent; ensureQdrantCollection refuses dimension drift.
  await ensureQdrantCollection(env, collection, vectorSize);
  for (let i = 0; i < points.length; i += 100) await upsertQdrantPoints(env, collection, points.slice(i, i + 100));
  return points.length;
}
