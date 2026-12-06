
import BotWorker from "./Bot/bot.js";
import { CHALLENGE_END_JPG_BASE64 } from "./shared/challenge-art.js";
import BusinessWorker from "./Business/business.js";
import { purgeExpiredTursoGroupMemory } from "./database/turso.js";
import {
  purgeExpiredNeonMessageClaims,
  purgeExpiredBusinessMessages,
  purgeExpiredBotMessages
} from "./database/neon.js";
import { upsertKnowledgeEntry, deleteKnowledgeEntry, retryPendingKnowledgeVectorDeletes, retryPendingKnowledgeVectorUpserts } from "./shared/knowledge-context.js";
import { testConfiguredServices } from "./config/services.js";
import { rememberLongTermFact, forgetLongTermFact, listLongTermMemories } from "./memory/memory-manager.js";
import { getScopedTigrisObject, putScopedTigrisObject, deleteScopedTigrisObject } from "./storage/tigris.js";
import { upsertFileMetadata, deleteFileMetadata, purgeExpiredSupabaseUsageEvents, listExpiredFileMetadata } from "./database/supabase.js";
import { purgeExpiredD1OperationalData } from "./database/d1.js";
import { createBotTrace, persistBotTrace, endTraceStage, failBotTrace } from "./Bot/trace-journal.js";
import { flushBotAnnouncements, queueReleaseAnnouncement, reconcileBotOutageAnnouncements } from "./Bot/outage.js";
import { DAKI_RELEASE_NOTES } from "./shared/release-notes.js";

// Root entry point: webhook validation and routing only.
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json; charset=utf-8" }
});

