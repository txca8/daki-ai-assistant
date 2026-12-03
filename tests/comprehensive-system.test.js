
import test from "node:test";
import assert from "node:assert/strict";

import { getD1 } from "../database/d1.js";
import {
  getSupabaseConfig,
  assertSupabaseScope,
  upsertUserProfile,
  getUserSettings,
  restoreSupabaseScopedData
} from "../database/supabase.js";
import { getNeonConfig } from "../database/neon.js";
import {
  getTursoConfig,
  loadTursoGroupMemory,
  restoreTursoGroupMemory
} from "../database/turso.js";
import {
  getMongoDBConfig,
  searchKnowledgeDocumentsByText
} from "../database/mongodb.js";
import {
  tokenizeKnowledgeText,
  expandKnowledgeQuery,
  buildKnowledgeTextFilter,
  rankKnowledgeDocumentsBM25
} from "../database/knowledge-search.js";
import {
  getQdrantConfig,
  searchQdrant,
  embedText,
  restoreQdrantPoints
} from "../memory/qdrant.js";
import {
  getTigrisConfig
} from "../config/tigris.js";
import {
  MEMORY_TTL_MS,
  getMemoryExpiry,
  isMemoryExpired
} from "../memory/memory-expiration.js";
import {
  assertMemoryScope
} from "../memory/memory-manager.js";
import {
  validateBackupSnapshot,
  filterBackupTablesForScope,
  filterBackupRowsForScope
} from "../shared/database-backup.js";

const originalFetch = globalThis.fetch;

function mockFetch(handler) {
  globalThis.fetch = handler;
}

function restoreFetch() {
  globalThis.fetch = originalFetch;
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" }
  });
}

// --------------------------------------------------
// 1. D1
// --------------------------------------------------

test("D1 rejects a missing database binding", () => {
  assert.throws(
    () => getD1({}),
    /Missing Cloudflare D1 binding/
  );
});

test("D1 returns the configured binding unchanged", () => {
  const binding = {
    prepare() {}
  };

  assert.equal(getD1({ DB: binding }), binding);
});

// --------------------------------------------------
// 2. Supabase configuration and scope isolation
// --------------------------------------------------

test("Supabase rejects missing configuration", () => {
  assert.throws(
    () => getSupabaseConfig({}),
    /SUPABASE_URL/
  );
});

test("Supabase accepts only bot and business scopes", () => {
  assert.equal(assertSupabaseScope("bot"), "bot");
  assert.equal(assertSupabaseScope("business"), "business");

  for (const scope of [
    "",
    "admin",
    "BOT",
    "telegram",
    null,
    undefined
  ]) {
    assert.throws(() => assertSupabaseScope(scope));
  }
});

test("Supabase user upsert includes the correct scope and conflict key", async () => {
  const calls = [];

  mockFetch(async (url, options) => {
    calls.push({
      url: String(url),
      options,
      body: JSON.parse(options.body)
    });

    return jsonResponse([{ telegram_user_id: "123" }]);
  });

  try {
    await upsertUserProfile(
      {
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_SECRET_KEY: "test-secret"
      },
      "business",
      {
        telegram_user_id: 123,
        username: "test"
      }
    );

    assert.equal(calls.length, 1);
    assert.match(
      calls[0].url,
      /on_conflict=system_scope%2Ctelegram_user_id/
    );
    assert.equal(calls[0].body.system_scope, "business");
    assert.equal(calls[0].body.telegram_user_id, "123");
    assert.equal(
      calls[0].options.method,
      "POST"
    );
  } finally {
    restoreFetch();
  }
});

test("Supabase settings reads include the requested scope", async () => {
  let requestedUrl = "";

  mockFetch(async url => {
    requestedUrl = String(url);
    return jsonResponse([]);
  });

  try {
    await getUserSettings(
      {
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_SECRET_KEY: "test-secret"
      },
      "bot",
      "12345"
    );

    assert.match(
      requestedUrl,
      /system_scope=eq\.bot/
    );
    assert.match(
      requestedUrl,
      /telegram_user_id=eq\.12345/
    );
  } finally {
    restoreFetch();
  }
});

test("Supabase rejects cross-scope restore before making requests", async () => {
  let requestCount = 0;

  mockFetch(async () => {
    requestCount++;
    return jsonResponse([]);
  });

  try {
    await assert.rejects(
      () => restoreSupabaseScopedData(
        {
          SUPABASE_URL: "https://example.supabase.co",
          SUPABASE_SECRET_KEY: "test-secret"
        },
        "bot",
        {
          daki_user_profiles: [
            {
              system_scope: "business",
              telegram_user_id: "123"
            }
          ]
        }
      ),
      /cross-scope/
    );

    assert.equal(requestCount, 0);
  } finally {
    restoreFetch();
  }
});

