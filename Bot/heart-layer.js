import { addTraceProviderEvent, failBotTrace } from "./trace-journal.js";
import { isBotProviderOutage, markBotAIRecovered, notifyBotAIOutage } from "./outage.js";

// Heart Layer intentionally performs one D1 write for an ordinary group message.
// Context reads and AI calls happen only when a member explicitly addresses DAKI.
const CONTEXT_WINDOW = 10;
const CONTEXT_STORAGE_LIMIT = 30;
const CONTEXT_WINDOW_MS = 15 * 60 * 1000;
const CONTEXT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const BOT_CONTEXT_USER_ID = "__daki_bot__";

function plain(value, max = 600) {
  return String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

export function isHeartMessageCandidate(msg) {
  if (!msg?.chat || !msg?.from || msg.from.is_bot) return false;
  if (!["group", "supergroup"].includes(msg.chat.type)) return false;
  const text = plain(msg.text || msg.caption || "", 2000);
  return !!text && !text.startsWith("/");
}

export function isHeartLayerEnabled(groupConfig = {}) {
  return groupConfig.heart_layer_enabled !== "0";
}

export function parseHeartDecision(value) {
  const raw = String(value || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return { decision: "PASS", reply: "" };
  try {
    const parsed = JSON.parse(raw.slice(start, end + 1));
    const decision = String(parsed.decision || "").toUpperCase();
    if (!["REPLY", "WAIT", "PASS"].includes(decision)) return { decision: "PASS", reply: "" };
    const reply = decision === "REPLY" ? plain(parsed.reply, 1200) : "";
    return reply ? { decision, reply } : { decision: decision === "REPLY" ? "PASS" : decision, reply: "" };
  } catch (_) {
    return { decision: "PASS", reply: "" };
  }
}

function recordStage(trace, key, started) {
  if (trace && Number.isFinite(started)) trace.stages[key] = Number(Math.max(0, performance.now() - started).toFixed(2));
}

export function isExplicitlyAddressedToBot(msg, botUsername = "") {
  const text = plain(msg?.text || msg?.caption || "", 2000);
  const escapedUsername = String(botUsername).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (botUsername && new RegExp(`@${escapedUsername}\\b`, "i").test(text)) return true;
  if (/(^|[^\p{L}\p{N}_])(?:يا\s*)?(?:بوت|داكي)(?=$|[^\p{L}\p{N}_])/iu.test(text)) return true;
  const replied = msg?.reply_to_message;
  if (!replied?.from?.is_bot) return false;
  const repliedUsername = String(replied.from.username || "").replace(/^@/, "").toLowerCase();
  return !botUsername || !repliedUsername || repliedUsername === String(botUsername).toLowerCase();
}

function messageWithReplyContext(msg) {
  const body = plain(msg?.text || msg?.caption || "", 900);
  const replied = msg?.reply_to_message;
  if (!replied) return body;
  const quoted = plain(replied.text || replied.caption || "", 360);
  const name = plain([replied.from?.first_name, replied.from?.last_name].filter(Boolean).join(" ") || replied.from?.username || (replied.from?.is_bot ? "DAKI" : "عضو"), 80);
  if (!quoted) return body;
  const parent = replied.reply_to_message;
  const parentText = parent ? plain(parent.text || parent.caption || "", 220) : "";
  const parentName = parent ? plain([parent.from?.first_name, parent.from?.last_name].filter(Boolean).join(" ") || parent.from?.username || "عضو", 60) : "";
  const chain = parentText ? ` [والرسالة المشار إليها قبلها من ${parentName}: «${parentText}»]` : "";
  return `[يرد على رسالة ${name} (ID:${replied.message_id ?? "?"}): «${quoted}»${chain}] ${body}`.slice(0, 900);
}

export async function processHeartMessage(env, msg, options = {}) {
  const { groupConfig = {}, botUsername = "", sendMessage, trace = null } = options;
  if (!isHeartMessageCandidate(msg)) return { considered: false, decision: "PASS" };
  if (!isHeartLayerEnabled(groupConfig)) return { considered: false, decision: "PASS", disabled: true };

  const chatId = String(msg.chat.id);
  const userId = String(msg.from.id);
  const now = Date.now();
  const explicitlyAddressed = isExplicitlyAddressedToBot(msg, botUsername);
  // Passive messages are not written to D1. Telegram already includes the
  // replied-to message in the update, so persist only DAKI's own short-lived
  // replies and fetch them only when a member explicitly asks for an opinion.
  if (!explicitlyAddressed) return { considered: false, decision: "WAIT", reason: "not_addressed" };

  const contextStarted = performance.now();
  const recent = await env.DB.prepare(`SELECT message_id,user_id,display_name,reply_to_message_id,message_text,created_at
    FROM system_bot_heart_context
    WHERE chat_id=? AND user_id=? AND created_at>=?
    ORDER BY created_at DESC LIMIT ?`)
    .bind(chatId, BOT_CONTEXT_USER_ID, now - CONTEXT_WINDOW_MS, CONTEXT_WINDOW).all();
  const messages = (recent.results || []).reverse();
  recordStage(trace, "heart_context_read_ms", contextStarted);

  const aiStarted = performance.now();
  let deliveryAttempted = false;
  trace && (trace.currentStage = "heart_layer_decision");
  try {
    const [database, ai] = await Promise.all([
      import("../shared/system-database.js"),
      import("./ai.js")
    ]);
    const [config, instructions] = await Promise.all([
      database.loadSystemConfig(env, "bot"),
      database.loadSystemInstructions(env, "bot")
    ]);
    const labels = { personality: "الشخصية", tone: "نبرة الرد", language: "لغة الرد", detail: "مستوى التفصيل", topic: "مجال البوت", extra_rules: "قواعد إضافية" };
    const extraInstructions = `أنت داكي، المساعد الاجتماعي في هذه المجموعة. أُرسلت إليك رسالة تخاطبك مباشرة أو تسألك عن رأيك. افهم الرسالة الحالية والرسالة التي يرد عليها العضو، واستخدم سياق المجموعة وردودك السابقة. أجب عن المقصود تحديداً، ولا تنتظر عدداً معيناً من الرسائل. إذا كان السؤال يطلب رأيك في كلام عضو، ناقش كلامه لا آخر رسالة عشوائياً. حافظ على شخصية داكي الأساسية. لا تقل إنك تراقب المحادثة. أخرج JSON فقط بالشكل: {"decision":"REPLY|PASS","reply":"نص الرد عند REPLY فقط"}. أجب REPLY عندما يكون هناك سؤال أو طلب واضح، وإلا PASS.`;
    const system = ai.buildBotSystemPrompt({ config, instructions, labels, extraInstructions });
    const transcript = messages.map(item => {
      const speaker = String(item.user_id) === BOT_CONTEXT_USER_ID ? "DAKI (رد سابق)" : plain(item.display_name, 80);
      const reply = item.reply_to_message_id ? ` (يرد على الرسالة ${item.reply_to_message_id})` : "";
      return `${speaker}${reply}: ${plain(item.message_text, 900)}`;
    }).join("\n");
    const currentTarget = msg.reply_to_message?.message_id ?? msg.message_id;
    const configuredModel = groupConfig.model || config.model;
    const selectedModel = ai.ALLOWED_AI_MODELS.includes(configuredModel) ? configuredModel : ai.MODEL;
    const result = await ai.runAIWithRetry(env, [
      { role: "system", content: system },
      { role: "user", content: `ردودك السابقة ذات الصلة في المجموعة:\n${transcript || "لا توجد ردود سابقة محفوظة."}\n\nرسالة العضو الحالية وسياق الرد المقتبس منها:\n${messageWithReplyContext(msg)}\n\nالرسالة المستهدفة ID: ${currentTarget ?? "لا توجد"}\n\nأجب عن الكلام الذي يرد عليه العضو، لا عن رسالة أخرى.` }
    ], 0.35, 220, selectedModel, {
      fallback: true,
      scope: "bot",
      onProviderEvent: event => addTraceProviderEvent(trace, event)
    });
    recordStage(trace, "heart_layer_ai_decision_ms", aiStarted);

    const outcome = parseHeartDecision(result.reply);
    // A PASS or malformed model response must not swallow an explicitly
    // addressed message. Let the ordinary Bot pipeline handle that request.
    if (outcome.decision !== "REPLY") return { considered: true, decision: "PASS", handled: false };

    const deliveryStarted = performance.now();
    trace && (trace.currentStage = "heart_layer_reply_delivery");
    deliveryAttempted = true;
    const sent = await sendMessage(env, msg.chat.id, outcome.reply, {
      reply_parameters: { message_id: currentTarget, allow_sending_without_reply: true }
    });
    recordStage(trace, "heart_layer_reply_delivery_ms", deliveryStarted);
    // Recovery is announced only after Telegram confirms that a real reply was sent.
    try { await markBotAIRecovered(env, sendMessage); }
    catch (recoveryError) { console.warn("DAKI_HEART_RECOVERY_NOTICE_FAILED", plain(recoveryError?.message || recoveryError, 180)); }

    // Keep DAKI's own response in the same short-lived context so later replies
    // never make the model forget what it said moments earlier.
    if (sent?.message_id != null) {
      await env.DB.prepare(`INSERT OR IGNORE INTO system_bot_heart_context
        (chat_id,message_id,user_id,display_name,reply_to_message_id,message_text,created_at)
        VALUES(?,?,?,?,?,?,?)`).bind(
          chatId,
          String(sent.message_id),
          BOT_CONTEXT_USER_ID,
          "DAKI",
          String(msg.message_id || ""),
          outcome.reply,
          Date.now()
        ).run();
    }
    return { considered: true, decision: "REPLY", handled: true };
  } catch (error) {
    recordStage(trace, "heart_layer_ai_decision_ms", aiStarted);
    failBotTrace(trace, trace?.currentStage || "heart_layer_decision", error);
    console.warn("DAKI_HEART_LAYER_FAILED", plain(error?.message || error, 180));
    if (isBotProviderOutage(error)) {
      try { await notifyBotAIOutage(env, `heart-layer:${chatId}:${userId}`, sendMessage); }
      catch (outageError) { console.warn("DAKI_HEART_OUTAGE_NOTICE_FAILED", plain(outageError?.message || outageError, 180)); }
    }
    // A complete provider outage should not trigger a second AI rotation for
    // the same update. Other failures may fall through to the ordinary handler.
    return { considered: true, decision: "PASS", failed: true, handled: deliveryAttempted || isBotProviderOutage(error) };
  }
}

export { messageWithReplyContext };

export const HEART_LAYER_POLICY = Object.freeze({
  contextWindow: CONTEXT_WINDOW,
  contextStorageLimit: CONTEXT_STORAGE_LIMIT,
  contextWindowMinutes: CONTEXT_WINDOW_MS / 60000,
  contextMaxAgeMs: CONTEXT_MAX_AGE_MS,
  minMessages: 0,
  minSpeakers: 0,
  decisionCooldownMs: 0,
  d1WritesPerPassiveMessage: 0,
  d1ReadsPerPassiveMessage: 0,
  aiCallsPerPassiveMessage: 0
});
