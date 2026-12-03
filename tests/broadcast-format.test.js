import test from "node:test";
import assert from "node:assert/strict";
import { parseBroadcastButtons } from "../shared/broadcast-format.js";

test("broadcast without button marker keeps the whole body", () => {
  assert.deepEqual(parseBroadcastButtons("Hello\nWorld"), { text:"Hello\nWorld", inline_keyboard:[] });
});

test("broadcast URL buttons are parsed into two-column rows", () => {
  const result=parseBroadcastButtons("Announcement\n---BUTTONS---\nWebsite | https://example.com\nChannel | https://t.me/example\nHelp | https://example.org/help");
  assert.equal(result.text,"Announcement");
  assert.deepEqual(result.inline_keyboard,[[
    {text:"Website",url:"https://example.com/"},
    {text:"Channel",url:"https://t.me/example"}
  ],[
    {text:"Help",url:"https://example.org/help"}
  ]]);
});

test("broadcast URL buttons accept a simple label-colon-URL format", () => {
  const result=parseBroadcastButtons("Announcement\n---BUTTONS---\nWebsite: https://example.com\nChannel: https://t.me/example");
  assert.deepEqual(result.inline_keyboard,[[
    {text:"Website",url:"https://example.com/"},
    {text:"Channel",url:"https://t.me/example"}
  ]]);
});

test("broadcast URL buttons reject non-HTTPS links", () => {
  assert.throws(()=>parseBroadcastButtons("Notice\n---BUTTONS---\nBad | http://example.com"),/https/);
  assert.throws(()=>parseBroadcastButtons("Notice\n---BUTTONS---\nBad | javascript:alert(1)"),/https/);
});

test("broadcast URL buttons enforce the Telegram-friendly button limit", () => {
  const buttons=Array.from({length:9},(_,i)=>`B${i} | https://example.com/${i}`).join("\n");
  assert.throws(()=>parseBroadcastButtons(`Notice\n---BUTTONS---\n${buttons}`),/8/);
});
