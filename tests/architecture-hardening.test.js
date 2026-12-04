
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path =>
  readFileSync(new URL(path, import.meta.url), "utf8");

const supabase = read("../database/supabase.js");
const neon = read("../database/neon.js");
const turso = read("../database/turso.js");
const mongodb = read("../database/mongodb.js");
const qdrant = read("../memory/qdrant.js");
const backup = read("../shared/database-backup.js");
const schema = read("../shared/system-schema.js");
const tigrisWorker = read("../worker.js");

test("Supabase profiles use composite scope and identity keys", () => {
  assert.match(supabase, /assertSupabaseScope\(scope\)/);
  assert.match(supabase, /on_conflict=system_scope%2Ctelegram_user_id/);
  assert.match(supabase, /on_conflict=system_scope%2Ctelegram_chat_id/);
  assert.match(supabase, /system_scope: scope/);
});

test("Neon private conversations and memories are scope-filtered", () => {
  assert.match(neon, /PRIMARY KEY|ON CONFLICT/);
  assert.match(neon, /WHERE system_scope\s*=\s*\$\{scope\}/);
  assert.match(neon, /scopeFromKey\(row\.conversation_key\)\s*!==\s*scope/);
  assert.match(neon, /daki_long_term_memories/);
});

test("Turso group memory is isolated by scope and group ID", () => {
  assert.match(
    turso,
    /system_scope TEXT NOT NULL CHECK\(system_scope IN \('bot','business'\)\)/
  );

  assert.match(turso, /PRIMARY KEY\(system_scope,group_id\)/);
  assert.match(turso, /WHERE system_scope=\? AND group_id=\?/);
  assert.match(turso, /created_at > strftime/);
});

test("MongoDB knowledge operations require explicit system scope", () => {
  assert.match(
    mongodb,
    /!\["bot",\s*"business"\]\.includes\(document\.system_scope\)/
  );

  assert.match(
    mongodb,
    /system_scope:\s*safe\.system_scope/
  );

  assert.match(
    mongodb,
    /!\["bot",\s*"business"\]\.includes\(filter\.system_scope\)/
  );

  assert.match(
    mongodb,
    /\.find\(\{\s*system_scope:\s*scope\s*\}\)/
  );
});

test("Qdrant deletion and backup are scope-filtered", () => {
  assert.match(
    qdrant,
    /Deleting Qdrant knowledge requires an explicit system scope/
  );

  assert.match(qdrant, /key:\s*['"]system_scope['"]/);
  assert.match(qdrant, /payload\.system_scope !== scope/);
});

test("Backup restoration rejects cross-scope data", () => {
  assert.match(backup, /expectedScope/);
  assert.match(backup, /row\?\.system_scope !== supabase\.scope/);
  assert.match(backup, /row\?\.system_scope !== external\.scope/);
  assert.match(backup, /row\?\.system_scope !== knowledge\.scope/);
  assert.match(backup, /filterBackupRowsForScope/);
});

test("Central system schema declares scoped tables", () => {
  assert.match(schema, /system_scope TEXT NOT NULL CHECK/);
  assert.match(schema, /PRIMARY KEY\(system_scope,/);
});

test("Tigris file operations require scope and owner identity", () => {
  assert.match(tigrisWorker, /url\.searchParams\.get\("scope"\)/);
  assert.match(tigrisWorker, /url\.searchParams\.get\("owner_type"\)/);
  assert.match(tigrisWorker, /url\.searchParams\.get\("owner_id"\)/);
  assert.match(tigrisWorker, /url\.searchParams\.get\("file_id"\)/);

  assert.match(
    tigrisWorker,
    /!\["bot",\s*"business"\]\.includes\(scope\)/
  );

  assert.match(tigrisWorker, /getScopedTigrisObject/);
  assert.match(tigrisWorker, /putScopedTigrisObject/);
});
