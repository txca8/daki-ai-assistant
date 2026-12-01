import BotWorker from "./Bot/bot.js";
import BusinessWorker from "./Business/business.js";

// Root entry point: webhook validation and routing only.
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json; charset=utf-8" }
});

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/health")) {
      return json({ ok: true, service: "DAKI", status: "running", modules: ["Bot", "Business"] });
    }
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });

    let update;
    try { update = await request.clone().json(); }
    catch (_) { return new Response("Invalid JSON", { status: 400 }); }
    if (!update || typeof update !== "object" || Array.isArray(update))
      return new Response("Invalid Telegram update", { status: 400 });

    // Telegram Business messages are handled only by the Business module.
    // Bot updates go to Bot; namespaced Business controls go to Business.
    const callbackData = String(update.callback_query?.data || "");
    // Business pause/resume buttons carry an explicit namespace because Telegram
    // callback_query.message may omit business_connection_id.
    const isBusinessCallback = Boolean(update.callback_query?.message?.business_connection_id)
      || callbackData.startsWith("business:user:");
    const isBusinessUpdate = Boolean(update.business_message || update.edited_business_message || isBusinessCallback);
    const isBotUpdate = Boolean(update.message || update.edited_message || update.callback_query || update.inline_query || update.channel_post || update.edited_channel_post || update.chat_member || update.my_chat_member);
    if (isBusinessUpdate) return BusinessWorker.fetch(request, env, ctx);
    if (isBotUpdate) return BotWorker.fetch(request, env, ctx);
    // Ignore unsupported update types without invoking either system's business logic.
    return new Response("OK", { status: 200 });
  }
};
