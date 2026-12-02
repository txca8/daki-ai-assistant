
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  MEMORY_TTL_MS,
  getMemoryExpiry,
  isMemoryExpired
} from "../memory/memory-expiration.js";

import {
  embedText,
  restoreQdrantPoints
} from "../memory/qdrant.js";

import {
  loadTursoGroupMemory
} from "../database/turso.js";

import {
  searchKnowledgeDocumentsByText
} from "../database/mongodb.js";

const read = path =>
  readFileSync(new URL(path, import.meta.url), "utf8");

const tursoSource = read("../database/turso.js");
const mongoSource = read("../database/mongodb.js");
const qdrantSource = read("../memory/qdrant.js");
const backupSource = read("../shared/database-backup.js");

test("Group memory expires exactly 30 days after creation", () => {
  assert.equal(MEMORY_TTL_MS, 30 * 24 * 60 * 60 * 1000);

  const created = new Date("2026-01-01T12:00:00.000Z");
  const expiry = new Date("2026-01-31T12:00:00.000Z");

  assert.equal(getMemoryExpiry(created).getTime(), expiry.getTime());

  assert.equal(
    isMemoryExpired(created, new Date(expiry.getTime() - 1)),
    false
  );

  assert.equal(isMemoryExpired(created, expiry), true);
});

test("Memory expiry is based on creation time, not update time", () => {
  assert.match(
    read("../memory/memory-expiration.js"),
    /getMemoryExpiry\(createdAt\)/
  );

  assert.match(
    read("../memory/memory-expiration.js"),
    /timestamp \+ MEMORY_TTL_MS/
  );
});

test("Turso reads only recent group messages", async () => {
  assert.match(
    tursoSource,
    /created_at > strftime\('%Y-%m-%dT%H:%M:%fZ','now','-30 days'\)/
  );

  assert.match(
    tursoSource,
    /WHERE system_scope=\? AND group_id=\?/
  );

  await assert.rejects(
    () => loadTursoGroupMemory({}, "invalid", "123"),
    /Invalid system scope/
  );
});

test("Turso expiration cleanup queues rows before deleting them", () => {
  assert.match(
    tursoSource,
    /INSERT OR IGNORE INTO daki_group_memory_delete_queue/
  );

  assert.match(
    tursoSource,
    /created_at <= strftime/
  );

  assert.match(
    tursoSource,
    /attempts=attempts\+1/
  );
});

test("Qdrant embedding requires explicit model configuration", async () => {
  await assert.rejects(
    () => embedText({}, "test"),
    /Embedding model is not configured/
  );
});

test("Qdrant restore rejects cross-scope points before connecting", async () => {
  await assert.rejects(
    () => restoreQdrantPoints(
      {},
      "daki_knowledge",
      "bot",
      [{
        id: "point-1",
        vector: [0.1, 0.2],
        payload: { system_scope: "business" }
      }]
    ),
    /cross-scope/
  );
});

test("Qdrant restore rejects oversized backup payloads", async () => {
  await assert.rejects(
    () => restoreQdrantPoints(
      {},
      "daki_knowledge",
      "bot",
      new Array(5001)
    ),
    /Invalid Qdrant backup payload/
  );
});

test("Qdrant search and backup operations have bounded limits", () => {
  assert.match(
    qdrantSource,
    /Math\.min\(50,Number\(limit\)\|\|5\)/
  );

  assert.match(
    qdrantSource,
    /Math\.min\(5000/
  );

  assert.match(
    qdrantSource,
    /i \+= 100/
  );
});

test("MongoDB knowledge search requires a valid scoped query", async () => {
  await assert.rejects(
    () => searchKnowledgeDocumentsByText(
      {},
      "invalid",
      "test"
    ),
    /Knowledge search requires an explicit system_scope/
  );
});

test("MongoDB BM25 candidate retrieval is bounded", () => {
  assert.match(
    mongoSource,
    /rankKnowledgeDocumentsBM25\(rows, queryText, safeLimit\)/
  );

  assert.match(
    mongoSource,
    /\.limit\(Math\.min\(500, Math\.max\(40, safeLimit \* 20\)\)\)/
  );
});

test("MongoDB backup and restore enforce document limits", () => {
  assert.match(
    mongoSource,
    /documents\.length > 5000/
  );

  assert.match(
    mongoSource,
    /documents\.some/
  );

  assert.match(
    mongoSource,
    /document\.system_scope !== scope/
  );
});

test("Backup validation rejects incomplete snapshots", () => {
  assert.match(
    backupSource,
    /backup\.truncated_tables\.length/
  );

  assert.match(
    backupSource,
    /النسخة غير مكتملة/
  );
});