test("Supabase rejects invalid settings payloads", async () => {
  const { saveUserSettings } = await import("../database/supabase.js");

  await assert.rejects(
    () => saveUserSettings(
      {},
      "bot",
      "123",
      ["not", "an", "object"]
    ),
    /settings must be a JSON object/
  );
});

// --------------------------------------------------
// 3. Neon
// --------------------------------------------------

test("Neon rejects missing database connection string", () => {
  assert.throws(
    () => getNeonConfig({}),
    /NEON_DATABASE_URL/
  );
});

test("Neon accepts a configured database connection string", () => {
  const config = getNeonConfig({
    NEON_DATABASE_URL: "postgresql://example"
  });

  assert.equal(
    config.connectionString,
    "postgresql://example"
  );
});

// --------------------------------------------------
// 4. Turso group memory
// --------------------------------------------------

test("Turso rejects missing configuration", () => {
  assert.throws(
    () => getTursoConfig({}),
    /TURSO/
  );
});

test("Turso converts libsql URL to HTTPS", () => {
  const config = getTursoConfig({
    TURSO_DATABASE_URL: "libsql://example.turso.io",
    TURSO_AUTH_TOKEN: "test-token"
  });

  assert.equal(
    config.url,
    "https://example.turso.io"
  );

  assert.equal(
    config.authToken,
    "test-token"
  );
});

test("Turso rejects invalid memory scope before connecting", async () => {
  await assert.rejects(
    () => loadTursoGroupMemory(
      {},
      "invalid",
      "123"
    ),
    /Invalid system scope/
  );
});

test("Turso restore rejects invalid scope before connecting", async () => {
  await assert.rejects(
    () => restoreTursoGroupMemory(
      {},
      "invalid",
      []
    ),
    /Invalid system scope/
  );
});

test("Turso memory reads enforce scope, group and 30-day expiry in SQL", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(
    new URL("../database/turso.js", import.meta.url),
    "utf8"
  );

  assert.match(
    source,
    /WHERE system_scope=\? AND group_id=\?/
  );

  assert.match(
    source,
    /created_at > strftime\('%Y-%m-%dT%H:%M:%fZ','now','-30 days'\)/
  );
});

// --------------------------------------------------
// 5. MongoDB and knowledge search
// --------------------------------------------------

test("MongoDB rejects missing connection URI", () => {
  assert.throws(
    () => getMongoDBConfig({}),
    /MONGODB_URI/
  );
});

test("MongoDB uses the expected default database", () => {
  const config = getMongoDBConfig({
    MONGODB_URI: "mongodb+srv://example"
  });

  assert.equal(config.database, "daki");
});

test("MongoDB text search rejects invalid scope before connecting", async () => {
  await assert.rejects(
    () => searchKnowledgeDocumentsByText(
      {},
      "invalid",
      "test query"
    ),
    /explicit system_scope/
  );
});

test("Knowledge search rejects invalid scope filters", () => {
  assert.throws(
    () => buildKnowledgeTextFilter(
      "invalid",
      "test query"
    )
  );
});

test("Knowledge search creates a scoped text filter", () => {
  const filter = buildKnowledgeTextFilter(
    "bot",
    "German grammar"
  );

  assert.ok(filter);
  assert.equal(filter.system_scope, "bot");
});

test("Knowledge tokenizer returns tokens", () => {
  const tokens = tokenizeKnowledgeText(
    "German language learning"
  );

  assert.ok(Array.isArray(tokens));
  assert.ok(tokens.length > 0);
});

test("Knowledge query expansion returns searchable terms", () => {
  const terms = expandKnowledgeQuery(
    "German grammar"
  );

  assert.ok(Array.isArray(terms));
  assert.ok(terms.length > 0);
});

test("BM25 ranks a more relevant document higher", () => {
  const documents = [
    {
      title: "German grammar",
      body: "German grammar cases and articles",
      keywords: ["grammar", "German"],
      graph: []
    },
    {
      title: "Cooking recipes",
      body: "Food and cooking instructions",
      keywords: ["food"],
      graph: []
    }
  ];

  const results = rankKnowledgeDocumentsBM25(
    documents,
    "German grammar",
    5
  );

  assert.ok(results.length > 0);
  assert.equal(results[0].title, "German grammar");
});

test("BM25 respects the requested result limit", () => {
  const documents = Array.from(
    { length: 20 },
    (_, index) => ({
      title: `German grammar ${index}`,
      body: "German grammar learning",
      keywords: ["German", "grammar"],
      graph: []
    })
  );

  const results = rankKnowledgeDocumentsBM25(
    documents,
    "German grammar",
    3
  );

  assert.ok(results.length <= 3);
});

