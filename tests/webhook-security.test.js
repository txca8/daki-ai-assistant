
import test from "node:test";
import assert from "node:assert/strict";
import Worker from "../worker.js";

function makeRequest({
  method = "POST",
  body = {},
  secret = "valid_test_secret_123",
  suppliedSecret = "valid_test_secret_123"
} = {}) {
  const headers = new Headers({
    "content-type": "application/json"
  });

  if (suppliedSecret !== null) {
    headers.set(
      "X-Telegram-Bot-Api-Secret-Token",
      suppliedSecret
    );
  }

  return new Request("https://example.com/webhook", {
    method,
    headers,
    body: method === "POST" ? JSON.stringify(body) : undefined
  });
}

function makeEnv(secret = "valid_test_secret_123") {
  return {
    TELEGRAM_WEBHOOK_SECRET: secret
  };
}

test("Webhook rejects requests when secret is not configured", async () => {
  const response = await Worker.fetch(
    makeRequest(),
    {},
    {}
  );

  assert.equal(response.status, 503);

  const data = await response.json();
  assert.equal(data.ok, false);
  assert.match(data.error, /secret is not configured/i);
});

test("Webhook rejects an incorrect secret", async () => {
  const response = await Worker.fetch(
    makeRequest({
      suppliedSecret: "wrong_secret"
    }),
    makeEnv(),
    {}
  );

  assert.equal(response.status, 403);

  const data = await response.json();
  assert.equal(data.ok, false);
  assert.match(data.error, /Invalid Telegram webhook secret/);
});

test("Webhook rejects a missing secret header", async () => {
  const response = await Worker.fetch(
    makeRequest({
      suppliedSecret: null
    }),
    makeEnv(),
    {}
  );

  assert.equal(response.status, 403);
});

test("Webhook rejects invalid JSON", async () => {
  const request = new Request(
    "https://example.com/webhook",
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "X-Telegram-Bot-Api-Secret-Token":
          "valid_test_secret_123"
      },
      body: "{invalid json"
    }
  );

  const response = await Worker.fetch(
    request,
    makeEnv(),
    {}
  );

  assert.equal(response.status, 400);
});

test("Webhook ignores unsupported Telegram updates safely", async () => {
  const response = await Worker.fetch(
    makeRequest({
      body: {
        update_id: 123456
      }
    }),
    makeEnv(),
    {}
  );

  assert.equal(response.status, 200);
  assert.equal(await response.text(), "OK");
});

test("Webhook rejects invalid secret configuration", async () => {
  const response = await Worker.fetch(
    makeRequest(),
    makeEnv("invalid secret with spaces"),
    {}
  );

  assert.equal(response.status, 503);

  const data = await response.json();
  assert.equal(data.ok, false);
});
