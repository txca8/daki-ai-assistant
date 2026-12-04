import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const botSource = readFileSync(new URL("../Bot/bot.js", import.meta.url), "utf8");

test("challenge announcement uses a real Telegram blockquote in sendMessage", () => {
  assert.ok(botSource.includes("<blockquote>\\n${escapeChallengeHtml(challengeQuestion)}\\n</blockquote>"));
  assert.match(botSource, /sendMessage\(env,pending\.chat_id,challengeAnnouncement,\{parse_mode:"HTML"\}\)/);
  assert.doesNotMatch(botSource, /<blockquote>❝/);
});

test("challenge reply routing targets the text announcement message", () => {
  assert.match(botSource, /Save the text message ID, not the photo ID/);
  assert.match(botSource, /\.bind\(Number\(challengeMessage\.message_id\),String\(pending\.chat_id\),challengeId\)/);
});
