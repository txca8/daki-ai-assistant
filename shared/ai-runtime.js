// Shared provider runtime. Conversation history and prompts are always supplied
// by the caller; this module never stores or mixes conversation data.
function aiSafeString(value, max = 700) {
  return String(value ?? "").replace(/\s+/g, " ").slice(0, max);
}

const PROVIDER_COOLDOWN_MS = Object.freeze({
  rate_limit: 60_000,
  temporary: 30_000,
  unavailable: 5 * 60_000,
  credentials: 10 * 60_000
});
const PROVIDER_TIMEOUT_MS = 20_000;
const providerState = new Map();

function stateKey(scope, provider) {
  return `${scope === "business" ? "business" : "bot"}:${provider}`;
}

function getProviderState(scope, provider) {
  const key = stateKey(scope, provider);
  const state = providerState.get(key);
  if (!state) return null;
  if (state.until <= Date.now()) {
    providerState.delete(key);
    return null;
  }
  return state;
}

function pauseProvider(scope, provider, category, retryAfterMs = 0) {
  const duration = Math.max(PROVIDER_COOLDOWN_MS[category] || 0, retryAfterMs || 0);
  if (duration > 0) providerState.set(stateKey(scope, provider), {
    until: Date.now() + Math.min(duration, 10 * 60_000), category
  });
}

function extractText(result) {
  let raw = result?.response ?? result?.choices?.[0]?.message?.content ??
    result?.result?.response ?? result?.output_text ?? result?.output ?? "";
  if (Array.isArray(raw)) raw = raw.map(part => typeof part === "string" ? part : part?.text || "").join("");
  if (typeof raw !== "string") {
    if (raw && typeof raw === "object") raw = raw.text ?? raw.content ?? JSON.stringify(raw);
    else raw = String(raw ?? "");
  }
  return raw;
}

export function parseAIResponse(result) {
  let raw = extractText(result);
  if (!raw.trim() && Array.isArray(result?.candidates)) {
    raw = result.candidates[0]?.content?.parts?.map(part => part?.text || "").join("") || "";
  }
  const cleaned = raw.replace(/^\s*```(?:json|text)?\s*/i, "").replace(/\s*```\s*$/i, "").trim();
  if (!cleaned) throw new Error("AI provider returned an empty response");
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(cleaned.slice(start, end + 1));
      if (typeof parsed.reply === "string" && parsed.reply.trim()) {
        return { reply: parsed.reply.trim(), need_human: parsed.need_human === true };
      }
    } catch (_) { /* A normal text answer may contain braces. */ }
  }
  return {
    reply: cleaned.replace(/^\s*["']?reply["']?\s*:\s*/i, "").slice(0, 18000),
    need_human: false
  };
}

class ProviderError extends Error {
  constructor(provider, category, message, retryAfterMs = 0, status = 0) {
    super(`${provider}: ${message}`);
    this.name = "ProviderError";
    this.provider = provider;
    this.category = category;
    this.retryAfterMs = retryAfterMs;
    this.status = status;
  }
}

function retryAfterMs(response) {
  const value = response.headers?.get?.("retry-after");
  if (!value) return 0;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : 0;
}

function classifyHttpError(provider, response, bodyText) {
  const detail = aiSafeString(bodyText || response.statusText || `HTTP ${response.status}`, 500);
  const lower = detail.toLowerCase();
  const quota = response.status === 429 || /quota|resource_exhausted|rate.?limit|too many requests|billing limit|insufficient credits|payment required|credit balance|out of credits/.test(lower);
  if (quota || (response.status === 402 && /credit|payment|billing|quota/.test(lower))) {
    return new ProviderError(provider, "rate_limit", detail, retryAfterMs(response), response.status);
  }
  if (/api[_ -]?key.*(invalid|not valid)|invalid api key|unauthorized|authentication failed/.test(lower)) {
    return new ProviderError(provider, "credentials", detail, 0, response.status);
  }
  if (/model.*(not found|unavailable|not supported)|unknown model/.test(lower)) {
    return new ProviderError(provider, "unavailable", detail, 0, response.status);
  }
  if (response.status === 408 || response.status === 425 || response.status >= 500) {
    return new ProviderError(provider, "temporary", detail, retryAfterMs(response), response.status);
  }
  if (response.status === 401 || response.status === 403) {
    return new ProviderError(provider, "credentials", detail, 0, response.status);
  }
  if (response.status === 404 || response.status === 410) {
    return new ProviderError(provider, "unavailable", detail, 0, response.status);
  }
  // Provider-specific request limits (including Groq TPM/request-size limits)
  // are provider failures: allow the fallback cycle to continue unchanged.
  if (/request too large|tpm|tokens per minute|token.?limit|requested\s+\d+.*limit|limit\s+\d+.*requested/i.test(lower)) {
    return new ProviderError(provider, "rate_limit", detail, retryAfterMs(response), response.status);
  }
  // A request rejected by one provider should not stop attempts with others.
  return new ProviderError(provider, "fatal", detail, 0, response.status);
}

async function requestJson(provider, url, init) {
  let response;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS) });
  } catch (error) {
    const message = aiSafeString(error?.message || error, 300);
    const timeout = error?.name === "TimeoutError" || /timeout|timed out|abort/i.test(message);
    throw new ProviderError(provider, "temporary", timeout ? "request timed out" : "network connection failed");
  }
  let bodyText;
  try {
    bodyText = await response.text();
  } catch (error) {
    throw new ProviderError(provider, "temporary", "connection interrupted while reading provider response");
  }
  let data = {};
  try { data = bodyText ? JSON.parse(bodyText) : {}; } catch (_) {
    if (response.ok) throw new ProviderError(provider, "temporary", "provider returned invalid JSON");
  }
  if (!response.ok) throw classifyHttpError(provider, response, data?.error?.message || data?.message || bodyText);
  return data;
}

