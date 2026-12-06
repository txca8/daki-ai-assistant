import test from "node:test";
import assert from "node:assert/strict";
import { parseSubscriptionInput, isTelegramMember } from "../Bot/subscription.js";
import { extractCustomEmojiSetName, applyCustomEmojiPlaceholders, DEFAULT_CUSTOM_EMOJI_PACK_URLS, sliceEntitiesForText, customEmojiPlaceholdersToHtml } from "../Bot/custom-emoji.js";

test("subscription input accepts public usernames and private chat IDs with Telegram invite links",()=>{
  assert.deepEqual(parseSubscriptionInput("@DakiSchule"),{chat:"@DakiSchule",invite_link:null});
  assert.deepEqual(parseSubscriptionInput("-1001234567890 https://t.me/+abc"),{chat:"-1001234567890",invite_link:"https://t.me/+abc"});
  assert.throws(()=>parseSubscriptionInput("https://example.com"),/معرّف/);
  assert.throws(()=>parseSubscriptionInput("@x"),/معرّف/);
});

test("membership recognizes Telegram active and restricted-member statuses only",()=>{
  assert.equal(isTelegramMember({status:"member"}),true);
  assert.equal(isTelegramMember({status:"administrator"}),true);
  assert.equal(isTelegramMember({status:"restricted",is_member:true}),true);
  assert.equal(isTelegramMember({status:"restricted",is_member:false}),false);
  assert.equal(isTelegramMember({status:"left"}),false);
  assert.equal(isTelegramMember(null),false);
});

test("custom emoji import accepts only Telegram addemoji URLs",()=>{
  assert.equal(extractCustomEmojiSetName("https://t.me/addemoji/TajalyanEmoji"),"TajalyanEmoji");
  assert.throws(()=>extractCustomEmojiSetName("https://t.me/addstickers/foo"),/addemoji/);
  assert.throws(()=>extractCustomEmojiSetName("https://example.com/addemoji/foo"),/Telegram/);
  assert.equal(DEFAULT_CUSTOM_EMOJI_PACK_URLS.length,9);
});

test("custom emoji placeholders adjust Telegram UTF-16 entity offsets and lengths",()=>{
  const result=applyCustomEmojiPlaceholders("A [12345] B",[{type:"bold",offset:0,length:11}]);
  assert.equal(result.text,"A 🔸 B");
  assert.deepEqual(result.entities,[
    {type:"bold",offset:0,length:6},
    {type:"custom_emoji",offset:2,length:2,custom_emoji_id:"12345"}
  ]);
});

test("broadcast text extraction keeps Telegram entity offsets aligned after trimming",()=>{
  const source="  Hello 😀 world\n---BUTTONS---\nOpen: https://example.com";
  const target="Hello 😀 world";
  const entities=[{type:"bold",offset:2,length:14},{type:"url",offset:38,length:19}];
  assert.deepEqual(sliceEntitiesForText(source,target,entities),[{type:"bold",offset:0,length:14}]);
});

test("custom emoji offsets remain UTF-16 safe with astral characters before the placeholder",()=>{
  const result=applyCustomEmojiPlaceholders("😀 A [987654] Z",[{type:"italic",offset:0,length:15}]);
  assert.equal(result.text,"😀 A 🔸 Z");
  assert.equal(result.entities.find(e=>e.type==="custom_emoji").offset,5);
});

test("DAKI Bot wires multi-subscription and Premium Emoji without changing Business handlers",async()=>{
  const {readFile}=await import("node:fs/promises");
  const bot=await readFile(new URL("../Bot/bot.js",import.meta.url),"utf8");
  const business=await readFile(new URL("../Business/business.js",import.meta.url),"utf8");
  const handler=await readFile(new URL("../shared/message-handler.js",import.meta.url),"utf8");
  assert.match(bot,/checkBotSubscription/);
  assert.match(bot,/subscription_add/);
  assert.match(bot,/panel:emoji:import/);
  assert.match(bot,/caption_entities/);
  assert.match(bot,/video_file_id/);
  assert.match(handler,/checkBotSubscription/);
  assert.doesNotMatch(business,/custom-emoji|subscription\.js/);
});

test("custom emoji placeholders can be rendered in Telegram HTML messages",()=>{
  assert.equal(customEmojiPlaceholdersToHtml("Hello [123456]"),"Hello <tg-emoji emoji-id=\"123456\">🔸</tg-emoji>");
});

test("new subscription and emoji tables are initialized in Bot-only schema",async()=>{
  const {readFile}=await import("node:fs/promises");
  const bot=await readFile(new URL("../Bot/bot.js",import.meta.url),"utf8");
  assert.match(bot,/const BOT_ONLY_SCHEMA = \[\s*`CREATE TABLE IF NOT EXISTS system_bot_subscription_chats/);
  assert.match(bot,/CREATE TABLE IF NOT EXISTS system_bot_emoji_packs/);
  assert.match(bot,/CREATE TABLE IF NOT EXISTS system_bot_custom_emojis/);
});


test("emoji library UI uses real custom emoji previews and paginated pack navigation",async()=>{
  const {readFile}=await import("node:fs/promises");
  const bot=await readFile(new URL("../Bot/bot.js",import.meta.url),"utf8");
  const emoji=await readFile(new URL("../Bot/custom-emoji.js",import.meta.url),"utf8");
  assert.match(bot,/panel:emoji:pack:/);
  assert.match(bot,/panel:emoji:pick:/);
  assert.match(bot,/العودة/);
  assert.match(bot,/التالي/);
  assert.match(bot,/previewLines/);
  assert.match(emoji,/listCustomEmojisInPack/);
  assert.match(bot,/sendMessage\(env,query\.message\.chat\.id,preview/);
});
