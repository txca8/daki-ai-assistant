import test from "node:test";
import assert from "node:assert/strict";
import { createBotTrace, addTraceProviderEvent, failBotTrace, persistBotTrace } from "../Bot/trace-journal.js";

test("Trace Journal captures update metadata without retaining message content", () => {
  const trace = createBotTrace({ update_id: 77, message: { chat: { id: -100 }, text: "private message body" } });
  assert.equal(trace.updateId, "77");
  assert.equal(trace.updateType, "message");
  assert.equal(trace.chatId, "-100");
  assert.equal(JSON.stringify(trace).includes("private message body"), false);
});

test("Trace Journal records provider attempts without request or secret fields", () => {
  const trace = createBotTrace({ update_id: 78, message: { chat: { id: -100 } } });
  addTraceProviderEvent(trace, { provider: "Gemini", model: "gemini-flash", status: "success", duration_ms: 120.456 });
  assert.equal(trace.provider, "Gemini");
  assert.equal(trace.model, "gemini-flash");
  assert.equal(trace.providerAttempts[0].duration_ms, 120.46);
  assert.equal("api_key" in trace.providerAttempts[0], false);
  failBotTrace(trace, "ai_generation", Object.assign(new Error("private body must not be retained"), { status: 429 }));
  assert.equal(trace.status, "failed");
  assert.equal(trace.failedStage, "ai_generation");
  assert.equal(trace.errorCode, "429");
  assert.equal(JSON.stringify(trace).includes("private body"), false);
});

test("Trace Journal persistence uses Bot scope and stores only sanitized fields", async () => {
  let captured = null;
  const env = { DB: { prepare(sql) { return { bind(...values) { captured = { sql, values }; return { async run() { return { success: true }; } }; } }; } } };
  const trace = createBotTrace({ update_id: 79, message: { chat: { id: -100 }, text: "must not be persisted" } });
  trace.status = "success";
  assert.equal(await persistBotTrace(env, trace), true);
  assert.match(captured.sql, /VALUES\(\?,'bot'/);
  assert.equal(captured.values.includes("must not be persisted"), false);
  assert.equal(captured.values.length, 15);
});