// --------------------------------------------------
// 6. Qdrant
// --------------------------------------------------

test("Qdrant rejects missing configuration", () => {
  assert.throws(
    () => getQdrantConfig({}),
    /QDRANT_URL/
  );
});

test("Qdrant accepts valid configuration", () => {
  const config = getQdrantConfig({
    QDRANT_URL: "https://example.qdrant.io/",
    QDRANT_API_KEY: "test-key"
  });

  assert.equal(
    config.url,
    "https://example.qdrant.io"
  );

  assert.equal(
    config.apiKey,
    "test-key"
  );
});

test("Qdrant search clamps the requested limit and sends its filter", async () => {
  let requestBody;
  let requestUrl;

  mockFetch(async (url, options) => {
    requestUrl = String(url);
    requestBody = JSON.parse(options.body);

    return jsonResponse({
      result: {
        points: []
      }
    });
  });

  try {
    await searchQdrant(
      {
        QDRANT_URL: "https://example.qdrant.io",
        QDRANT_API_KEY: "test-key"
      },
      "daki_knowledge",
      [0.1, 0.2],
      500,
      {
        must: [
          {
            key: "system_scope",
            match: { value: "bot" }
          }
        ]
      }
    );

    assert.match(
      requestUrl,
      /points\/search/
    );

    assert.equal(requestBody.limit, 50);
    assert.equal(
      requestBody.filter.must[0].key,
      "system_scope"
    );
    assert.equal(
      requestBody.filter.must[0].match.value,
      "bot"
    );
  } finally {
    restoreFetch();
  }
});

test("Qdrant rejects deletion without explicit scope", async () => {
  const { deleteQdrantSource } = await import("../memory/qdrant.js");

  await assert.rejects(
    () => deleteQdrantSource(
      {},
      "daki_knowledge",
      "source-1",
      "invalid"
    ),
    /explicit system scope/
  );
});

test("Qdrant restore rejects cross-scope points before connecting", async () => {
  let requestCount = 0;

  mockFetch(async () => {
    requestCount++;
    return jsonResponse({});
  });

  try {
    await assert.rejects(
      () => restoreQdrantPoints(
        {
          QDRANT_URL: "https://example.qdrant.io",
          QDRANT_API_KEY: "test-key"
        },
        "daki_knowledge",
        "bot",
        [
          {
            id: "point-1",
            vector: [0.1, 0.2],
            payload: {
              system_scope: "business"
            }
          }
        ]
      ),
      /cross-scope/
    );

    assert.equal(requestCount, 0);
  } finally {
    restoreFetch();
  }
});

test("Qdrant embedding remains disabled without explicit model", async () => {
  let aiCalled = false;

  await assert.rejects(
    () => embedText(
      {
        AI: {
          async run() {
            aiCalled = true;
          }
        }
      },
      "test text"
    ),
    /Embedding model is not configured/
  );

  assert.equal(aiCalled, false);
});

// --------------------------------------------------
// 7. Tigris
// --------------------------------------------------

test("Tigris rejects missing configuration", () => {
  assert.throws(
    () => getTigrisConfig({}),
    /Tigris is not configured/
  );
});

test("Tigris accepts complete HTTPS configuration", () => {
  const config = getTigrisConfig({
    TIGRIS_ENDPOINT: "https://t3.storage.dev",
    TIGRIS_BUCKET: "test-bucket",
    TIGRIS_ACCESS_KEY_ID: "test-access",
    TIGRIS_SECRET_ACCESS_KEY: "test-secret"
  });

  assert.equal(
    config.endpoint,
    "https://t3.storage.dev"
  );

  assert.equal(
    config.bucket,
    "test-bucket"
  );
});

test("Tigris rejects non-HTTPS endpoints", () => {
  assert.throws(
    () => getTigrisConfig({
      TIGRIS_ENDPOINT: "http://example.com",
      TIGRIS_BUCKET: "test",
      TIGRIS_ACCESS_KEY_ID: "test",
      TIGRIS_SECRET_ACCESS_KEY: "test"
    }),
    /HTTPS/
  );
});

// --------------------------------------------------
// 8. Memory expiration and isolation
// --------------------------------------------------

test("Memory scopes accept only bot and business", () => {
  assert.equal(assertMemoryScope("bot"), "bot");
  assert.equal(assertMemoryScope("business"), "business");

  assert.throws(
    () => assertMemoryScope("admin")
  );
});

