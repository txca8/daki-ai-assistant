import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { isHeartMessageCandidate, isHeartLayerEnabled, parseHeartDecision, HEART_LAYER_POLICY, isExplicitlyAddressedToBot, messageWithReplyContext, processHeartMessage } from "../Bot/heart-layer.js";

test("Heart Layer records ordinary group messages without a message-count gate", () => {
  assert.equal(isHeartMessageCandidate({ chat:{type:"supergroup"}, from:{id:1}, text:"شلونكم؟" }), true);
  assert.equal(isHeartMessageCandidate({ chat:{type:"private"}, from:{id:1}, text:"شلونكم؟" }), false);
  assert.equal(isHeartMessageCandidate({ chat:{type:"group"}, from:{id:1}, text:"/start" }), false);
  assert.equal(isHeartMessageCandidate({ chat:{type:"group"}, from:{id:1,is_bot:true}, text:"مرحبا" }), false);
});

test("Heart Layer recognizes DAKI, bot mentions, and replies to DAKI", () => {
  assert.equal(isExplicitlyAddressedToBot({ text:"يا بوت شو رأيك؟" }, "DakiSchuleBot"), true);
  assert.equal(isExplicitlyAddressedToBot({ text:"داكي ما رأيك بكلامه؟" }, "DakiSchuleBot"), true);
  assert.equal(isExplicitlyAddressedToBot({ text:"شو رأيك؟", reply_to_message:{from:{is_bot:true,username:"DakiSchuleBot"}} }, "DakiSchuleBot"), true);
  assert.equal(isExplicitlyAddressedToBot({ text:"وضع سامي زفت" }, "DakiSchuleBot"), false);
  assert.match(messageWithReplyContext({ text:"داكي شو رأيك؟", reply_to_message:{message_id:44,text:"وضع سامي زفت",from:{first_name:"سارة"}} }), /سارة.*ID:44.*وضع سامي زفت/);
});

test("Heart Layer is enabled by default and can be disabled per group", () => {
  assert.equal(isHeartLayerEnabled({}), true);
  assert.equal(isHeartLayerEnabled({ heart_layer_enabled:"1" }), true);
  assert.equal(isHeartLayerEnabled({ heart_layer_enabled:"0" }), false);
});

test("Heart Layer accepts valid structured decisions", () => {
  assert.deepEqual(parseHeartDecision('{"decision":"PASS","reply":""}'), {decision:"PASS",reply:""});
  assert.deepEqual(parseHeartDecision('{"decision":"REPLY","reply":"سلامتك"}'), {decision:"REPLY",reply:"سلامتك"});
  assert.deepEqual(parseHeartDecision('{"decision":"REPLY","reply":""}'), {decision:"PASS",reply:""});
  assert.deepEqual(parseHeartDecision("not json"), {decision:"PASS",reply:""});
});

test("Heart Layer passive messages cost zero D1 operations and no AI call", async () => {
  const calls=[];
  const env={DB:{prepare(sql){calls.push(sql);return {bind(){return {run:async()=>({meta:{changes:1}})};}}}}};
  const result=await processHeartMessage(env,{chat:{id:-100,type:"supergroup"},from:{id:7,first_name:"Ali"},message_id:10,text:"مساء الخير"},{groupConfig:{},botUsername:"DakiSchuleBot"});
  assert.equal(result.reason,"not_addressed");
  assert.equal(calls.length,0);
});

test("Heart Layer has no minimum messages, speaker gate, or cooldown", () => {
  assert.equal(HEART_LAYER_POLICY.minMessages,0);
  assert.equal(HEART_LAYER_POLICY.minSpeakers,0);
  assert.equal(HEART_LAYER_POLICY.decisionCooldownMs,0);
  assert.equal(HEART_LAYER_POLICY.d1WritesPerPassiveMessage,0);
  assert.equal(HEART_LAYER_POLICY.d1ReadsPerPassiveMessage,0);
  assert.equal(HEART_LAYER_POLICY.aiCallsPerPassiveMessage,0);
});

test("Heart Layer runs after Bot security filters and before ordinary group handling", async () => {
  const source = await readFile(new URL("../shared/message-handler.js", import.meta.url), "utf8");
  const antiSpam = source.indexOf('effectiveConfig.anti_spam === "1"');
  const linkFilter = source.indexOf('effectiveConfig.block_links === "1"');
  const banFilter = source.indexOf('isSystemBanned(env, "bot", actorId)');
  const groupBanFilter = source.indexOf("system_group_bans WHERE system_scope='bot'");
  const muteFilter = source.indexOf("SELECT until_ts FROM system_mutes WHERE system_scope='bot'");
  const heart = source.indexOf("await processHeartMessage(env,msg");
  const mentionGate = source.indexOf("!(await isGroupAllowed(env,chatId,messageText,msg.reply_to_message,business))");
  assert.match(source,/if \(heartResult\?\.handled\) return/);
  assert.ok(antiSpam >= 0 && linkFilter > antiSpam);
  assert.ok(banFilter > linkFilter && groupBanFilter > banFilter && muteFilter > groupBanFilter);
  assert.ok(heart > muteFilter && mentionGate > heart);
});

test("Heart Layer keeps only DAKI replies in short-lived context and quotes Telegram replies", async () => {
  const heart = await readFile(new URL("../Bot/heart-layer.js", import.meta.url), "utf8");
  const bot = await readFile(new URL("../Bot/bot.js", import.meta.url), "utf8");
  const cleanup = await readFile(new URL("../database/d1.js", import.meta.url), "utf8");
  assert.match(heart,/DAKI \(رد سابق\)/);
  assert.match(heart,/BOT_CONTEXT_USER_ID/);
  assert.match(bot,/trg_bot_heart_context_limit/);
  assert.match(cleanup,/DELETE FROM system_bot_heart_context WHERE created_at/);
  assert.doesNotMatch(heart,/MIN_MESSAGES|MIN_SPEAKERS|DECISION_COOLDOWN_MS|system_bot_heart_state/);
});
