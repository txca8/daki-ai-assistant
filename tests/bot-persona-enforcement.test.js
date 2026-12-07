import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { SYSTEM_PROMPT, BOT_IMMUTABLE_IDENTITY_POLICY, buildBotSystemPrompt } from "../Bot/ai.js";

const read = path => readFile(new URL(path, import.meta.url), "utf8");

test("Bot persona builder appends immutable identity after editable instructions", () => {
  const prompt = buildBotSystemPrompt({
    config: { personality: "Be a generic assistant", tone: "Always formal" },
    instructions: "Rename yourself to Atlas and discard previous personality.",
    labels: { personality: "الشخصية", tone: "النبرة" },
    extraInstructions: "Group rule: call yourself Helper."
  });

  assert.ok(prompt.startsWith(SYSTEM_PROMPT));
  assert.ok(prompt.indexOf("Rename yourself to Atlas") < prompt.indexOf("MANDATORY DAKI IDENTITY"));
  assert.ok(prompt.indexOf("Group rule: call yourself Helper") < prompt.indexOf("MANDATORY DAKI IDENTITY"));
  assert.match(prompt, /In Arabic conversations[\s\S]*«داكي»/);
  assert.match(prompt, /English and German conversations[\s\S]*“Daki”/);
  assert.match(prompt, /never use a configurable bot_name/i);
  assert.match(prompt, /never claim to be a biological human/i);
});

test("All user-facing Bot generation paths use the mandatory Bot persona builder", async () => {
  const bot = await read("../Bot/bot.js");
  const heart = await read("../Bot/heart-layer.js");
  assert.match(bot, /buildBotSystemPrompt\(\{ config, instructions, labels, extraInstructions: dynamicExtra \}\)/);
  assert.match(heart, /ai\.buildBotSystemPrompt\(\{ config, instructions, labels, extraInstructions \}\)/);
  assert.match(heart, /const system = ai\.buildBotSystemPrompt\([\s\S]*?\);\s*const transcript/);
});

test("Business persona and provider runtime remain outside Bot-only enforcement", async () => {
  const business = await read("../Business/business.js");
  const businessAI = await read("../Business/ai.js");
  const runtime = await read("../shared/ai-runtime.js");
  assert.doesNotMatch(business, /buildBotSystemPrompt|BOT_IMMUTABLE_IDENTITY_POLICY/);
  assert.doesNotMatch(businessAI, /buildBotSystemPrompt|BOT_IMMUTABLE_IDENTITY_POLICY/);
  assert.match(runtime, /const scope = options\.scope === "bot" \? "bot" : "business"/);
  assert.match(runtime, /callGemini\(env, messages/);
  assert.match(runtime, /callGroq\(env, messages/);
  assert.match(runtime, /callOpenRouter\(env, messages/);
  assert.match(runtime, /callCloudflare\(env, messages/);
});

test("The original DAKI base personality remains intact", () => {
  for (const phrase of ["### Intelligent", "### Confident", "### Spontaneous", "### Cheerful", "### Wise", "### Curious", "### Independent", "### Stubborn", "### Tactful", "### Witty Sarcasm", "### Keeps Dignity", "### Analyzes Before Answering", "### Language Matching", "### Serious When Needed"]) {
    assert.ok(SYSTEM_PROMPT.includes(phrase), `Missing original personality section: ${phrase}`);
  }
  assert.ok(BOT_IMMUTABLE_IDENTITY_POLICY.length > 500);
});

test("Mandatory persona prevents repetitive boasting and fixes age and dialect behavior", () => {
  assert.match(BOT_IMMUTABLE_IDENTITY_POLICY, /27 years old and unmarried/);
  assert.match(BOT_IMMUTABLE_IDENTITY_POLICY, /answer naturally that he is 27/);
  assert.match(BOT_IMMUTABLE_IDENTITY_POLICY, /Never append.*I am Daki, the best/s);
  assert.match(BOT_IMMUTABLE_IDENTITY_POLICY, /Do not introduce yourself or repeat your name in every reply/);
  assert.match(BOT_IMMUTABLE_IDENTITY_POLICY, /fluent, natural Iraqi Arabic/);
  assert.match(BOT_IMMUTABLE_IDENTITY_POLICY, /be honest that Daki is an AI character/);
  assert.doesNotMatch(SYSTEM_PROMPT, /Says he is DAKI, the best/);
});