test("Memory expires exactly 30 days after creation", () => {
  const created = new Date(
    "2026-01-01T00:00:00.000Z"
  );

  const expiry = new Date(
    "2026-01-31T00:00:00.000Z"
  );

  assert.equal(
    MEMORY_TTL_MS,
    30 * 24 * 60 * 60 * 1000
  );

  assert.equal(
    getMemoryExpiry(created).getTime(),
    expiry.getTime()
  );

  assert.equal(
    isMemoryExpired(
      created,
      new Date(expiry.getTime() - 1)
    ),
    false
  );

  assert.equal(
    isMemoryExpired(created, expiry),
    true
  );
});

test("Memory expiry rejects invalid creation timestamps", () => {
  assert.throws(
    () => getMemoryExpiry("invalid-date")
  );
});

// --------------------------------------------------
// 9. Backup validation and isolation
// --------------------------------------------------

test("Backup filters bot conversations from business conversations", () => {
  const rows = [
    { id: 1, conversation_key: "bot:123" },
    { id: 2, conversation_key: "business:123" },
    { id: 3, conversation_key: "chat:123" }
  ];

  const botRows = filterBackupRowsForScope(
    "conversations",
    rows,
    "bot"
  );

  const businessRows = filterBackupRowsForScope(
    "conversations",
    rows,
    "business"
  );

  assert.deepEqual(
    botRows.map(row => row.id),
    [1, 3]
  );

  assert.deepEqual(
    businessRows.map(row => row.id),
    [2]
  );
});

test("Backup filters messages using their parent conversations", () => {
  const context = {
    tables: {
      conversations: [
        {
          id: 1,
          conversation_key: "bot:123"
        },
        {
          id: 2,
          conversation_key: "business:123"
        }
      ]
    }
  };

  const messages = [
    { id: 10, conversation_id: 1 },
    { id: 20, conversation_id: 2 },
    { id: 30, conversation_id: 999 }
  ];

  const botMessages = filterBackupRowsForScope(
    "messages",
    messages,
    "bot",
    context
  );

  assert.deepEqual(
    botMessages.map(row => row.id),
    [10]
  );
});

test("Business backup excludes unscoped legacy tables", () => {
  const tables = [
    "users",
    "messages",
    "system_users",
    "system_learning_profiles"
  ];

  const filtered = filterBackupTablesForScope(
    tables,
    "business"
  );

  assert.equal(filtered.includes("users"), false);
  assert.equal(filtered.includes("system_users"), true);
  assert.equal(filtered.includes("messages"), true);
});

test("Backup rejects invalid scope", () => {
  assert.throws(
    () => filterBackupTablesForScope(
      ["users"],
      "invalid"
    )
  );
});

function validExternalBackupSections() {
  const scope = "bot";
  return {
    external_supabase: { scope, unavailable: [], data: {
      daki_user_profiles: [], daki_group_profiles: [], daki_user_settings: [],
      daki_group_settings: [], daki_usage_counters: []
    } },
    external_memory: { scope, unavailable: [], neon: { conversations: [], messages: [], long_term_memories: [] }, turso: [] },
    external_knowledge: { scope, unavailable: [], mongodb: [], qdrant: [] }
  };
}

test("Backup validation rejects incomplete snapshots", () => {
  const backup = {
    app: "DAKI",
    schema_version: 1,
    tables: {
      users: []
    },
    row_counts: {
      users: 0
    },
    truncated_tables: ["users"]
  };

  assert.throws(
    () => validateBackupSnapshot(
      backup,
      ["users"]
    ),
    /غير مكتملة/
  );
});

test("Backup validation accepts a valid minimal snapshot", () => {
  const backup = {
    app: "DAKI",
    schema_version: 1,
    tables: {
      users: [
        {
          id: 1,
          username: "test"
        }
      ]
    },
    row_counts: {
      users: 1
    },
    truncated_tables: [],
    ...validExternalBackupSections()
  };

  assert.equal(
    validateBackupSnapshot(
      backup,
      ["users"]
    ),
    true
  );
});

test("Backup validation rejects mismatched row counts", () => {
  const backup = {
    app: "DAKI",
    schema_version: 1,
    tables: {
      users: [
        {
          id: 1
        }
      ]
    },
    row_counts: {
      users: 2
    },
    truncated_tables: [],
    ...validExternalBackupSections()
  };

  assert.throws(
    () => validateBackupSnapshot(
      backup,
      ["users"]
    ),
    /عداد سجلات/
  );
});

test("Backup validation rejects unexpected tables", () => {
  const backup = {
    app: "DAKI",
    schema_version: 1,
    tables: {
      secret_table: []
    },
    row_counts: {
      secret_table: 0
    },
    truncated_tables: [],
    ...validExternalBackupSections()
  };

  assert.throws(
    () => validateBackupSnapshot(
      backup,
      ["users"]
    ),
    /غير مسموح/
  );
});
