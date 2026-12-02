// Safe readiness diagnostics: reports presence only, never values or secrets.
const REQUIRED = Object.freeze({
  d1: ["DB"],
  supabase: ["SUPABASE_URL", "SUPABASE_SECRET_KEY"],
  neon: ["NEON_DATABASE_URL"],
  turso: ["TURSO_DATABASE_URL", "TURSO_AUTH_TOKEN"],
  mongodb: ["MONGODB_URI"],
  tigris: ["TIGRIS_ENDPOINT", "TIGRIS_BUCKET", "TIGRIS_ACCESS_KEY_ID", "TIGRIS_SECRET_ACCESS_KEY"],
  qdrant: ["QDRANT_URL", "QDRANT_API_KEY"]
});
export function getServiceReadiness(env) {
  return Object.fromEntries(Object.entries(REQUIRED).map(([service, names]) => {
    const missing = names.filter(name => env?.[name] == null || String(env[name]).trim() === "");
    return [service, { configured: missing.length === 0, missing }];
  }));
}


// Live, secret-safe checks. Embedding inference is intentionally excluded because
// it consumes Workers AI allocation and must not run as an unapproved health probe.
export async function testConfiguredServices(env) {
  const checks = {};
  const jobs = {
    d1: async () => { const row = await env.DB.prepare("SELECT 1 AS ok").first(); return Number(row?.ok) === 1; },
    supabase: async () => (await import("../database/supabase.js")).testSupabaseConnection(env),
    neon: async () => (await import("../database/neon.js")).testNeonConnection(env),
    turso: async () => (await import("../database/turso.js")).testTursoConnection(env),
    mongodb: async () => (await import("../database/mongodb.js")).testMongoDBConnection(env),
    qdrant: async () => (await import("../memory/qdrant.js")).testQdrantConnection(env),
    tigris: async () => (await import("../storage/tigris.js")).testTigrisConnection(env)
  };
  const readiness = getServiceReadiness(env);
  for (const [name, run] of Object.entries(jobs)) {
    if (!readiness[name]?.configured) { checks[name] = { configured: false, connected: false, missing: readiness[name]?.missing || [] }; continue; }
    try { checks[name] = { configured: true, connected: Boolean(await run()) }; }
    catch (error) { checks[name] = { configured: true, connected: false, error: "connection_or_schema_check_failed" }; }
  }
  return checks;
}
