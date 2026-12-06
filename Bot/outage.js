import { applyCustomEmojiPlaceholders } from "./custom-emoji.js";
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

export async function queueBotAnnouncement(env, dedupeKey, kind, text) {
  if (!env?.DB) throw new Error("D1 binding DB is unavailable");
  const result = await env.DB.prepare(`INSERT OR IGNORE INTO system_bot_announcements_outbox
    (dedupe_key, kind, chat_id, message_text, status, attempts, next_attempt_at)
    VALUES (?, ?, ?, ?, 'pending', 0, ?)`)
    .bind(String(dedupeKey).slice(0, 180), String(kind).slice(0, 40), UPDATES_CHANNEL, String(text).slice(0, 3900), Date.now()).run();
  return Number(result?.meta?.changes || 0) > 0;
}

export async function reconcileBotOutageAnnouncements(env) {
  if (!env?.DB) return false;
  const state = await env.DB.prepare(`SELECT outage_id,is_outage,recovered_at
    FROM system_bot_ai_outage WHERE id=1`).first();
  if (!state || !Number(state.outage_id)) return false;
  if (Number(state.is_outage) === 1) {
    await queueBotAnnouncement(env, `bot-outage:${Number(state.outage_id)}`, "outage",
      `⚠️︙تنبيه تقني\n\nنواجه حالياً عطلاً مؤقتاً في خدمات الذكاء الاصطناعي لدى DAKI.\nالحالة: جارٍ العمل على استعادة الخدمة\nالتاريخ: ${dateLabel()}\nسنوافيكم بالتحديث عند عودة الخدمة.`);
  } else if (state.recovered_at) {
    await queueBotAnnouncement(env, `bot-outage:${Number(state.outage_id)}:recovered`, "recovery",
      `✓︙تمت استعادة الخدمة\n\nعاد DAKI للعمل بنجاح، وأصبحت خدمات الذكاء الاصطناعي متاحة مجدداً.\nالحالة: تعمل الخدمة بصورة طبيعية\nالتاريخ: ${dateLabel()}\nشكراً لصبركم!`);
  }
  return true;
}

export async function flushBotAnnouncements(env, sendMessage, limit = 10) {
  if (!env?.DB || typeof sendMessage !== "function") return { attempted: 0, sent: 0, failed: 0 };
  await env.DB.prepare(`UPDATE system_bot_announcements_outbox SET status='pending', updated_at=?
    WHERE status='sending' AND updated_at<?`).bind(Date.now(), Date.now() - 120_000).run();
  await env.DB.prepare(`DELETE FROM system_bot_announcements_outbox
    WHERE status='sent' AND sent_at<?`).bind(Date.now() - 90 * 24 * 60 * 60 * 1000).run();
  const due = await env.DB.prepare(`SELECT id,dedupe_key,chat_id,message_text,attempts,kind
    FROM system_bot_announcements_outbox
    WHERE status='pending' AND next_attempt_at<=?
    ORDER BY id LIMIT ?`).bind(Date.now(), Math.max(1, Math.min(25, Number(limit) || 10))).all();
  let attempted = 0, sent = 0, failed = 0;
  for (const item of due.results || []) {
    const claim = await env.DB.prepare(`UPDATE system_bot_announcements_outbox
      SET status='sending', updated_at=? WHERE id=? AND status='pending' AND next_attempt_at<=?`)
      .bind(Date.now(), item.id, Date.now()).run();
    if (!Number(claim?.meta?.changes || 0)) continue;
    attempted++;
    try {
      const setting = await env.DB.prepare("SELECT config_value FROM system_config WHERE system_scope='bot' AND config_key=?").bind(`custom_emoji_default_${item.kind}`).first();
      const emojiId=String(setting?.config_value||"").trim();
      const messageText=emojiId && /^\d{1,20}$/.test(emojiId) ? `[${emojiId}] ${item.message_text}` : item.message_text;
      const prepared=applyCustomEmojiPlaceholders(messageText);
      await sendMessage(env,item.chat_id,prepared.text,prepared.entities.length?{entities:prepared.entities}:{} ,item.kind);
      await env.DB.prepare(`UPDATE system_bot_announcements_outbox
        SET status='sent', sent_at=?, updated_at=?, last_error=NULL WHERE id=? AND status='sending'`)
        .bind(Date.now(), Date.now(), item.id).run();
      sent++;
    } catch (error) {
      const attempts = Number(item.attempts || 0) + 1;
      const delay = Math.min(6 * 60 * 60 * 1000, 30_000 * (2 ** Math.min(attempts - 1, 10)));
      await env.DB.prepare(`UPDATE system_bot_announcements_outbox
        SET status='pending', attempts=?, next_attempt_at=?, updated_at=?, last_error=? WHERE id=? AND status='sending'`)
        .bind(attempts, Date.now() + delay, Date.now(), String(error?.message || error).slice(0, 500), item.id).run();
      failed++;
      console.error("[BOT ANNOUNCEMENT] Delivery failed:", String(error?.message || error).slice(0, 240));
    }
  }
  return { attempted, sent, failed };
}