async function isTelegramGroupAdmin(env, groupId, actorId) {
  const token = String(env?.TELEGRAM_BOT_TOKEN || "");
  if (!token || !String(groupId || "") || !String(actorId || "")) return false;
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/getChatMember`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: /^-?\d+$/.test(String(groupId)) ? Number(groupId) : String(groupId), user_id: Number(actorId) })
    });
    const result = await response.json().catch(() => ({}));
    return response.ok && result?.ok === true && ["creator", "administrator"].includes(result?.result?.status);
  } catch (_) { return false; }
}

async function readBodyWithLimit(request, maxBytes) {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error("BODY_TOO_LARGE");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(bytes);
}

export default {
  async scheduled(controller, env, ctx) {
    // Structured cleanup logs are emitted even when zero records are deleted.
    const runCleanup = async (service, task) => {
      try {
        const result = await task();
        console.log("DAKI_CLEANUP", JSON.stringify({ service, status: "ok", ...result }));
      } catch (error) {
        console.error("DAKI_CLEANUP", JSON.stringify({
          service,
          status: "error",
          error: String(error?.message || error).slice(0, 240)
        }));
      }
    };

    if (env?.NEON_DATABASE_URL) {
      ctx.waitUntil(runCleanup("Neon message claims", async () => ({
        deleted: await purgeExpiredNeonMessageClaims(env)
      })));
      ctx.waitUntil(runCleanup("Neon Bot private messages", async () => ({
        deleted: await purgeExpiredBotMessages(env)
      })));
      ctx.waitUntil(runCleanup("Neon Business private messages", async () => ({
        deleted: await purgeExpiredBusinessMessages(env)
      })));
    }

    if (env?.TURSO_DATABASE_URL && env?.TURSO_AUTH_TOKEN) {
      ctx.waitUntil(runCleanup("Turso group memory", async () => {
        const result = await purgeExpiredTursoGroupMemory(env);
        return { deleted: result.deleted, failed: result.failed, queued: result.queued };
      }));
    }

    if (env?.MONGODB_URI && env?.QDRANT_URL && env?.QDRANT_API_KEY) {
      ctx.waitUntil(runCleanup("Qdrant pending vector deletes", async () => {
        const result = await retryPendingKnowledgeVectorDeletes(env);
        return { attempted: result.attempted || 0, remaining: result.remaining || 0 };
      }));

      // Embedding inference remains disabled unless explicitly configured.
      if (env?.QDRANT_EMBEDDING_MODEL) {
        ctx.waitUntil(runCleanup("Qdrant pending vector upserts", async () => {
          const result = await retryPendingKnowledgeVectorUpserts(env);
          return { attempted: result.attempted || 0, remaining: result.remaining || 0 };
        }));
      }
    }

    if (env?.SUPABASE_URL && env?.SUPABASE_SECRET_KEY) {
      ctx.waitUntil(runCleanup("Supabase usage events", async () => ({
        deleted: await purgeExpiredSupabaseUsageEvents(env)
      })));

      if (env?.TIGRIS_ENDPOINT && env?.TIGRIS_BUCKET && env?.TIGRIS_ACCESS_KEY_ID && env?.TIGRIS_SECRET_ACCESS_KEY) {
        ctx.waitUntil(runCleanup("Tigris expired files", async () => {
          const expired = await listExpiredFileMetadata(env, 100);
          let deleted = 0;
          let failed = 0;
          for (const file of expired) {
            try {
              await deleteScopedTigrisObject(env, file.system_scope, file.owner_type, file.owner_id, file.file_id);
              await deleteFileMetadata(env, file.system_scope, file.file_id, file.owner_type, file.owner_id);
              deleted++;
            } catch (error) {
              failed++;
              console.error("DAKI_CLEANUP", JSON.stringify({
                service: "Tigris individual file",
                status: "error",
                error: String(error?.message || error).slice(0, 200)
              }));
            }
          }
          return { found: expired.length, deleted, failed, batchLimit: 100 };
        }));
      }
    }

    if (env?.DB) {
      ctx.waitUntil(runCleanup("Bot update announcements", async () => {
        const versionId = String(env?.CF_VERSION_METADATA?.id || DAKI_RELEASE_NOTES.version);
        await reconcileBotOutageAnnouncements(env);
        await queueReleaseAnnouncement(env, versionId, DAKI_RELEASE_NOTES);
        const delivery = await flushBotAnnouncements(env, async (targetEnv, chatId, message, options = {}) => {
          const response = await fetch(`https://api.telegram.org/bot${targetEnv.TELEGRAM_BOT_TOKEN}/sendMessage`, {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ chat_id: chatId, text: message, ...options, disable_web_page_preview: true })
          });
          const result = await response.json().catch(() => ({}));
          if (!response.ok || !result.ok) throw new Error(result.description || `Telegram ${response.status}`);
          return result.result;
        }, 15);
        return { version: DAKI_RELEASE_NOTES.version, versionId, ...delivery };
      }));
      ctx.waitUntil(runCleanup("Cloudflare D1 operational data", async () => ({
        deleted: await purgeExpiredD1OperationalData(env)
      })));
      if (env?.TELEGRAM_BOT_TOKEN) {
        ctx.waitUntil(runCleanup("Bot group challenge endings", async () => {
          const now = new Date().toISOString();
          const due = await env.DB.prepare(`SELECT c.id,c.chat_id,c.title,c.description,m.group_message_id
            FROM system_bot_group_challenges c LEFT JOIN system_bot_group_challenge_meta m
              ON m.challenge_id=c.id AND m.chat_id=c.chat_id
            WHERE c.status='active' AND datetime(c.ends_at)<=datetime(?) ORDER BY c.id LIMIT 100`).bind(now).all();
          let ended=0,failed=0;
          for (const item of (due.results||[])) {
            try {
              if(item.group_message_id) {
                const binary=atob(CHALLENGE_END_JPG_BASE64); const bytes=new Uint8Array(binary.length);
                for(let i=0;i<binary.length;i++) bytes[i]=binary.charCodeAt(i);
                const caption=`<b>✿︙انتهى التحدي</b>\n◈ ━━━━━━━━ ◆ ━━━━━━━━ ◈\n<b>${String(item.title||"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")}</b>\n\nانتهى الوقت المحدد للمشاركة. شكراً لجميع المشاركين.`;
                const media={type:"photo",media:"attach://challenge_end",caption,parse_mode:"HTML"};
                const form=new FormData(); form.append("chat_id",String(item.chat_id)); form.append("message_id",String(item.group_message_id));
                form.append("media",JSON.stringify(media)); form.append("challenge_end",new Blob([bytes],{type:"image/jpeg"}),"daki-challenge-end.jpg");
                const response=await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/editMessageMedia`,{method:"POST",body:form});
                const result=await response.json().catch(()=>({}));
                if(!response.ok||!result.ok) throw new Error(result.description||`Telegram ${response.status}`);
              }
              await env.DB.prepare("UPDATE system_bot_group_challenges SET status='closed' WHERE id=? AND status='active'").bind(item.id).run();
              ended++;
            } catch(error) { failed++; console.error("DAKI_CHALLENGE_END",JSON.stringify({id:item.id,error:String(error?.message||error).slice(0,180)})); }
          }
          return {due:(due.results||[]).length,ended,failed};
        }));
        ctx.waitUntil(runCleanup("Bot group scheduled alerts", async () => {
          await env.DB.prepare(`CREATE TABLE IF NOT EXISTS system_group_alerts (
            id INTEGER PRIMARY KEY AUTOINCREMENT, system_scope TEXT NOT NULL CHECK(system_scope='bot'),
            chat_id TEXT NOT NULL, content TEXT NOT NULL, interval_hours INTEGER NOT NULL CHECK(interval_hours>=10),
            next_run_at TEXT NOT NULL, created_by TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
          )`).run();
          const now = new Date().toISOString();
          const due = await env.DB.prepare(`SELECT id,chat_id,content,interval_hours FROM system_group_alerts
            WHERE system_scope='bot' AND enabled=1 AND next_run_at<=? ORDER BY next_run_at LIMIT 25`).bind(now).all();
          let sent=0,failed=0;
          for (const alert of (due.results||[])) {
            // Claim by moving the next run before sending, avoiding duplicate posts
            // if two scheduled invocations overlap.
            const next = new Date(Date.now()+Math.max(10,Number(alert.interval_hours)||10)*3600000).toISOString();
            const claim = await env.DB.prepare(`UPDATE system_group_alerts SET next_run_at=?
              WHERE id=? AND system_scope='bot' AND enabled=1 AND next_run_at<=?`).bind(next,alert.id,now).run();
            if (!Number(claim.meta?.changes||0)) continue;
            try {
              const response=await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`,{
                method:"POST",headers:{"content-type":"application/json"},
                body:JSON.stringify({chat_id:alert.chat_id,text:String(alert.content||"").slice(0,4000)})
              });
              const result=await response.json().catch(()=>({}));
              if(!response.ok||!result.ok) throw new Error(result.description||`Telegram ${response.status}`);
              sent++;
            } catch(error) { failed++; console.error("DAKI_GROUP_ALERT",JSON.stringify({id:alert.id,chat_id:alert.chat_id,error:String(error?.message||error).slice(0,180)})); }
          }
          return {due:(due.results||[]).length,sent,failed};
        }));
      }
    }
  },

  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/health")) {
      return json({
        ok: true, service: "DAKI", status: "running", version: DAKI_RELEASE_NOTES.version,
        deployment_id: env?.CF_VERSION_METADATA?.id || null, modules: ["Bot", "Business"]
      });
    }

    if (request.method === "GET" && url.pathname === "/internal/services/check") {
      const token = String(env?.DAKI_KNOWLEDGE_TOKEN || "");
      if (token.length < 32) return json({ ok: false, error: "Service diagnostics are not enabled" }, 404);
      if ((request.headers.get("authorization") || "") !== `Bearer ${token}`) return json({ ok: false, error: "Unauthorized" }, 401);
      const services = await testConfiguredServices(env);
      const connected = Object.values(services).filter(item => item.connected).length;
      return json({ ok: connected === 7, connected, total: 7, services });
    }

    // Private file API for trusted DAKI server-side callers.
    if (url.pathname === "/internal/files") {
      const token = String(env?.DAKI_FILES_TOKEN || "");
      if (token.length < 32) return json({ ok: false, error: "File management is not enabled" }, 404);
      if ((request.headers.get("authorization") || "") !== `Bearer ${token}`) return json({ ok: false, error: "Unauthorized" }, 401);

      const scope = url.searchParams.get("scope") || "";
      const ownerType = url.searchParams.get("owner_type") || "";
      const ownerId = url.searchParams.get("owner_id") || "";
      const fileId = url.searchParams.get("file_id") || "";
      const actorId = url.searchParams.get("actor_id") || "";

      if (!["bot", "business"].includes(scope) || !["user", "group"].includes(ownerType) || !ownerId || !fileId) {
        return json({ ok: false, error: "scope, owner_type, owner_id and file_id are required" }, 400);
      }

      if (ownerType === "user" && actorId !== ownerId) {
        return json({ ok: false, error: "User does not own this file" }, 403);
      }

      if (ownerType === "group" && !(await isTelegramGroupAdmin(env, ownerId, actorId))) {
        return json({ ok: false, error: "Telegram group administrator authorization failed" }, 403);
      }

      try {
        if (request.method === "GET") {
          const object = await getScopedTigrisObject(env, scope, ownerType, ownerId, fileId);
          const bytes = await object.body.transformToByteArray();
          return new Response(bytes, {
            status: 200,
            headers: {
              "content-type": object.contentType,
              "content-length": String(bytes.byteLength),
              "content-disposition": `attachment; filename="${fileId.replace(/[^a-zA-Z0-9._-]/g, "_")}"`,
              "cache-control": "private, no-store"
            }
          });
        }

        if (request.method === "DELETE") {
          await deleteScopedTigrisObject(env, scope, ownerType, ownerId, fileId);
          await deleteFileMetadata(env, scope, fileId, ownerType, ownerId);
          return json({ ok: true, deleted: true });
        }

        if (request.method === "POST") {
          const raw = await readBodyWithLimit(request, 7_200_000);
          const body = JSON.parse(raw || "{}");
          const encoded = String(body.content_base64 || "");

          if (!encoded || encoded.length > 7_000_000 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) {
            return json({ ok: false, error: "content_base64 is required and limited to 5 MiB" }, 400);
          }

          const binary = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
          if (binary.byteLength > 5 * 1024 * 1024) {
            return json({ ok: false, error: "File exceeds 5 MiB" }, 413);
          }

          const contentType = String(body.content_type || "application/octet-stream").slice(0, 150);
          const originalName = String(body.file_name || fileId).slice(0, 180);
          const result = await putScopedTigrisObject(env, scope, ownerType, ownerId, fileId, binary, contentType, { original_name: originalName });

          try {
            await upsertFileMetadata(env, scope, {
              file_id: fileId,
              owner_type: ownerType,
              owner_id: ownerId,
              original_name: originalName,
              content_type: contentType,
              size_bytes: binary.byteLength
            });
          } catch (error) {
            await deleteScopedTigrisObject(env, scope, ownerType, ownerId, fileId).catch(() => {});
            throw error;
          }

          return json({ ok: true, result });
        }

        return new Response("Method not allowed", { status: 405 });
      } catch (error) {
        console.error("DAKI scoped file operation failed:", String(error?.message || error).slice(0, 200));
        return json({ ok: false, error: "File operation failed; verify Tigris configuration and ownership metadata" }, 503);
      }
    }

    // Explicit long-term memory management. This is separate from chat history.
    if (url.pathname.startsWith("/internal/memory")) {
      const token = String(env?.DAKI_MEMORY_TOKEN || "");
      if (token.length < 32) return json({ ok: false, error: "Long-term memory management is not enabled" }, 404);
      if ((request.headers.get("authorization") || "") !== `Bearer ${token}`) return json({ ok: false, error: "Unauthorized" }, 401);

      const scope = url.searchParams.get("scope") || "";
      const userId = url.searchParams.get("user_id") || "";

      if (request.method === "GET") {
        if (!userId || userId.length > 128 || !["bot", "business"].includes(scope)) {
          return json({ ok: false, error: "scope and user_id are required" }, 400);
        }
        try {
          return json({ ok: true, memories: await listLongTermMemories(env, scope, userId, 50) });
        } catch (error) {
          return json({ ok: false, error: "Memory read failed; verify Neon schema" }, 503);
        }
      }

      if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });

      try {
        const raw = await readBodyWithLimit(request, 8192);
        const body = JSON.parse(raw || "{}");

        if (!["bot", "business"].includes(body.scope) || !body.user_id) {
          return json({ ok: false, error: "scope and user_id are required" }, 400);
        }

        if (body.action === "delete") {
          const count = await forgetLongTermFact(env, body.scope, body.user_id, body.memory_key);
          return json({ ok: true, deleted: count });
        }

        if (body.action !== "remember") {
          return json({ ok: false, error: "action must be remember or delete" }, 400);
        }

        const memory = await rememberLongTermFact(env, body.scope, body.user_id, body.memory_key, body.memory_text);
        return json({ ok: true, memory });
      } catch (error) {
        const message = String(error?.message || error);
        return json({ ok: false, error: message.slice(0, 240) }, message === "BODY_TOO_LARGE" ? 413 : 400);
      }
    }

    if (request.method === "POST" && url.pathname === "/internal/knowledge/delete") {
      const token = String(env?.DAKI_KNOWLEDGE_TOKEN || "");
      if (token.length < 32) return json({ ok: false, error: "Knowledge management is not enabled" }, 404);
      const authorization = request.headers.get("authorization") || "";
      if (authorization !== `Bearer ${token}`) return json({ ok: false, error: "Unauthorized" }, 401);

      try {
        const raw = await readBodyWithLimit(request, 4096);
        const body = JSON.parse(raw || "{}");

        if (!body || !["bot", "business"].includes(body.scope) || typeof body.source_id !== "string" || !body.source_id.trim()) {
          return json({ ok: false, error: "scope and source_id are required" }, 400);
        }

        const result = await deleteKnowledgeEntry(env, body.scope, body.source_id.trim());
        return json({ ok: true, result });
      } catch (error) {
        const message = String(error?.message || error);
        return json({ ok: false, error: message.slice(0, 300) }, message === "BODY_TOO_LARGE" ? 413 : 400);
      }
    }

    if (request.method === "POST" && url.pathname === "/internal/knowledge") {
      const token = String(env?.DAKI_KNOWLEDGE_TOKEN || "");
      if (token.length < 32) return json({ ok: false, error: "Knowledge ingestion is not enabled" }, 404);
      const authorization = request.headers.get("authorization") || "";
      if (authorization !== `Bearer ${token}`) return json({ ok: false, error: "Unauthorized" }, 401);

      const declaredLength = Number(request.headers.get("content-length") || 0);
      if (declaredLength > 65536) return json({ ok: false, error: "Request too large" }, 413);

      let raw;
      try {
        raw = await readBodyWithLimit(request, 65536);
      } catch (error) {
        return json({ ok: false, error: error?.message === "BODY_TOO_LARGE" ? "Request too large" : "Invalid body" }, error?.message === "BODY_TOO_LARGE" ? 413 : 400);
      }

      let input;
      try {
        input = JSON.parse(raw);
      } catch (_) {
        return json({ ok: false, error: "Invalid JSON" }, 400);
      }

      const scope = input?.scope;
      const sourceId = String(input?.source_id || "").trim();
      const content = String(input?.content || "").trim();

      if (!["bot", "business"].includes(scope) || !sourceId || sourceId.length > 200 || !content || content.length > 50000) {
        return json({ ok: false, error: "scope, source_id and content are required; limits: 200 and 50000 characters" }, 400);
      }

      try {
        const result = await upsertKnowledgeEntry(env, scope, {
          source_id: sourceId,
          content,
          title: String(input.title || "").slice(0, 300),
          domain: String(input.domain || "general").slice(0, 100),
          category: String(input.category || "general").slice(0, 100),
          active: input.active !== false
        });
        return json({ ok: true, result }, 200);
      } catch (error) {
        console.error("DAKI knowledge ingestion failed:", String(error?.message || error).slice(0, 300));
        return json({ ok: false, error: "Knowledge ingestion failed" }, 503);
      }
    }

    if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });

    // All non-internal POST requests are Telegram webhook deliveries.
    const webhookSecret = String(env?.TELEGRAM_WEBHOOK_SECRET || "");
    if (!/^[A-Za-z0-9_-]{1,256}$/.test(webhookSecret)) {
      return json({ ok: false, error: "Telegram webhook secret is not configured" }, 503);
    }

    const suppliedSecret = request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "";
    let secretDifference = webhookSecret.length ^ suppliedSecret.length;
    const compareLength = Math.max(webhookSecret.length, suppliedSecret.length);

    for (let i = 0; i < compareLength; i++) {
      secretDifference |= (webhookSecret.charCodeAt(i) || 0) ^ (suppliedSecret.charCodeAt(i) || 0);
    }

    if (secretDifference !== 0) return json({ ok: false, error: "Invalid Telegram webhook secret" }, 403);

    let trace = env?.DAKI_CPU_DIAGNOSTICS === "1"
      ? { enabled: true, stages: {}, startedAt: performance.now() }
      : null;

    let rawUpdate;
    const requestStartedAt = Date.now();
    const bodyReadStarted = performance.now();
    let bodyReadMs = 0;
    try {
      rawUpdate = await request.text();
    } catch (_) {
      return new Response("Invalid JSON", { status: 400 });
    }
    bodyReadMs = Number((performance.now() - bodyReadStarted).toFixed(2));
    if (trace) trace.stages.webhook_body_read_wall_ms = bodyReadMs;

    let update;
    const parseStarted = performance.now();
    try {
      // Parse once, then pass this object to the selected module.
      update = JSON.parse(rawUpdate);
    } catch (_) {
      return new Response("Invalid JSON", { status: 400 });
    }

    if (!update || typeof update !== "object" || Array.isArray(update)) {
      return new Response("Invalid Telegram update", { status: 400 });
    }

    // Telegram Business messages are handled only by the Business module.
    const callbackData = String(update.callback_query?.data || "");
    const isBusinessCallback = Boolean(update.callback_query?.message?.business_connection_id)
      || callbackData.startsWith("business:user:");
    const isBusinessUpdate = Boolean(update.business_message || update.edited_business_message || isBusinessCallback);
    const isBotUpdate = Boolean(update.message || update.edited_message || update.callback_query || update.inline_query || update.channel_post || update.edited_channel_post || update.chat_member || update.my_chat_member);
    const journalTrace = isBotUpdate && !isBusinessUpdate ? createBotTrace(update, requestStartedAt) : null;
    if (journalTrace) {
      if (!trace) trace = { enabled: false, stages: {}, startedAt: performance.now() };
      trace.journalTrace = journalTrace;
      journalTrace.stages.webhook_body_read_ms = bodyReadMs;
      journalTrace.stages.update_parse_ms = Number((performance.now() - parseStarted).toFixed(2));
      journalTrace.currentStage = "system_routing";
    }

    let response;
    const routeStarted = performance.now();
    if (isBusinessUpdate) {
      response = await BusinessWorker.fetch(request, env, ctx, update, trace);
    } else if (isBotUpdate) {
      if (journalTrace) journalTrace.stages.system_routing_ms = Number((performance.now() - routeStarted).toFixed(2));
      try {
        response = await BotWorker.fetch(request, env, ctx, update, trace);
        if (response?.status >= 500 && journalTrace.status !== "failed") failBotTrace(journalTrace, "bot_worker_response", new Error(`HTTP_${response.status}`));
      } catch (error) {
        failBotTrace(journalTrace, journalTrace.currentStage || "bot_worker", error);
        throw error;
      } finally {
        await persistBotTrace(env, journalTrace);
      }
    } else {
      // Ignore unsupported update types without invoking either system's business logic.
      response = new Response("OK", { status: 200 });
    }

    if (trace && env?.DAKI_CPU_DIAGNOSTICS === "1") {
      trace.stages.webhook_total_wall_ms = Number((performance.now() - trace.startedAt).toFixed(2));
      console.log("DAKI_CPU_TRACE", JSON.stringify(trace.stages));
    }
    return response;
  }
};
