export const DEFAULT_CUSTOM_EMOJI_PACK_URLS = [
  "https://t.me/addemoji/CenterOfEmoji61682288",
  "https://t.me/addemoji/CenterOfEmoji71658928",
  "https://t.me/addemoji/TajalyanEmoji",
  "https://t.me/addemoji/IconicFlagsEmoji",
  "https://t.me/addemoji/FinanceEmoji",
  "https://t.me/addemoji/OSAM_A",
  "https://t.me/addemoji/bistodo_22",
  "https://t.me/addemoji/ApplicationEmoji",
  "https://t.me/addemoji/IzvrashchenecEv9abot"
];

export function extractCustomEmojiSetName(input) {
  const value = String(input || "").trim();
  let url;
  try { url = new URL(value); } catch (_) { throw new Error("أرسل رابط حزمة Telegram بصيغة https://t.me/addemoji/اسم_الحزمة."); }
  if (url.protocol !== "https:" || !["t.me", "www.t.me", "telegram.me", "www.telegram.me"].includes(url.hostname)) {
    throw new Error("الرابط يجب أن يكون من Telegram.");
  }
  const match = url.pathname.match(/^\/addemoji\/([A-Za-z0-9_]{1,128})\/?$/);
  if (!match) throw new Error("لم أتعرف على رابط حزمة Custom Emoji. استخدم رابط addemoji.");
  return match[1];
}

// Telegram entity offsets and lengths use UTF-16 code units. JavaScript string
// indices/lengths are also UTF-16, so the transformation below preserves them.
export function customEmojiPlaceholdersToHtml(text) {
  return String(text ?? "").replace(/\[(\d{1,20})\]/g, (_match,id)=>`<tg-emoji emoji-id="${id}">🔸</tg-emoji>`);
}

export function sliceEntitiesForText(sourceText, extractedText, sourceEntities = []) {
  const source=String(sourceText ?? "");
  const target=String(extractedText ?? "");
  if(!target) return [];
  const start=source.indexOf(target);
  if(start<0) return [];
  const end=start+target.length;
  return (Array.isArray(sourceEntities)?sourceEntities:[])
    .filter(entity=>Number.isFinite(Number(entity?.offset)) && Number.isFinite(Number(entity?.length)) && Number(entity.offset)>=start && Number(entity.offset)+Number(entity.length)<=end)
    .map(entity=>({...entity,offset:Number(entity.offset)-start}));
}

export function applyCustomEmojiPlaceholders(text, sourceEntities = []) {
  const input = String(text ?? "");
  const entities = Array.isArray(sourceEntities) ? sourceEntities.map(e => ({ ...e })) : [];
  const regex = /\[(\d{1,20})\]/g;
  const matches = [...input.matchAll(regex)];
  if (!matches.length) return { text: input, entities };
  const fallback = "🔸";
  let output = "", cursor = 0;
  const emojiEntities = [], breakpoints = [];
  let delta = 0;
  for (const match of matches) {
    const start = match.index;
    const end = start + match[0].length;
    output += input.slice(cursor, start) + fallback;
    const offset = output.length - fallback.length;
    emojiEntities.push({ type: "custom_emoji", offset, length: fallback.length, custom_emoji_id: match[1] });
    delta += fallback.length - match[0].length;
    breakpoints.push({ end, delta });
    cursor = end;
  }
  output += input.slice(cursor);
  const adjust = offset => {
    let applied = 0;
    for (const point of breakpoints) {
      if (offset >= point.end) applied = point.delta;
      else break;
    }
    return offset + applied;
  };
  const adjusted = entities.map(entity => {
    const oldOffset=Number(entity.offset||0), oldLength=Number(entity.length||0);
    const nextOffset=adjust(oldOffset), nextEnd=adjust(oldOffset+oldLength);
    return { ...entity, offset: nextOffset, length: Math.max(0,nextEnd-nextOffset) };
  });
  return { text: output, entities: [...adjusted, ...emojiEntities].sort((a,b) => a.offset - b.offset) };
}

