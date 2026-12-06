const ACTIVE_STATUSES = new Set(["member", "administrator", "creator"]);

export function isTelegramMember(member) {
  const status = String(member?.status || "");
  return ACTIVE_STATUSES.has(status) || (status === "restricted" && member?.is_member === true);
}

export function parseSubscriptionInput(raw) {
  const value = String(raw || "").trim();
  if (!value) throw new Error("أرسل @username أو ID للمجموعة/القناة، ويمكن إضافة رابط الدعوة بعد مسافة.");
  const parts = value.split(/\s+/);
  const chat = parts[0];
  const invite = parts[1] || "";
  if (!(chat.startsWith("@") && /^@[A-Za-z0-9_]{5,32}$/.test(chat)) && !/^-(?:100)?\d{5,}$/.test(chat)) {
    throw new Error("المعرّف غير صالح. استخدم @username للقناة العامة أو ID يبدأ بـ -100 للقناة/المجموعة الخاصة.");
  }
  if (invite) {
    let parsed;
    try { parsed = new URL(invite); } catch (_) { throw new Error("رابط الدعوة غير صالح."); }
    if (parsed.protocol !== "https:" || !["t.me", "www.t.me", "telegram.me", "www.telegram.me"].includes(parsed.hostname)) {
      throw new Error("يجب أن يكون رابط الدعوة من Telegram ويبدأ بـ https://.");
    }
  }
  return { chat, invite_link: invite || null };
}

export async function listSubscriptionChats(env) {
  const rows = await env.DB.prepare(`SELECT id,chat_id,title,username,invite_link,chat_type,added_at
    FROM system_bot_subscription_chats ORDER BY added_at,id`).all();
  return rows.results || [];
}

export async function addSubscriptionChat(env, chat, inviteLink = null) {
  const info = await chat;
  const chatId = String(info.id);
  const title = String(info.title || info.first_name || info.username || chatId).slice(0, 180);
  const username = info.username ? String(info.username) : null;
  await env.DB.prepare(`INSERT INTO system_bot_subscription_chats(chat_id,title,username,invite_link,chat_type,added_at)
    VALUES(?,?,?,?,?,?) ON CONFLICT(chat_id) DO UPDATE SET title=excluded.title,username=excluded.username,
    invite_link=COALESCE(excluded.invite_link,system_bot_subscription_chats.invite_link),chat_type=excluded.chat_type`)
    .bind(chatId,title,username,inviteLink, String(info.type || "channel"),Date.now()).run();
  return { id: chatId, title, username, invite_link: inviteLink, chat_type: String(info.type || "channel") };
}

export async function deleteSubscriptionChat(env, id) {
  await env.DB.prepare("DELETE FROM system_bot_subscription_chats WHERE id=?").bind(Number(id)).run();
}

export async function checkAllSubscriptions(env, userId, tg) {
  const chats = await listSubscriptionChats(env);
  if (!chats.length) return { ok: true, missing: [], all: [] };
  const missing = [];
  for (const chat of chats.slice(0, 80)) {
    try {
      const member = await tg(env, "getChatMember", { chat_id: chat.chat_id, user_id: Number(userId) });
      if (!isTelegramMember(member)) missing.push(chat);
    } catch (_) {
      // A failed membership lookup must not grant access.
      missing.push(chat);
    }
  }
  return { ok: missing.length === 0, missing, all: chats };
}

export function subscriptionKeyboard(chats) {
  const rows = [];
  for (const chat of chats.slice(0, 80)) {
    const url = chat.username ? `https://t.me/${chat.username}` : chat.invite_link;
    if (url) rows.push([{ text: String(chat.title || "الاشتراك").slice(0, 60), url }]);
  }
  rows.push([{ text: "تحقق من الاشتراك", callback_data: "subscription:check" }]);
  return { inline_keyboard: rows };
}
