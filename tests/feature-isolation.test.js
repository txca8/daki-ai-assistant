import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("Trace Journal is created only for Bot updates, never Business updates", () => {
  const worker = read("../worker.js");
  assert.match(worker, /isBotUpdate && !isBusinessUpdate \? createBotTrace/);
  assert.match(worker, /BotWorker\.fetch\(request, env, ctx, update, trace\)/);
  assert.doesNotMatch(worker, /BusinessWorker\.fetch\([^\n]*journalTrace/);
});

test("Heart Layer is injected only into the Bot message handler", () => {
  const bot = read("../Bot/bot.js");
  const business = read("../Business/business.js");
  const shared = read("../shared/message-handler.js");
  assert.match(bot, /createMessageHandler\(\{ processHeartMessage,/);
  assert.doesNotMatch(business, /processHeartMessage|heart-layer/);
  assert.match(shared, /if \(!business && isGroup && scopedReplyConfig\.ai_enabled !== "0"/);
});
