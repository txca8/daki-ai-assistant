import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parseSubscriptionInput, isTelegramMember } from "../Bot/subscription.js";

test("subscription parser accepts public usernames and private numeric chat IDs",()=>{
  assert.equal(parseSubscriptionInput("@example_channel").chat,"@example_channel");
  assert.equal(parseSubscriptionInput("-1001234567890 https://t.me/+invite").chat,"-1001234567890");
  assert.throws(()=>parseSubscriptionInput("not-a-chat"));
});

test("subscription membership accepts active Telegram statuses only",()=>{
  assert.equal(isTelegramMember({status:"member"}),true);
  assert.equal(isTelegramMember({status:"restricted",is_member:true}),true);
  assert.equal(isTelegramMember({status:"left"}),false);
});

test("Premium Emoji is absent from Bot UI and message delivery",async()=>{
  const bot=await readFile(new URL("../Bot/bot.js",import.meta.url),"utf8");
  const outage=await readFile(new URL("../Bot/outage.js",import.meta.url),"utf8");
  assert.doesNotMatch(bot,/panel:emoji|Premium Emoji|custom_emoji|custom-emoji/);
  assert.doesNotMatch(outage,/custom_emoji|custom-emoji|applyCustomEmoji/);
  assert.match(bot,/panel:subscription/);
});
