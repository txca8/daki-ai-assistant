import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const botSource = readFileSync(new URL("../Bot/bot.js", import.meta.url), "utf8");

test("challenge announcement keeps the native blockquote in the single photo caption", () => {
  assert.match(botSource, /<blockquote>\$\{escapeChallengeHtml\(challengeQuestion\)\}<\/blockquote>/);
  assert.match(botSource, /const challengeMessage = await sendChallengeCover\(env,pending\.chat_id,challengeCaption,CHALLENGE_START_JPG_BASE64\)/);
  assert.doesNotMatch(botSource, /sendMessage\(env,pending\.chat_id,challengeAnnouncement/);
});

test("challenge reply routing targets the one public photo announcement", () => {
  assert.match(botSource, /The photo caption is the sole public announcement and the reply target/);
  assert.match(botSource, /\.bind\(Number\(challengeMessage\.message_id\),String\(pending\.chat_id\),challengeId\)/);
});
