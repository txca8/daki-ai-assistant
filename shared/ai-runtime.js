function aiSafeString(value, max = 700) { return String(value ?? "").slice(0, max); }

export function parseAIResponse(result) {
  let raw = result?.response ?? result?.choices?.[0]?.message?.content ?? result?.result?.response ?? result?.output ?? "";
  if (typeof raw !== "string") { if (raw && typeof raw === "object") raw = raw.text ?? raw.content ?? JSON.stringify(raw); else raw = String(raw ?? ""); }
  let cleaned = raw.replace(/^\s*```(?:json|text)?\s*/i, "").replace(/\s*```\s*$/i, "").trim();
  if (!cleaned) throw new Error("Workers AI returned an empty response");
  const start = cleaned.indexOf("{"); const end = cleaned.lastIndexOf("}");
  if (start >= 0 && end > start) { try { const parsed = JSON.parse(cleaned.slice(start, end + 1)); if (typeof parsed.reply === "string" && parsed.reply.trim()) return { reply: parsed.reply.trim(), need_human: parsed.need_human === true }; } catch (_) {} }
  cleaned = cleaned.replace(/^\s*[\"']?reply[\"']?\s*:\s*/i, "").trim();
  return { reply: cleaned.slice(0, 18000), need_human: false };
}

export async function runAIWithRetry(env, messages, temperature = undefined, maxTokens = 2048, model = MODEL) {
  const attempts = 3; let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try { const options = { messages, max_tokens: Math.max(128, Math.min(4096, Number(maxTokens) || 2048)) };
      if (Number.isFinite(temperature)) options.temperature = Math.max(0, Math.min(2, temperature));
      return parseAIResponse(await env.AI.run(model, options));
    } catch (error) { lastError = error; console.error(`Workers AI attempt ${attempt}/${attempts}:`, aiSafeString(error?.message || error)); if (attempt < attempts) await new Promise(resolve => setTimeout(resolve, 350 * attempt)); }
  }
  throw new Error(`Workers AI failed after ${attempts} attempts: ${aiSafeString(lastError?.message || lastError)}`);
}
