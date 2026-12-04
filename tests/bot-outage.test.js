import test from "node:test";
import assert from "node:assert/strict";
import { notifyBotAIOutage, markBotAIRecovered, isBotProviderOutage, botOutageReply } from "../Bot/outage.js";
import { runAIWithRetry } from "../shared/ai-runtime.js";

function mockDb() {
  const state = { outage_id: 0, is_outage: 0, notified: new Set() };
  return {
    state,
    prepare(sql) {
      return {
        values: [],
        bind(...values) { this.values = values; return this; },
        async run() {
          if (sql.includes("INSERT OR IGNORE INTO system_bot_ai_outage_notified")) {
            const key = `${this.values[0]}:${this.values[1]}`;
            const before = state.notified.size;
            state.notified.add(key);
            return { meta: { changes: state.notified.size > before ? 1 : 0 } };
          }
          return { meta: { changes: 0 } };
        },
        async first() {
          if (sql.startsWith("UPDATE system_bot_ai_outage")) {
            if (sql.includes("SET outage_id = outage_id + 1")) {
              if (state.is_outage) return null;
              state.outage_id += 1;
              state.is_outage = 1;
              return { outage_id: state.outage_id };
            }
            if (state.is_outage) {
              state.is_outage = 0;
              return { outage_id: state.outage_id };
            }
            return null;
          }
          if (sql.includes("SELECT outage_id")) return state.is_outage ? { outage_id: state.outage_id } : null;
          return null;
        }
      };
    }
  };
}

test("outage apology is sent once per user per outage cycle, then resets after recovery", async () => {
  const DB = mockDb();
  const env = { DB };
  const posts = [];
  const send = async (_env, chat, text) => posts.push({ chat, text });
  const first = await notifyBotAIOutage(env, "user-1", send);
  const repeat = await notifyBotAIOutage(env, "user-1", send);
  const secondUser = await notifyBotAIOutage(env, "user-2", send);
  assert.equal(first.notifyUser, true);
  assert.equal(repeat.notifyUser, false);
  assert.equal(secondUser.notifyUser, true);
  assert.equal(posts.length, 1, "only one outage channel report is published");
  assert.equal(DB.state.outage_id, 1);

  assert.equal(await markBotAIRecovered(env, send), true);
  assert.equal(await markBotAIRecovered(env, send), false);
  assert.equal(posts.length, 2, "only one recovery report is published");

  const nextCycle = await notifyBotAIOutage(env, "user-1", send);
  assert.equal(nextCycle.notifyUser, true);
  assert.equal(DB.state.outage_id, 2);
  assert.equal(posts.length, 3, "a new outage creates a new channel report");
});

test("only complete Bot provider-rotation failures are classified as outages", () => {
  assert.equal(isBotProviderOutage(new Error("All bot AI providers failed in this rotation pass. Gemini: rate_limit")), true);
  assert.equal(isBotProviderOutage(new Error("All bot AI providers are temporarily unavailable")), true);
  assert.equal(isBotProviderOutage(new Error("Gemini request timed out")), false);
  assert.equal(isBotProviderOutage(new Error("All business AI providers failed in this rotation pass")), false);
  assert.equal(botOutageReply.reply_markup.inline_keyboard[0][0].url, "https://t.me/DakiUpdates");
});


test("Bot tries all four providers in order and retains safe failure diagnostics", async () => {
  const originalFetch = globalThis.fetch;
  const attempted = [];
  globalThis.fetch = async (url) => {
    const target = String(url);
    attempted.push(target.includes("generativelanguage") ? "Gemini" :
      target.includes("api.groq") ? "Groq" : "OpenRouter");
    const status = target.includes("generativelanguage") ? 401 :
      target.includes("api.groq") ? 429 : 503;
    const message = status === 401 ? "invalid API key" :
      status === 429 ? "rate limit exceeded" : "upstream unavailable";
    return new Response(JSON.stringify({ error: { message } }), { status });
  };
  const env = {
    AI: { run: async () => { throw new Error("Workers AI temporarily unavailable"); } },
    GEMINI_API_KEY: "test-gemini-key",
    GROQ_API_KEY: "test-groq-key",
    OPENROUTER_API_KEY: "test-openrouter-key",
    DB: { prepare() { return { bind() { return this; }, async all() { return { results: [] }; }, async run() { return {}; } }; } }
  };
  try {
    await assert.rejects(
      runAIWithRetry(env, [{ role: "user", content: "hello" }], undefined, 64, "@cf/test/model", { fallback: true, scope: "bot" }),
      error => {
        assert.match(error.message, /All bot AI providers failed in this rotation pass/);
        assert.match(error.message, /Cloudflare Workers AI: temporary/);
        assert.match(error.message, /Gemini: credentials/);
        assert.match(error.message, /Groq: rate_limit/);
        assert.match(error.message, /OpenRouter: temporary/);
        return true;
      }
    );
    assert.deepEqual(attempted, ["Gemini", "Groq", "OpenRouter"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
