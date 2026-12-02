
import test from "node:test";
import assert from "node:assert/strict";

import { getD1 } from "../database/d1.js";
import {
  getSupabaseConfig,
  assertSupabaseScope
} from "../database/supabase.js";
import { getNeonConfig } from "../database/neon.js";
import { getTursoConfig } from "../database/turso.js";
import { getMongoDBConfig } from "../database/mongodb.js";
import { getQdrantConfig, embedText } from "../memory/qdrant.js";
import { getTigrisConfig } from "../config/tigris.js";
import {
  MEMORY_TTL_MS,
  getMemoryExpiry,
  isMemoryExpired
} from "../memory/memory-expiration.js";
import {
  assertMemoryScope
} from "../memory/memory-manager.js";

test("D1 requires a valid DB binding", () => {
  assert.throws(() => getD1({}), /DB/);

  const binding = { prepare() {} };
  assert.equal(getD1({ DB: binding }), binding);
});

test("Supabase requires URL and secret key", () => {
  assert.throws(() => getSupabaseConfig({}), /SUPABASE_URL/);

  const config = getSupabaseConfig({
    SUPABASE_URL: "https://example.supabase.co/",
    SUPABASE_SECRET_KEY: "test-secret"
  });

  assert.equal(config.url, "https://example.supabase.co");
  assert.equal(config.key, "test-secret");
});

test("Supabase accepts only bot and business scopes", () => {
  assert.equal(assertSupabaseScope("bot"), "bot");
  assert.equal(assertSupabaseScope("business"), "business");

  for (const invalid of ["", "admin", "BOT", null, undefined]) {
    assert.throws(() => assertSupabaseScope(invalid));
  }
});

test("Neon requires a database connection string", () => {
  assert.throws(() => getNeonConfig({}), /NEON_DATABASE_URL/);

  assert.equal(
    getNeonConfig({
      NEON_DATABASE_URL: "postgresql://example"
    }).connectionString,
    "postgresql://example"
  );
});

test("Turso converts libsql URL to HTTPS", () => {
  const config = getTursoConfig({
    TURSO_DATABASE_URL: "libsql://example.turso.io",
    TURSO_AUTH_TOKEN: "test-token"
  });

  assert.equal(config.url, "https://example.turso.io");
  assert.equal(config.authToken, "test-token");
});

test("MongoDB requires a URI and defaults to daki database", () => {
  assert.throws(() => getMongoDBConfig({}), /MONGODB_URI/);

  const config = getMongoDBConfig({
    MONGODB_URI: "mongodb+srv://example",
  });

  assert.equal(config.uri, "mongodb+srv://example");
  assert.equal(config.database, "daki");
});

test("Qdrant requires URL and API key", () => {
  assert.throws(() => getQdrantConfig({}), /QDRANT_URL/);

  const config = getQdrantConfig({
    QDRANT_URL: "https://example.qdrant.io/",
    QDRANT_API_KEY: "test-key"
  });

  assert.equal(config.url, "https://example.qdrant.io");
  assert.equal(config.apiKey, "test-key");
});

test("Embedding inference remains disabled without explicit model", async () => {
  await assert.rejects(
    () => embedText({}, "test knowledge"),
    /Embedding model is not configured/
  );
});

test("Tigris requires HTTPS and complete credentials", () => {
  assert.throws(
    () => getTigrisConfig({}),
    /Tigris is not configured/
  );

  const config = getTigrisConfig({
    TIGRIS_ENDPOINT: "https://t3.storage.dev",
    TIGRIS_BUCKET: "test-bucket",
    TIGRIS_ACCESS_KEY_ID: "test-access",
    TIGRIS_SECRET_ACCESS_KEY: "test-secret"
  });

  assert.equal(config.endpoint, "https://t3.storage.dev");
  assert.equal(config.bucket, "test-bucket");

  assert.throws(() => getTigrisConfig({
    TIGRIS_ENDPOINT: "http://example.com",
    TIGRIS_BUCKET: "test",
    TIGRIS_ACCESS_KEY_ID: "test",
    TIGRIS_SECRET_ACCESS_KEY: "test"
  }), /HTTPS/);
});

test("Memory expiration is exactly 30 days from creation", () => {
  const createdAt = new Date("2026-01-01T00:00:00.000Z");
  const expected = new Date("2026-01-31T00:00:00.000Z");

  assert.equal(MEMORY_TTL_MS, 30 * 24 * 60 * 60 * 1000);
  assert.equal(getMemoryExpiry(createdAt).toISOString(), expected.toISOString());

  assert.equal(
    isMemoryExpired(createdAt, new Date("2026-01-30T23:59:59.999Z")),
    false
  );

  assert.equal(
    isMemoryExpired(createdAt, expected),
    true
  );
});

test("Invalid memory creation timestamps are rejected", () => {
  assert.throws(() => getMemoryExpiry("not-a-date"));
});

test("Long-term memory accepts only bot and business scopes", () => {
  assert.equal(assertMemoryScope("bot"), "bot");
  assert.equal(assertMemoryScope("business"), "business");

  assert.throws(() => assertMemoryScope("admin"));
  assert.throws(() => assertMemoryScope("telegram"));
});
