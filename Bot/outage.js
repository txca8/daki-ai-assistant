const UPDATES_CHANNEL = "@DakiUpdates";
const UPDATES_URL = "https://t.me/DakiUpdates";

function dateLabel() {
  return new Intl.DateTimeFormat("ar-IQ", {
    day: "2-digit", month: "long", year: "numeric", timeZone: "Asia/Baghdad"
  }).format(new Date());
}

async function ensureState(env) {
  if (!env?.DB) throw new Error("D1 binding DB is unavailable");
  await env.DB.prepare(
    "INSERT OR IGNORE INTO system_bot_ai_outage (id, outage_id, is_outage) VALUES (1, 0, 0)"
  ).run();
}

async function publish(env, sendMessage, text) {
  try {
    await sendMessage(env, UPDATES_CHANNEL, text);
  } catch (error) {
    console.error("[BOT OUTAGE] Updates channel delivery failed:", String(error?.message || error).slice(0, 300));
  }
}

export async function notifyBotAIOutage(env, userId, sendMessage) {
  await ensureState(env);
  const transition = await env.DB.prepare(
    "UPDATE system_bot_ai_outage SET outage_id = outage_id + 1, is_outage = 1, started_at = CURRENT_TIMESTAMP, recovered_at = NULL WHERE id = 1 AND is_outage = 0 RETURNING outage_id"
  ).first();
  const state = await env.DB.prepare(
    "SELECT outage_id FROM system_bot_ai_outage WHERE id = 1 AND is_outage = 1"
  ).first();
  if (!state) return { notifyUser: false, outageId: null };

  if (transition) {
    await publish(env, sendMessage,
      `⚠️︙تنبيه تقني\n\nنواجه حالياً عطلاً مؤقتاً في خدمة DAKI.\nالحالة: جاري العمل على استعادة الخدمة\nالتاريخ: ${dateLabel()}\nسنوافيكم بالتحديث عند عودة الخدمة.`);
  }

  const inserted = await env.DB.prepare(
    "INSERT OR IGNORE INTO system_bot_ai_outage_notified (outage_id, user_id) VALUES (?, ?)"
  ).bind(Number(state.outage_id), String(userId)).run();
  return { notifyUser: Number(inserted?.meta?.changes || 0) > 0, outageId: Number(state.outage_id) };
}

export async function releaseBotAIOutageNotification(env, outageId, userId) {
  if (!env?.DB || !Number.isFinite(Number(outageId))) return;
  await env.DB.prepare(
    "DELETE FROM system_bot_ai_outage_notified WHERE outage_id = ? AND user_id = ?"
  ).bind(Number(outageId), String(userId)).run();
}

export async function markBotAIRecovered(env, sendMessage) {
  if (!env?.DB) throw new Error("D1 binding DB is unavailable");
  const transition = await env.DB.prepare(
    "UPDATE system_bot_ai_outage SET is_outage = 0, recovered_at = CURRENT_TIMESTAMP WHERE id = 1 AND is_outage = 1 RETURNING outage_id"
  ).first();
  if (!transition) return false;
  await publish(env, sendMessage,
    `✓︙تمت استعادة الخدمة\n\nعاد DAKI للعمل بنجاح، وأصبحت خدمات الذكاء الاصطناعي متاحة مجدداً.\nالحالة: تعمل الخدمة بصورة طبيعية\nالتاريخ: ${dateLabel()}\nشكراً لصبركم!`);
  return true;
}

export const botOutageReply = Object.freeze({
  text: "✿︙عذراً!\nنواجه مشكلة تقنية مؤقتة، وسيعود داكي للعمل قريباً.",
  reply_markup: { inline_keyboard: [[{ text: "التحديثات", url: UPDATES_URL }]] }
});

export function isBotProviderOutage(error) {
  const message = String(error?.message || error || "");
  return /^All bot AI providers (?:failed in this rotation pass|are temporarily unavailable)\b/i.test(message);
}