export async function importCustomEmojiPack(env, tg, link) {
  const setName = extractCustomEmojiSetName(link);
  const result = await tg(env, "getStickerSet", { name: setName });
  if (!result || !Array.isArray(result.stickers)) {
    throw new Error("استجابة Telegram للحزمة غير مكتملة.");
  }
  if (result.sticker_type !== "custom_emoji") {
    throw new Error("هذه الحزمة ليست من نوع Custom Emoji.");
  }
  const stickers = result.stickers.filter(item => item?.custom_emoji_id).slice(0,2000);
  if (!stickers.length) throw new Error("هذه الحزمة لا تحتوي على Custom Emoji قابلة للاستيراد.");
  const now = Date.now();
  await env.DB.prepare(`INSERT INTO system_bot_emoji_packs(set_name,title,emoji_count,added_at,updated_at)
    VALUES(?,?,?,?,?) ON CONFLICT(set_name) DO UPDATE SET title=excluded.title,emoji_count=excluded.emoji_count,updated_at=excluded.updated_at`)
    .bind(setName,String(result.title || setName).slice(0,180),stickers.length,now,now).run();
  const statements=stickers.map(item => env.DB.prepare(`INSERT INTO system_bot_custom_emojis(emoji_id,set_name,emoji,sticker_file_id,keywords,is_favorite,added_at)
    VALUES(?,?,?,?,?,0,?) ON CONFLICT(emoji_id) DO UPDATE SET set_name=excluded.set_name,emoji=excluded.emoji,
    sticker_file_id=excluded.sticker_file_id,keywords=excluded.keywords`)
    .bind(String(item.custom_emoji_id),setName,String(item.emoji || "🔸"),String(item.file_id || ""),"",now));
  if (typeof env.DB.batch === "function") {
    for(let i=0;i<statements.length;i+=100) await env.DB.batch(statements.slice(i,i+100));
  } else {
    for(const statement of statements) await statement.run();
  }
  return { setName, title: String(result.title || setName), count: stickers.length };
}

export async function listCustomEmojiPacks(env) {
  const rows = await env.DB.prepare(`SELECT p.set_name,p.title,p.emoji_count,p.added_at,
    (SELECT COUNT(*) FROM system_bot_custom_emojis e WHERE e.set_name=p.set_name AND e.is_favorite=1) AS favorites
    FROM system_bot_emoji_packs p ORDER BY p.added_at DESC`).all();
  return rows.results || [];
}


export async function listCustomEmojisInPack(env, setName, limit = 12, offset = 0) {
  const safeLimit = Math.max(1, Math.min(24, Number(limit) || 12));
  const safeOffset = Math.max(0, Number(offset) || 0);
  const rows = await env.DB.prepare(`SELECT emoji_id,set_name,emoji,keywords,is_favorite
    FROM system_bot_custom_emojis WHERE set_name=? ORDER BY added_at,emoji_id LIMIT ? OFFSET ?`)
    .bind(String(setName), safeLimit, safeOffset).all();
  const count = await env.DB.prepare(`SELECT COUNT(*) AS total FROM system_bot_custom_emojis WHERE set_name=?`)
    .bind(String(setName)).first();
  return { items: rows.results || [], total: Number(count?.total || 0), offset: safeOffset, limit: safeLimit };
}

export async function removeCustomEmojiPack(env, setName) {
  await env.DB.prepare("DELETE FROM system_bot_custom_emojis WHERE set_name=?").bind(String(setName)).run();
  await env.DB.prepare("DELETE FROM system_bot_emoji_packs WHERE set_name=?").bind(String(setName)).run();
}

export async function searchCustomEmojis(env, query = "", limit = 30) {
  const term = `%${String(query || "").slice(0,80)}%`;
  const rows = await env.DB.prepare(`SELECT emoji_id,set_name,emoji,keywords,is_favorite FROM system_bot_custom_emojis
    WHERE emoji LIKE ? OR emoji_id LIKE ? OR keywords LIKE ? ORDER BY is_favorite DESC,emoji_id LIMIT ?`)
    .bind(term,term,term,Math.max(1,Math.min(100,Number(limit)||30))).all();
  return rows.results || [];
}

export async function toggleCustomEmojiFavorite(env, emojiId) {
  await env.DB.prepare(`UPDATE system_bot_custom_emojis SET is_favorite=CASE WHEN is_favorite=1 THEN 0 ELSE 1 END WHERE emoji_id=?`).bind(String(emojiId)).run();
  return await env.DB.prepare("SELECT is_favorite FROM system_bot_custom_emojis WHERE emoji_id=?").bind(String(emojiId)).first();
}

export async function updateCustomEmojiKeywords(env, emojiId, keywords) {
  await env.DB.prepare("UPDATE system_bot_custom_emojis SET keywords=? WHERE emoji_id=?")
    .bind(String(keywords || "").slice(0,240),String(emojiId)).run();
}

export async function getCustomEmoji(env, emojiId) {
  return env.DB.prepare("SELECT emoji_id,set_name,emoji,sticker_file_id,keywords,is_favorite FROM system_bot_custom_emojis WHERE emoji_id=?")
    .bind(String(emojiId)).first();
}
