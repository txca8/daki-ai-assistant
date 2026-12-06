import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { isHeartMessageCandidate, isHeartLayerEnabled, parseHeartDecision, HEART_LAYER_POLICY, isExplicitlyAddressedToBot, messageWithReplyContext } from "../Bot/heart-layer.js";

test("Heart Layer records addressed messages and reply context", () => {
  assert.equal(isHeartMessageCandidate({ chat:{type:"supergroup"}, from:{id:1}, text:"شلونكم؟" }, "DakiSchuleBot"), true);
  assert.equal(isHeartMessageCandidate({ chat:{type:"private"}, from:{id:1}, text:"شلونكم؟" }, "DakiSchuleBot"), false);
  assert.equal(isHeartMessageCandidate({ chat:{type:"group"}, from:{id:1}, text:"/start" }, "DakiSchuleBot"), false);
  assert.equal(isHeartMessageCandidate({ chat:{type:"group"}, from:{id:1}, text:"مرحبا @DakiSchuleBot" }, "DakiSchuleBot"), true);
  assert.equal(isHeartMessageCandidate({ chat:{type:"group"}, from:{id:1,is_bot:true}, text:"مرحبا" }, "DakiSchuleBot"), false);
});


test("Heart Layer recognizes direct calls and includes the replied-to text", () => {
  assert.equal(isExplicitlyAddressedToBot({ text:"بوت شو رأيك؟" }, "DakiSchuleBot"), true);
  assert.equal(isExplicitlyAddressedToBot({ text:"شو رأيك؟", reply_to_message:{from:{is_bot:true}} }, "DakiSchuleBot"), true);
  assert.equal(isExplicitlyAddressedToBot({ text:"وضع سامي زفت" }, "DakiSchuleBot"), false);
  assert.match(messageWithReplyContext({ text:"بوت شو رأيك؟", reply_to_message:{text:"وضع سامي زفت",from:{first_name:"سارة"}} }), /سارة.*وضع سامي زفت/);
});

test("Heart Layer is enabled by default and can be disabled per group", () => {
  assert.equal(isHeartLayerEnabled({}), true);
  assert.equal(isHeartLayerEnabled({ heart_layer_enabled: "1" }), true);
  assert.equal(isHeartLayerEnabled({ heart_layer_enabled: "0" }), false);
});

test("Heart Layer accepts only a valid structured decision", () => {
  assert.deepEqual(parseHeartDecision('{"decision":"WAIT","reply":""}'), {decision:"WAIT",reply:""});
  assert.deepEqual(parseHeartDecision('{"decision":"REPLY","reply":"سلامتك"}'), {decision:"REPLY",reply:"سلامتك"});
  assert.deepEqual(parseHeartDecision('{"decision":"REPLY","reply":""}'), {decision:"PASS",reply:""});
  assert.deepEqual(parseHeartDecision("not json"), {decision:"PASS",reply:""});
});

test("Heart Layer policy is bounded and temporary", () => {
  assert.equal(HEART_LAYER_POLICY.contextWindow, 10);
  assert.equal(HEART_LAYER_POLICY.contextStorageLimit, 30);
  assert.equal(HEART_LAYER_POLICY.contextMaxAgeMs, 24 * 60 * 60 * 1000);
  assert.equal(HEART_LAYER_POLICY.decisionCooldownMs, 30 * 1000);
});


test("Heart Layer runs after Bot security filters and before the ordinary group-addressing gate", async () => {
  const source = await readFile(new URL("../shared/message-handler.js", import.meta.url), "utf8");
  const antiSpam = source.indexOf('effectiveConfig.anti_spam === "1"');
  const linkFilter = source.indexOf('effectiveConfig.block_links === "1"');
  const banFilter = source.indexOf('isSystemBanned(env, "bot", actorId)');
  const groupBanFilter = source.indexOf("system_group_bans WHERE system_scope='bot'");
  const muteFilter = source.indexOf("SELECT until_ts FROM system_mutes WHERE system_scope='bot'");
  const heart = source.indexOf("await processHeartMessage(env,msg");
  const mentionGate = source.indexOf("!(await isGroupAllowed(env,chatId,messageText,msg.reply_to_message,business))");
  assert.match(source, /if \(heartResult\?\.handled\) return/);
  assert.ok(antiSpam >= 0 && linkFilter > antiSpam);
  assert.ok(banFilter > linkFilter && groupBanFilter > banFilter && muteFilter > groupBanFilter);
  assert.ok(heart > muteFilter && mentionGate > heart);
});

test("Heart Layer state tracks last activity and is eligible for 24-hour cleanup", async () => {
  const heart = await readFile(new URL("../Bot/heart-layer.js", import.meta.url), "utf8");
  const bot = await readFile(new URL("../Bot/bot.js", import.meta.url), "utf8");
  const cleanup = await readFile(new URL("../database/d1.js", import.meta.url), "utf8");
  assert.match(heart, /last_activity_at=excluded\.last_activity_at/);
  assert.match(bot, /ADD COLUMN last_activity_at INTEGER NOT NULL DEFAULT 0/);
  assert.match(cleanup, /DELETE FROM system_bot_heart_state WHERE last_activity_at/);
});
