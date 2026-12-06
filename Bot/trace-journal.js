const TRACE_RETENTION_DAYS = 3;

function safe(value, max = 120) {
  return String(value ?? "").replace(/[\r\n\t]+/g, " ").slice(0, max);
}

function updateType(update = {}) {
  for (const key of ["message", "edited_message", "callback_query", "inline_query", "chat_member", "my_chat_member", "channel_post", "edited_channel_post"]) {
    if (update?.[key]) return key;
  }
  return "unknown";
}

export function createBotTrace(update = {}, requestStartedAt = Date.now()) {
  const message = update.message || update.edited_message || update.callback_query?.message || update.channel_post || update.edited_channel_post;
  return {
    id: globalThis.crypto?.randomUUID?.() || `tr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`,
    updateId: update.update_id == null ? null : String(update.update_id),
    updateType: updateType(update),
    chatId: message?.chat?.id == null ? null : String(message.chat.id),
    startedAt: Number.isFinite(Number(requestStartedAt)) ? Number(requestStartedAt) : Date.now(),
    finishedAt: null,
    status: "running",
    failedStage: null,
    errorCode: null,
    errorType: null,
    provider: null,
    model: null,
    providerAttempts: [],
    stages: Object.create(null),
    currentStage: "webhook_dispatch"
  };
}

export function startTraceStage(trace, name) {
  if (!trace) return 0;
  trace.currentStage = safe(name, 80);
  return performance.now();
}

export function endTraceStage(trace, name, startedAt) {
  if (!trace || !Number.isFinite(startedAt)) return;
  trace.stages[safe(name, 80)] = Number(Math.max(0, performance.now() - startedAt).toFixed(2));
}

export function addTraceProviderEvent(trace, event) {
  if (!trace || !event) return;
  const item = {
    provider: safe(event.provider, 80),
    model: safe(event.model, 120),
    status: event.status === "success" ? "success" : event.status === "skipped" ? "skipped" : "failed",
    duration_ms: Number.isFinite(Number(event.duration_ms)) ? Number(Number(event.duration_ms).toFixed(2)) : null,
    error_type: safe(event.error_type, 60) || null,
    error_code: Number.isFinite(Number(event.error_code)) && Number(event.error_code) > 0 ? Number(event.error_code) : null
  };
  trace.providerAttempts.push(item);
  if (trace.providerAttempts.length > 6) trace.providerAttempts.shift();
  if (item.status === "success") {
    trace.provider = item.provider;
    trace.model = item.model;
  }
}

export function failBotTrace(trace, stage, error) {
  if (!trace) return;
  trace.status = "failed";
  trace.failedStage = safe(stage || trace.currentStage || "unknown", 80);
  trace.errorType = safe(error?.name || error?.category || "Error", 80);
  const status = Number(error?.status || error?.statusCode || 0);
  trace.errorCode = status > 0 ? String(status) : safe(error?.code || error?.category || "UNCLASSIFIED", 80);
}

export async function persistBotTrace(env, trace) {
  if (!env?.DB?.prepare || !trace) return false;
  const finishedAt = Date.now();
  trace.finishedAt = finishedAt;
  if (trace.status === "running") trace.status = "success";
  try {
    await env.DB.prepare(`INSERT OR REPLACE INTO system_bot_trace_journal
      (id,system_scope,update_id,update_type,chat_id,status,started_at,finished_at,total_ms,
       failed_stage,error_code,error_type,provider,model,stages_json,provider_attempts_json)
      VALUES(?,'bot',?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(
        safe(trace.id, 80),
        trace.updateId,
        safe(trace.updateType, 60),
        trace.chatId,
        safe(trace.status, 20),
        new Date(trace.startedAt).toISOString(),
        new Date(finishedAt).toISOString(),
        Math.max(0, finishedAt - trace.startedAt),
        trace.failedStage,
        trace.errorCode,
        trace.errorType,
        trace.provider,
        trace.model,
        JSON.stringify(trace.stages || {}),
        JSON.stringify(trace.providerAttempts || [])
      ).run();
    return true;
  } catch (error) {
    // Trace logging is best-effort and must never fail a Telegram update.
    console.warn("DAKI_TRACE_JOURNAL_WRITE_FAILED", safe(error?.message || error, 180));
    return false;
  }
}

export const TRACE_RETENTION = Object.freeze({ days: TRACE_RETENTION_DAYS, milliseconds: TRACE_RETENTION_DAYS * 24 * 60 * 60 * 1000 });
