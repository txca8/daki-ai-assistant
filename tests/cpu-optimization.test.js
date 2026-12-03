import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { ADDITIONAL_SCHEMA, ensureAdditionalSchemaOnce } from "../shared/system-schema.js";
import { runTelegramCommandRegistrationOnce } from "../shared/telegram-command-init.js";

test("shared D1 schema runs once for concurrent and subsequent calls on the same binding", async () => {
  let runs = 0;
  const db = {
    prepare() {
      return { run: async () => { runs += 1; } };
    }
  };

  await Promise.all([
    ensureAdditionalSchemaOnce(db),
    ensureAdditionalSchemaOnce(db),
    ensureAdditionalSchemaOnce(db)
  ]);
  await ensureAdditionalSchemaOnce(db);

  assert.equal(runs, ADDITIONAL_SCHEMA.length);
});

test("shared D1 schema initialization can retry after a failed statement", async () => {
  let runs = 0;
  let failOnce = true;
  const db = {
    prepare() {
      return {
        run: async () => {
          runs += 1;
          if (failOnce) {
            failOnce = false;
            throw new Error("simulated D1 failure");
          }
        }
      };
    }
  };

  const originalNow = Date.now;
  let now = 1_000;
  Date.now = () => now;
  try {
    await assert.rejects(ensureAdditionalSchemaOnce(db), /simulated D1 failure/);
    await assert.rejects(ensureAdditionalSchemaOnce(db), /simulated D1 failure/);
    assert.equal(runs, 1, "failed initialization is not retried on every webhook");
    now += 60_001;
    await ensureAdditionalSchemaOnce(db);
    assert.equal(runs, ADDITIONAL_SCHEMA.length + 1);
  } finally {
    Date.now = originalNow;
  }
});

test("webhook router parses once and passes the parsed Telegram update to modules", async () => {
  const worker = await readFile(new URL("../worker.js", import.meta.url), "utf8");
  assert.match(worker, /rawUpdate\s*=\s*await request\.text\(\)/);
  assert.doesNotMatch(worker, /request\.clone\(\)\.json\(\)/);
  assert.match(worker, /BusinessWorker\.fetch\(request, env, ctx, update, trace\)/);
  assert.match(worker, /BotWorker\.fetch\(request, env, ctx, update, trace\)/);
});

test("Bot and Business preserve direct invocation parsing but accept router-parsed updates", async () => {
  const bot = await readFile(new URL("../Bot/bot.js", import.meta.url), "utf8");
  const business = await readFile(new URL("../Business/business.js", import.meta.url), "utf8");
  for (const source of [bot, business]) {
    assert.match(source, /async fetch\(request, env, ctx, parsedUpdate, trace\)/);
    assert.match(source, /let update = parsedUpdate/);
    assert.match(source, /if \(update === undefined\)/);
  }
});

test("Telegram registration helper caches in-flight and completed work per D1 binding", async () => {
  let stored = null;
  let claims = 0;
  let registered = 0;
  const db = {
    prepare(sql) {
      let values = [];
      return {
        bind(...args) { values = args; return this; },
        first: async () => {
          claims += 1;
          if (stored === "1" || stored?.startsWith("running:")) return null;
          stored = values[1];
          return { state_value: stored };
        },
        run: async () => {
          if (sql.includes("SET state_value='1'") && stored === values[1]) stored = "1";
          if (sql.includes("DELETE FROM system_daki_state") && stored === values[1]) stored = null;
          return { success: true };
        }
      };
    }
  };
  const register = async () => { registered += 1; };
  await Promise.all([
    runTelegramCommandRegistrationOnce(db, "commands_test", register),
    runTelegramCommandRegistrationOnce(db, "commands_test", register),
    runTelegramCommandRegistrationOnce(db, "commands_test", register)
  ]);
  await runTelegramCommandRegistrationOnce(db, "commands_test", register);

  assert.equal(claims, 1, "same isolate should issue only one D1 claim");
  assert.equal(registered, 1, "registration should run once");
  assert.equal(stored, "1", "successful registration should be marked complete");
});

test("Telegram registration lease prevents two isolate bindings from registering concurrently", async () => {
  let stored = null;
  let registered = 0;
  const makeDb = () => ({
    prepare(sql) {
      let values = [];
      return {
        bind(...args) { values = args; return this; },
        first: async () => {
          if (stored === "1" || stored?.startsWith("running:")) return null;
          stored = values[1];
          return { state_value: stored };
        },
        run: async () => {
          if (sql.includes("SET state_value='1'") && stored === values[1]) stored = "1";
          if (sql.includes("DELETE FROM system_daki_state") && stored === values[1]) stored = null;
          return { success: true };
        }
      };
    }
  });
  await Promise.all([
    runTelegramCommandRegistrationOnce(makeDb(), "cross_isolate", async () => { registered += 1; }),
    runTelegramCommandRegistrationOnce(makeDb(), "cross_isolate", async () => { registered += 1; })
  ]);
  assert.equal(registered, 1);
  assert.equal(stored, "1");
});

test("webhook routes my_chat_member updates to Bot and returns retryable status on schema failure", async () => {
  const worker = await readFile(new URL("../worker.js", import.meta.url), "utf8");
  const bot = await readFile(new URL("../Bot/bot.js", import.meta.url), "utf8");
  const business = await readFile(new URL("../Business/business.js", import.meta.url), "utf8");
  const commands = await readFile(new URL("../Bot/commands.js", import.meta.url), "utf8");
  assert.match(worker, /update\.my_chat_member/);
  assert.match(commands, /runTelegramCommandRegistrationOnce/);
  assert.match(bot, /DAKI_BOT_SCHEMA_INIT_FAILED/);
  assert.match(bot, /Temporary initialization failure", 503/);
  assert.match(business, /DAKI_BUSINESS_SCHEMA_INIT_FAILED/);
  assert.match(business, /Temporary initialization failure", 503/);
});