async function publish(env, sendMessage, dedupeKey, kind, text) {
  await queueBotAnnouncement(env, dedupeKey, kind, text);
  return flushBotAnnouncements(env, sendMessage, 5);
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
    await publish(env, sendMessage, `bot-outage:${Number(state.outage_id)}`, "outage",
      `⚠️︙تنبيه تقني\n\nنواجه حالياً عطلاً مؤقتاً في خدمات الذكاء الاصطناعي لدى DAKI.\nالحالة: جارٍ العمل على استعادة الخدمة\nالتاريخ: ${dateLabel()}\nسنوافيكم بالتحديث عند عودة الخدمة.`);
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
  await publish(env, sendMessage, `bot-outage:${Number(transition.outage_id)}:recovered`, "recovery",
    `✓︙تمت استعادة الخدمة\n\nعاد DAKI للعمل بنجاح، وأصبحت خدمات الذكاء الاصطناعي متاحة مجدداً.\nالحالة: تعمل الخدمة بصورة طبيعية\nالتاريخ: ${dateLabel()}\nشكراً لصبركم!`);
  return true;
}

export async function queueReleaseAnnouncement(env, versionId, notes = {}) {
  const version = String(notes.version || "").trim() || "تحديث جديد";
  const title = String(notes.title || "تحديث جديد من DAKI").trim();
  const sections = [];
  for (const [heading, values] of [["الإضافات", notes.added], ["التحسينات", notes.improved], ["الإصلاحات", notes.fixed]]) {
    const list = (Array.isArray(values) ? values : []).map(value => String(value).trim()).filter(Boolean).slice(0, 8);
    if (list.length) sections.push(`${heading}:\n${list.map(value => `• ${value}`).join("\n")}`);
  }
  const text = `✦︙تحديث جديد — DAKI ${version}\n\n${title}\n\n${sections.join("\n\n") || "تم نشر إصدار جديد من DAKI."}\n\nالتاريخ: ${dateLabel()}\nقناة التحديثات: ${UPDATES_URL}`.slice(0, 3900);
  return queueBotAnnouncement(env, `release:${String(versionId).slice(0, 140)}`, "release", text);
}

export const botOutageReply = Object.freeze({
  text: "✿︙عذراً!\nنواجه مشكلة تقنية مؤقتة، وسيعود داكي للعمل قريباً.",
  reply_markup: { inline_keyboard: [[{ text: "التحديثات", url: UPDATES_URL }]] }
});

export function isBotProviderOutage(error) {
  const message = String(error?.message || error || "");
  return /^All bot AI providers (?:failed in this rotation pass|are temporarily unavailable)\b/i.test(message);
}