function openAICompatibleMessages(messages) {
  return messages.map(message => ({
    role: message.role === "assistant" ? "assistant" : message.role === "system" ? "system" : "user",
    content: String(message.content ?? "")
  }));
}

async function callGemini(env, messages, temperature, maxTokens, scope) {
  const key = env.GEMINI_API_KEY;
  if (!key) throw new ProviderError("Gemini", "missing", "API key is not configured");
  const model = String(env[`${scope.toUpperCase()}_GEMINI_MODEL`] || env.GEMINI_MODEL || "gemini-2.5-flash").trim();
  const system = messages.filter(item => item.role === "system").map(item => String(item.content || "")).join("\n\n");
  const contents = messages.filter(item => item.role !== "system").map(item => ({
    role: item.role === "assistant" ? "model" : "user",
    parts: [{ text: String(item.content ?? "") }]
  }));
  const generationConfig = { maxOutputTokens: maxTokens };
  if (Number.isFinite(temperature)) generationConfig.temperature = temperature;
  const data = await requestJson("Gemini", `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({ ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}), contents, generationConfig })
  });
  const text = data?.candidates?.[0]?.content?.parts?.map(part => part?.text || "").join("") || "";
  if (!text.trim()) throw new ProviderError("Gemini", "unavailable", "model returned no text");
  return { response: text };
}

async function callGroq(env, messages, temperature, maxTokens, scope) {
  const key = env.GROQ_API_KEY;
  if (!key) throw new ProviderError("Groq", "missing", "API key is not configured");
  const model = String(env[`${scope.toUpperCase()}_GROQ_MODEL`] || env.GROQ_MODEL || "openai/gpt-oss-120b").trim();
  const body = { model, messages: openAICompatibleMessages(messages), max_tokens: maxTokens };
  if (Number.isFinite(temperature)) body.temperature = temperature;
  return requestJson("Groq", "https://api.groq.com/openai/v1/chat/completions", {
    method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify(body)
  });
}

async function callOpenRouter(env, messages, temperature, maxTokens, scope) {
  const key = env.OPENROUTER_API_KEY;
  if (!key) throw new ProviderError("OpenRouter", "missing", "API key is not configured");
  const model = String(env[`${scope.toUpperCase()}_OPENROUTER_MODEL`] || env.OPENROUTER_MODEL || "openrouter/free").trim();
  const body = { model, messages: openAICompatibleMessages(messages), max_tokens: maxTokens };
  if (Number.isFinite(temperature)) body.temperature = temperature;
  return requestJson("OpenRouter", "https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json", "http-referer": "https://daki-ai-assistant", "x-title": "DAKI AI Assistant" },
    body: JSON.stringify(body)
  });
}

async function callCloudflare(env, messages, temperature, maxTokens, model) {
  if (!env.AI?.run) throw new ProviderError("Cloudflare Workers AI", "missing", "AI binding is not configured");
  const options = { messages, max_tokens: maxTokens };
  if (Number.isFinite(temperature)) options.temperature = temperature;
  let timeoutId;
  try {
    return await Promise.race([
      env.AI.run(model, options),
      new Promise((_, reject) => {
        timeoutId = setTimeout(() => reject(new ProviderError("Cloudflare Workers AI", "temporary", "request timed out")), PROVIDER_TIMEOUT_MS);
      })
    ]);
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    const message = aiSafeString(error?.message || error, 400);
    if (/quota|rate.?limit|429/i.test(message)) throw new ProviderError("Cloudflare Workers AI", "rate_limit", message);
    if (/timeout|network|fetch|temporar|5\d\d/i.test(message)) throw new ProviderError("Cloudflare Workers AI", "temporary", message);
    throw new ProviderError("Cloudflare Workers AI", "unavailable", message);
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

function logProviderFailure(scope, provider, error) {
  // Never log headers, request bodies, or API keys.
  console.warn(`[AI fallback][${scope}][${provider}] ${error.category}: ${aiSafeString(error.message, 350)}`);
}

/**
 * Run one logical AI request through the ordered providers. `scope` isolates
 * temporary circuit-breaker state between Bot and Business. The caller owns
 * history, system prompts, persistence, and Telegram delivery.
 */
export async function runAIWithRetry(env, messages, temperature = undefined, maxTokens = 2048, model = "@cf/google/gemma-4-26b-a4b-it", options = {}) {
  if (!Array.isArray(messages) || messages.length === 0) throw new TypeError("AI messages must be a non-empty array");
  const scope = options.scope === "bot" ? "bot" : "business";
  const tokenLimit = Math.max(options.fallback === true ? 8 : 128, Math.min(4096, Number(maxTokens) || 2048));

  // Backward compatibility: callers not yet opted into fallback (currently
  // Business) keep the original Workers AI-only, three-attempt behavior.
  // Bot and Business explicitly opt in while retaining independent scope state.
  if (options.fallback !== true) {
    if (!env.AI?.run) throw new Error("Workers AI binding AI is missing");
    let lastError;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const cfOptions = { messages, max_tokens: tokenLimit };
        if (Number.isFinite(temperature)) cfOptions.temperature = temperature;
        return parseAIResponse(await env.AI.run(model, cfOptions));
      } catch (error) {
        lastError = error;
        console.error(`Workers AI attempt ${attempt}/3:`, aiSafeString(error?.message || error));
        if (attempt < 3) await new Promise(resolve => setTimeout(resolve, 350 * attempt));
      }
    }
    throw new Error(`Workers AI failed after 3 attempts: ${aiSafeString(lastError?.message || lastError)}`);
  }

  // Each system (Bot or Business) supplies its own complete system prompt and
  // conversation messages. The runtime preserves those messages and only adapts
  // the request format required by each provider; it never adds a shared persona.
  const cloudflareProvider = { name: "Cloudflare Workers AI", model: String(model || "@cf/google/gemma-4-26b-a4b-it").trim(), call: () => callCloudflare(env, messages, temperature, tokenLimit, model) };
  const alternativeProviders = [
    { name: "Gemini", model: String(env[`${scope.toUpperCase()}_GEMINI_MODEL`] || env.GEMINI_MODEL || "gemini-2.5-flash").trim(), call: () => callGemini(env, messages, temperature, tokenLimit, scope) },
    { name: "Groq", model: String(env[`${scope.toUpperCase()}_GROQ_MODEL`] || env.GROQ_MODEL || "openai/gpt-oss-120b").trim(), call: () => callGroq(env, messages, temperature, tokenLimit, scope) },
    { name: "OpenRouter", model: String(env[`${scope.toUpperCase()}_OPENROUTER_MODEL`] || env.OPENROUTER_MODEL || "openrouter/free").trim(), call: () => callOpenRouter(env, messages, temperature, tokenLimit, scope) }
  ];
  // Bot uses Cloudflare Workers AI as its primary provider; Business retains its existing provider order.
  const providers = scope === "bot"
    ? [cloudflareProvider, ...alternativeProviders]
    : [...alternativeProviders, cloudflareProvider];
  // Endless logical cycle: Cloudflare remains first and is re-probed each cycle.
  // Provider cooldowns temporarily skip unavailable providers, but do not end the cycle.
  // The platform (Worker execution limits) can still terminate a single invocation.
  const failures = [];
  while (true) {
    let attemptedThisCycle = false;
    let nextCooldownMs = Infinity;
    for (const provider of providers) {
      const state = providerState.get(stateKey(scope, provider.name));
      if (state && state.until > Date.now()) {
        nextCooldownMs = Math.min(nextCooldownMs, state.until - Date.now());
        failures.push(`${provider.name}: temporarily skipped (${state.category})`);
        continue;
      }
      if (state) providerState.delete(stateKey(scope, provider.name));
      attemptedThisCycle = true;
      try {
        const raw = await provider.call();
        const parsed = parseAIResponse(raw);
        console.info(`[AI success][${scope}][${provider.name}][${aiSafeString(provider.model, 120)}]`);
        return parsed;
      } catch (error) {
        const failure = error instanceof ProviderError
          ? error
          : new ProviderError(provider.name, "internal", aiSafeString(error?.message || error, 350));
        logProviderFailure(scope, provider.name, failure);
        failures.push(`${provider.name}: ${failure.category}`);
        // Even fatal/internal failures from one provider must not stop fallback.
        // Cool down to avoid hammering providers, then continue the cycle.
        pauseProvider(scope, provider.name,
          failure.category === "fatal" || failure.category === "internal" ? "temporary" : failure.category,
          failure.retryAfterMs);
      }
    }
    if (!attemptedThisCycle) {
      const waitMs = Number.isFinite(nextCooldownMs) ? Math.max(250, nextCooldownMs) : 1000;
      await new Promise(resolve => setTimeout(resolve, Math.min(waitMs, 60_000)));
    }
  }
}
