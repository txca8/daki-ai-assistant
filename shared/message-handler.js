import { getScopedConfigValue } from "../shared/system-settings.js";

// Dedicated message-processing module. Dependencies are injected by its owning system.
export function createMessageHandler(deps) {
  const { processHeartMessage, rememberHeartBotReply, OWNER_ID, BOT_USERNAME, CHANNEL_URL, ADMIN_COMMANDS, ADMIN_ROLE_RANK, incrementUsageCounter, notifyBotAIOutage, releaseBotAIOutageNotification, markBotAIRecovered, botOutageReply, isBotProviderOutage, sendMessage, getUserId, loadSystemConfig, upsertUser, upsertGroup, loadSystemGroupConfig, logError, tg, nowTs, getAdmin, parseCommand, assistantPauseStateKey, getSetting, isGroupAllowed, isSystemBanned, handoffStateKey, continuationStateKey, isContinueRequest, sendAnswerPart, safeString, getConversation, loadHistory, claimStoredMessage, detectHumanHandoffIntent, channelKeyboard, hasWelcomed, markWelcomed, notifyNewUser, sendWelcome, restoreBackup, commandReply, audit, isSystemContentBlocked, consumeSystemRateLimit, businessScheduleState, conversationKey, aiReply, splitAnswerCoherently, replyOptions, markBusinessMessageRead, assistantControlKeyboard, isPrivate, processPanelPending, handleGroupCommandsText, handleGroupWelcome, sendSubscriptionGate, checkBotSubscription } = deps;
  return async function handleMessage(env, msg, business, trace = null) {
  if (!msg?.chat || !msg?.from) return;
  const actorId = getUserId(msg.from);
  const chatId = msg.chat.id;
  const isGroup = msg.chat.type === "group" || msg.chat.type === "supergroup";
  const connectionId = business ? msg.business_connection_id : "";
  const activeScope = business ? "business" : "bot";
  const scopedReplyConfig = await loadSystemConfig(env, activeScope);
  if (msg.from.is_bot && scopedReplyConfig.ignore_bots_channels === "1") return;
  const isSticker = !!msg.sticker;
  if (isSticker && scopedReplyConfig.ignore_stickers === "1") return;
  let messageText = String(msg.text || msg.caption || (isSticker ? `[ملصق تيليجرام ${msg.sticker.emoji || ''}]` : "")).trim();

  await upsertUser(env, msg.from, business);
  if (isGroup) await upsertGroup(env, msg.chat, business);
  // Attachments are intentionally never downloaded or persisted. Only a text
  // message or a caption is processed; media-only updates are ignored quietly.
  const hasAttachment = !!(msg.document || msg.photo?.length || msg.video || msg.animation || msg.audio || msg.voice || msg.video_note || msg.sticker);
  if (hasAttachment && !messageText) return;
  const groupConfig = isGroup ? await loadSystemGroupConfig(env,activeScope,chatId) : {};
  const effectiveConfig = { ...scopedReplyConfig, ...groupConfig };
  if (!business && typeof processPanelPending === "function" && await processPanelPending(env,msg)) return;

  // Welcome newly joined members using the Bot API; delete the Telegram service event only when configured.
  const isServiceMessage = !!(msg.new_chat_members?.length || msg.left_chat_member || msg.new_chat_title || msg.new_chat_photo || msg.delete_chat_photo || msg.pinned_message || msg.group_chat_created || msg.supergroup_chat_created || msg.migrate_to_chat_id || msg.migrate_from_chat_id || msg.forum_topic_created || msg.forum_topic_closed || msg.forum_topic_reopened);
  if (!business && isGroup && isServiceMessage) {
    if (typeof handleGroupWelcome === "function") await handleGroupWelcome(env,msg);
    if (Array.isArray(msg.new_chat_members) && msg.new_chat_members.length && effectiveConfig.welcome_enabled === "1") {
      const template = String(effectiveConfig.welcome_text || "أهلاً {name} بك في {chat}! يرجى الالتزام بقوانين المجموعة.").slice(0,1000);
      for (const member of msg.new_chat_members.filter(item => !item.is_bot)) {
        const name = [member.first_name,member.last_name].filter(Boolean).join(" ") || member.username || "صديقنا";
        const welcome = template.replace(/\{name\}/g,name).replace(/\{chat\}/g,String(msg.chat.title || "المجموعة"));
        await sendMessage(env,chatId,welcome,{reply_parameters:{message_id:msg.message_id,allow_sending_without_reply:true}});
      }
    }
    if (effectiveConfig.auto_delete_service_messages === "1" && msg.message_id) {
      try { await tg(env,"deleteMessage",{chat_id:chatId,message_id:msg.message_id}); }
      catch(error) { await logError(env,"SERVICE_MESSAGE_DELETE",error,`chat=${chatId},message=${msg.message_id}`); }
    }
    return;
  }
  if (!business && isGroup && typeof handleGroupCommandsText === "function" && await handleGroupCommandsText(env,msg)) return;

  // Bot-only group activity is stored as daily aggregates, without message content.
  if (!business && isGroup && !msg.from.is_bot && !isServiceMessage) {
    const day = new Date().toISOString().slice(0,10);
    await env.DB.prepare(`INSERT INTO system_bot_group_activity_daily(chat_id,event_date,user_id,message_count)
      VALUES(?,?,?,1) ON CONFLICT(chat_id,event_date,user_id)
      DO UPDATE SET message_count=system_bot_group_activity_daily.message_count+1`)
      .bind(String(chatId),day,String(actorId)).run().catch(error=>logError(env,"GROUP_ACTIVITY_TRACKING",error,`chat=${chatId}`));
  }

  // Challenge replies are handled before AI routing. Match the exact replied-to
  // announcement first; this also lets us give a clear closed/duplicate response.
  if (!business && isGroup && messageText && !messageText.startsWith("/")) {
    const repliedMessageId=Number(msg.reply_to_message?.message_id||0);
    if (repliedMessageId) {
      let challenge=await env.DB.prepare(`SELECT c.id,c.title,c.status,c.ends_at,m.group_message_id,m.correct_answer
        FROM system_bot_group_challenges c JOIN system_bot_group_challenge_meta m
          ON m.challenge_id=c.id AND m.chat_id=c.chat_id
        WHERE c.chat_id=? AND m.group_message_id=? ORDER BY c.id DESC LIMIT 1`)
        .bind(String(chatId),repliedMessageId).first();
      // Compatibility fallback for announcements created before message-id metadata
      // was populated: only accept a reply to a recognizable DAKI challenge caption.
      const repliedCaption=String(msg.reply_to_message?.caption||msg.reply_to_message?.text||"");
      if(!challenge && /بدأ التحدي الآن/.test(repliedCaption)) {
        challenge=await env.DB.prepare(`SELECT c.id,c.title,c.status,c.ends_at,m.group_message_id,m.correct_answer
          FROM system_bot_group_challenges c JOIN system_bot_group_challenge_meta m
            ON m.challenge_id=c.id AND m.chat_id=c.chat_id
          WHERE c.chat_id=? ORDER BY c.id DESC LIMIT 1`).bind(String(chatId)).first();
      }
      if(challenge) {
        const ended=challenge.status!=='active' || !challenge.ends_at || new Date(challenge.ends_at).getTime()<=Date.now();
        if(ended) {
          await sendMessage(env,chatId,"انتهى هذا التحدي، ولم تعد المشاركة متاحة.",replyOptions(msg,false));
          return;
        }
        const displayName=[msg.from.first_name,msg.from.last_name].filter(Boolean).join(" ")||msg.from.username||"عضو";
        const answerText=messageText.trim();
        const inserted=await env.DB.prepare(`INSERT OR IGNORE INTO system_bot_group_challenge_entries
          (challenge_id,chat_id,user_id,display_name,answer) VALUES(?,?,?,?,?)`)
          .bind(challenge.id,String(chatId),String(actorId),safeString(displayName,100),safeString(answerText,1500)).run();
        if(Number(inserted?.meta?.changes||0)!==1) {
          await sendMessage(env,chatId,"لقد استخدمت محاولتك في هذا التحدي بالفعل. لا يُسمح إلا بمحاولة واحدة.",replyOptions(msg,false));
          return;
        }
        const expected=String(challenge.correct_answer||"").trim().toLocaleLowerCase("ar").replace(/[\s\p{P}\p{S}]/gu,"");
        const actual=answerText.toLocaleLowerCase("ar").replace(/[\s\p{P}\p{S}]/gu,"");
        const hasCorrectAnswer=!!expected;
        const correct=hasCorrectAnswer && expected===actual;
        await env.DB.prepare(`INSERT INTO system_bot_group_challenge_attempts
          (challenge_id,chat_id,user_id,display_name,answer,is_correct,points) VALUES(?,?,?,?,?,?,?)`)
          .bind(challenge.id,String(chatId),String(actorId),safeString(displayName,100),safeString(answerText,1500),correct?1:0,correct?1:0).run();
        const resultText=!hasCorrectAnswer
          ? "تم تسجيل مشاركتك بنجاح. هذا تحدٍ مفتوح ولا توجد إجابة محددة مسبقاً."
          : correct ? "إجابة صحيحة! تم تسجيل نقطتك." : "إجابة غير صحيحة. انتهت محاولتك في هذا التحدي.";
        await sendMessage(env,chatId,resultText,replyOptions(msg,false));
        return;
      }
    }
  }

  // Group flood protection is isolated by Bot group and user.
  if (!business && isGroup && effectiveConfig.anti_spam === "1" && actorId !== OWNER_ID && !(await getAdmin(env,actorId))) {
    const now = nowTs();
    const limit = Math.max(1,Math.min(120,Number(effectiveConfig.flood_limit_per_minute || 8) || 8));
    const counter = await env.DB.prepare(`INSERT INTO system_group_rate_limits(system_scope,chat_id,user_id,window_started,request_count)
      VALUES('bot',?,?,?,1) ON CONFLICT(system_scope,chat_id,user_id) DO UPDATE SET
      window_started=CASE WHEN system_group_rate_limits.window_started<=? THEN excluded.window_started ELSE system_group_rate_limits.window_started END,
      request_count=CASE WHEN system_group_rate_limits.window_started<=? THEN 1 ELSE system_group_rate_limits.request_count+1 END
      RETURNING request_count`).bind(String(chatId),actorId,now,now-60,now-60).first();
    if (Number(counter?.request_count || 0) > limit) {
      const minutes = Math.max(1,Math.min(1440,Number(effectiveConfig.flood_mute_minutes || 10) || 10));
      const until = now + minutes*60;
      try {
        await tg(env,"restrictChatMember",{chat_id:chatId,user_id:Number(actorId),permissions:{can_send_messages:false,can_send_audios:false,can_send_documents:false,can_send_photos:false,can_send_videos:false,can_send_video_notes:false,can_send_voice_notes:false,can_send_polls:false,can_send_other_messages:false,can_add_web_page_previews:false},until_date:until});
        await env.DB.prepare(`INSERT INTO system_mutes(system_scope,user_id,chat_id,until_ts,reason,muted_by) VALUES('bot',?,?,?,?,?)
          ON CONFLICT(system_scope,user_id,chat_id) DO UPDATE SET until_ts=excluded.until_ts,reason=excluded.reason,muted_by=excluded.muted_by`)
          .bind(actorId,String(chatId),until,"Anti-spam flood limit", "system").run();
        await sendMessage(env,chatId,`تم كتم العضو ${msg.from.first_name || actorId} لمدة ${minutes} دقيقة بسبب الإغراق بالرسائل.`,replyOptions(msg,false));
      } catch(error) { await logError(env,"ANTI_SPAM_MUTE",error,`chat=${chatId},user=${actorId}`); }
      return;
    }
  }

  if (isGroup && effectiveConfig.block_links === "1" && /(?:https?:\/\/|www\.|t\.me\/)/i.test(messageText)) {
    if (!business) {
      try { if (msg.message_id) await tg(env,"deleteMessage",{chat_id:chatId,message_id:msg.message_id}); }
      catch(error) { await logError(env,"BLOCK_LINK_DELETE",error,`chat=${chatId},message=${msg.message_id}`); }
      await sendMessage(env,chatId,"تم حذف الرسالة لأن نشر الروابط غير مسموح في هذه المجموعة.",replyOptions(msg,false));
    }
    return;
  }

  // Apply Bot security checks before Heart Layer observes or stores any text.
  // This intentionally precedes the traditional group-addressing gate below:
  // Heart Layer must see ordinary conversation, but never banned/muted/blocked input.
  if (!business && isGroup) {
    if (actorId !== OWNER_ID && await isSystemBanned(env, "bot", actorId)) return;
    if (actorId !== OWNER_ID) {
      const [groupBan, globallyBlocked] = await Promise.all([
        env.DB.prepare("SELECT user_id FROM system_group_bans WHERE system_scope='bot' AND chat_id=? AND user_id=?")
          .bind(String(chatId), String(actorId)).first(),
        env.DB.prepare("SELECT user_id FROM system_blocked_users WHERE system_scope='bot' AND user_id=? AND is_blocked=1")
          .bind(String(actorId)).first()
      ]);
      if (groupBan || globallyBlocked) return;
    }
    if (await isSystemContentBlocked(env, "bot", messageText, groupConfig)) return;
    const heartMute = await env.DB.prepare(
      "SELECT until_ts FROM system_mutes WHERE system_scope='bot' AND user_id=? AND chat_id=?"
    ).bind(String(actorId), String(chatId)).first();
    if (heartMute && Number(heartMute.until_ts) > nowTs()) return;
    if (heartMute) await env.DB.prepare(
      "DELETE FROM system_mutes WHERE system_scope='bot' AND user_id=? AND chat_id=?"
    ).bind(String(actorId), String(chatId)).run();
  }

  // Heart Layer stores a tiny in-isolate context only; it performs no D1 work
  // and never calls AI for passive group messages. It returns context only on a direct call.
  let heartContextForReply = "";
  if (!business && isGroup && scopedReplyConfig.ai_enabled !== "0" && typeof processHeartMessage === "function") {
    try {
      const heartResult = await processHeartMessage(env,msg,{ groupConfig, botUsername:BOT_USERNAME, sendMessage, trace });
      if (heartResult?.handled) return;
      if (heartResult?.decision === "DIRECT" && heartResult.contextText) heartContextForReply = String(heartResult.contextText).slice(0, 6500);
    } catch(error) { console.warn("DAKI_HEART_LAYER_HOOK_FAILED", safeString(error?.message||error,180)); }
  }

  const command = parseCommand(messageText, BOT_USERNAME);
  // Legacy slash commands are retired. Only /start in a private Bot chat is
  // retained to display the welcome message; group slash commands are ignored.
  if (!business && command && (command.name !== "start" || isGroup)) return;

  if (business && actorId === OWNER_ID && !command && scopedReplyConfig.stop_on_manual_reply !== "0") {
    const ownerTools = await env.DB.prepare("SELECT command_name FROM system_custom_commands WHERE system_scope='business' AND category='tools' AND enabled=1").all();
    const isOwnerTool = (ownerTools.results || []).some(rule=>messageText.toLocaleLowerCase().startsWith(String(rule.command_name).toLocaleLowerCase()));
    if (!isOwnerTool) {
      const peerId = String(chatId);
      const manualPauseKey = assistantPauseStateKey({ chat: { id: chatId } }, peerId, true);
      await env.DB.prepare(`INSERT INTO system_daki_state(system_scope,state_key,state_value,updated_at) VALUES(?,?,?,CURRENT_TIMESTAMP)
        ON CONFLICT(system_scope,state_key) DO UPDATE SET state_value=excluded.state_value,updated_at=CURRENT_TIMESTAMP`)
        .bind(activeScope,manualPauseKey,String(nowTs()+24*60*60)).run();
      return;
    }
  }
  // Respect the independent Business/Bot master switch before commands or AI classifiers run.
  const enabledKey = business ? "business_enabled" : "bot_enabled";
  if (await getScopedConfigValue(env,activeScope,enabledKey,"1") !== "1") {
    if (actorId === OWNER_ID) {
      const label = business ? "مساعد حساب Telegram Business" : "بوت DAKI";
      await sendMessage(env,chatId,`${label} متوقف حالياً من لوحة الإدارة.`,replyOptions(msg,business));
    }
    return;
  }
  // Mandatory channel subscription gate for private Bot users.
  if (!business && !isGroup && actorId !== OWNER_ID && !(await getAdmin(env,actorId)) && await getScopedConfigValue(env,"bot","subscription_enabled","0") === "1") {
    let subscribed=true;
    try {
      if(typeof checkBotSubscription === "function") { const result=await checkBotSubscription(env,actorId); subscribed=!!result?.ok; }
      else {
        const channel=await getScopedConfigValue(env,"bot","subscription_channel","");
        if(channel) { const member=await tg(env,"getChatMember",{chat_id:channel,user_id:Number(actorId)}); subscribed=["member","administrator","creator"].includes(member?.status)||(member?.status==="restricted"&&member?.is_member===true); }
      }
    } catch(_) { subscribed=false; }
    if(!subscribed) { if(typeof sendSubscriptionGate === "function") await sendSubscriptionGate(env,msg); return; }
  }
  // Gate ordinary group text before the AI handoff classifier; slash commands remain available.
  if (isGroup && !command && !(await isGroupAllowed(env,chatId,messageText,msg.reply_to_message,business))) return;
  if ((business || !isGroup) && actorId !== OWNER_ID && await isSystemBanned(env,activeScope,actorId)) return;
  const stateKey = handoffStateKey(msg, actorId, business);
  const userPauseKey = assistantPauseStateKey(msg, actorId, business);
  const userPause = await env.DB.prepare("SELECT state_value FROM system_daki_state WHERE system_scope=? AND state_key=?").bind(activeScope,userPauseKey).first();
  if (userPause && !ADMIN_COMMANDS.some(item => item.name === command?.name)) return;
  if (actorId !== OWNER_ID) {
    const paused = await env.DB.prepare("SELECT state_value FROM system_daki_state WHERE system_scope=? AND state_key=?").bind(activeScope,stateKey).first();
    if (paused && Number(paused.state_value) > nowTs()) return;
    if (paused) await env.DB.prepare("DELETE FROM system_daki_state WHERE system_scope=? AND state_key=?").bind(activeScope,stateKey).run();
  }
  const continuationKey = continuationStateKey(msg, actorId, business);
  const pendingContinuation = await env.DB.prepare("SELECT state_value FROM system_daki_state WHERE system_scope=? AND state_key=?").bind(activeScope,continuationKey).first();
  if (pendingContinuation) {
    let pending = [];
    try { pending = JSON.parse(pendingContinuation.state_value || "[]"); } catch (_) {}
    if (Array.isArray(pending) && pending.length && isContinueRequest(messageText)) {
      const nextPart = String(pending.shift() || "");
      if (pending.length) {
        await env.DB.prepare("UPDATE system_daki_state SET state_value=?,updated_at=CURRENT_TIMESTAMP WHERE system_scope=? AND state_key=?")
          .bind(JSON.stringify(pending),activeScope,continuationKey).run();
      } else {
        await env.DB.prepare("DELETE FROM system_daki_state WHERE system_scope=? AND state_key=?").bind(activeScope,continuationKey).run();
      }
      await sendAnswerPart(env, chatId, nextPart, msg, business, pending.length > 0);
      return;
    }
    // A different message starts a new request; discard the old continuation.
    await env.DB.prepare("DELETE FROM system_daki_state WHERE system_scope=? AND state_key=?").bind(activeScope,continuationKey).run();
  }
  if (!business && actorId !== OWNER_ID && await getSetting(env,"maintenance","0") === "1") {
    const maintenanceMessage = safeString(scopedReplyConfig.maintenance_message || "DAKI في وضع الصيانة حالياً. حاول مرة أخرى لاحقاً.",1000);
    await sendMessage(env,chatId,maintenanceMessage,replyOptions(msg,false));
    return;
  }
  if (!business && actorId !== OWNER_ID && await getSetting(env,"emergency_mode","0") === "1") {
    await sendMessage(env,chatId,"DAKI في وضع الطوارئ حالياً. تم إيقاف الردود مؤقتاً لحماية النظام.",replyOptions(msg,false));
    return;
  }


  if (business && !isGroup && messageText) {
    const businessRules = await env.DB.prepare("SELECT command_name,category,response_text,enabled FROM system_custom_commands WHERE system_scope='business' AND enabled=1 ORDER BY LENGTH(command_name) DESC").all();
    const matchedRule = (businessRules.results || []).find(rule => {
      if (rule.category === 'tools' && actorId !== OWNER_ID) return false;
      return messageText.toLocaleLowerCase().startsWith(String(rule.command_name).toLocaleLowerCase());
    });
    if (matchedRule) {
      await sendMessage(env,chatId,safeString(matchedRule.response_text,4000),replyOptions(msg,true));
      await audit(env,actorId,"custom_business_rule_run",matchedRule.command_name,String(chatId));
      return;
    }
  }

  if (command?.name === "start" && !isGroup && !business) {
    // /start is only a welcome-screen trigger; it does not run admin,
    // registration, notification, or assistant-control actions.
    await sendWelcome(env, msg, false);
    return;
  }
  if (business && command?.name === "start") return;
  let handoffHistory = [];

if (business) {
  const existingHandoffKey = conversationKey(chatId, connectionId, actorId, business);
  // Resolve through the shared memory adapter so private Business history is
  // read from Neon after migration, while any group history remains on D1.
  const existingHandoffConversation = await getConversation(
    env, existingHandoffKey, chatId, actorId, connectionId, msg.chat.type
  );
  handoffHistory = existingHandoffConversation
    ? await loadHistory(env, existingHandoffConversation.id)
    : [];
}
  if (business && !command && actorId !== OWNER_ID && scopedReplyConfig.handoff_enabled !== "0" &&
      await detectHumanHandoffIntent(env, messageText, handoffHistory)) {
    const displayName = [msg.from.first_name, msg.from.last_name].filter(Boolean).join(" ") || "غير معروف";
    const username = msg.from.username ? "@" + msg.from.username : "بدون اسم مستخدم";
    const contextLabel = business ? "Telegram Business" : (isGroup ? "مجموعة" : "محادثة البوت");
    const ownerNotice = `طلب تواصل بشري جديد إلى السيدة داكي\nالاسم: ${displayName}\nالمعرف: ${username}\nTelegram ID: ${actorId}\nالمحادثة: ${contextLabel}\nChat ID: ${chatId}\n\nنص الطلب: ${messageText.slice(0, 1200)}`;
    let notified = false;
    try {
      await sendMessage(env, OWNER_ID, ownerNotice);
      notified = true;
    } catch (notifyError) {
      await logError(env, "HUMAN_HANDOFF_NOTIFY", notifyError, `user=${actorId}, chat=${chatId}`);
    }
    if (!notified) {
      await sendMessage(env, chatId,
        "أعتذر، لم أتمكن من إيصال طلبك تلقائياً إلى السيدة داكي. يرجى مراسلة قناة Daki Schule مباشرة. لم أوقف المساعد في هذه المحادثة.",
        { ...replyOptions(msg, business), reply_markup: { inline_keyboard: [[{ text: "Daki Schule", url: CHANNEL_URL }]] } });
      return;
    }
    const pauseHours = Math.max(1, Math.min(72, Number(scopedReplyConfig.handoff_pause_hours || 10) || 10));
    const until = nowTs() + pauseHours * 60 * 60;
    await env.DB.prepare(`INSERT INTO system_daki_state(system_scope,state_key,state_value,updated_at) VALUES(?,?,?,CURRENT_TIMESTAMP)
      ON CONFLICT(system_scope,state_key) DO UPDATE SET state_value=excluded.state_value,updated_at=CURRENT_TIMESTAMP`)
      .bind(activeScope,stateKey, String(until)).run();
    await sendMessage(env, chatId,
      "لقد تواصلت بالفعل مع السيدة Daki، وستستجيب لك قريباً.\n\nسأعود تلقائياً بعد انتهاء فترة التوقف. لن أرد على الرسائل التي ترسلها أثناء فترة التوقف.",
      { ...replyOptions(msg, business), reply_markup: channelKeyboard(true) });
    return;
  }

  // First private/business contact receives one concise welcome instead of a second AI reply.
  if (!command && !isGroup && actorId !== OWNER_ID &&
      !(await hasWelcomed(env, chatId, actorId, connectionId))) {
    await getConversation(env,conversationKey(chatId,connectionId,actorId,business),chatId,actorId,connectionId,msg.chat.type);
    await markWelcomed(env, chatId, actorId, connectionId);
    await sendWelcome(env, msg, business);
    return;
  }

  if (msg.document && actorId === OWNER_ID && /\/restore\b/i.test(msg.caption || "")) {
    try {
      const count = await restoreBackup(env, msg, actorId);
      await sendMessage(env, chatId, `اكتملت الاستعادة الدمجية. السجلات التي تمت مراجعتها: ${count}.`, replyOptions(msg, business));
    } catch (e) {
      await sendMessage(env, chatId, `فشلت الاستعادة: ${e.message}`, replyOptions(msg, business));
    }
    return;
  }

  if (command) {
    if (!business && command.name !== "start" && command.name !== "bot") return;
    if (!business) {
      const custom = await env.DB.prepare("SELECT command_name,response_text,min_rank,enabled FROM system_custom_commands WHERE system_scope='bot' AND command_name=?")
        .bind(command.name).first();
      if (custom) {
        const globalCustom = await env.DB.prepare("SELECT enabled FROM system_command_settings WHERE system_scope='bot' AND command_name=?").bind(command.name).first();
        if (Number(custom.enabled) === 0 || (globalCustom && Number(globalCustom.enabled) === 0)) { await sendMessage(env,chatId,"هذا الأمر معطّل حالياً.",replyOptions(msg,business)); return; }
        const minimum = Number(custom.min_rank) === 0 ? 0 : (({1:90,3:80,4:70,5:60})[Number(custom.min_rank)] || 60);
        const sender = actorId === OWNER_ID ? {role:'primary_owner'} : await getAdmin(env,actorId);
        if (minimum > 0 && (!sender || (Number(custom.min_rank) === 1 && actorId !== OWNER_ID) || (ADMIN_ROLE_RANK[sender.role] ?? 0) < minimum)) { await sendMessage(env,chatId,"ليست لديك الرتبة اللازمة لتنفيذ هذا الأمر.",replyOptions(msg,business)); return; }
        if (isGroup) {
          const groupCommand = await env.DB.prepare("SELECT enabled FROM system_group_command_settings WHERE system_scope='bot' AND chat_id=? AND command_name=?").bind(String(chatId),command.name).first();
          if (groupCommand && Number(groupCommand.enabled) === 0) { await sendMessage(env,chatId,"هذا الأمر غير مفعّل في هذه المجموعة.",replyOptions(msg,business)); return; }
        }
        await sendMessage(env,chatId,safeString(custom.response_text,4000),replyOptions(msg,business));
        await audit(env,actorId,"custom_bot_command_run",command.name,String(chatId));
        return;
      }
    }
    if (ADMIN_COMMANDS.some(item => item.name === command.name && !item.ownerOnly)) {
      const globalCommand = await env.DB.prepare("SELECT enabled FROM system_command_settings WHERE system_scope=? AND command_name=?")
        .bind(activeScope,command.name).first();
      if (globalCommand && Number(globalCommand.enabled) === 0 && actorId !== OWNER_ID) {
        await sendMessage(env,chatId,"هذا الأمر معطّل حالياً من إدارة البوت.",replyOptions(msg,business));
        return;
      }
    }
    if (isGroup && ADMIN_COMMANDS.some(item => item.name === command.name)) {
      const groupCommand = await env.DB.prepare("SELECT enabled FROM system_group_command_settings WHERE system_scope=? AND chat_id=? AND command_name=?")
        .bind(activeScope,String(chatId), command.name).first();
      if (groupCommand && Number(groupCommand.enabled) === 0 && actorId !== OWNER_ID) {
        await sendMessage(env, chatId, "هذا الأمر غير مفعّل في هذه المجموعة.", replyOptions(msg, business));
        return;
      }
    }
    const handled = await commandReply(env, msg, business, actorId, command);
    if (handled) return;
  }

  if (!business && actorId !== OWNER_ID && await getSetting(env,"ai_enabled","1") !== "1") {
    await sendMessage(env,chatId,"المساعد الذكي متوقف مؤقتاً. تبقى أوامر البوت والخدمات الإدارية متاحة.",replyOptions(msg,false));
    return;
  }

  if (business || !isGroup) {
    if (await isSystemContentBlocked(env, activeScope, messageText, isGroup ? groupConfig : null)) return;
    const mute = await env.DB.prepare("SELECT until_ts FROM system_mutes WHERE system_scope=? AND user_id=? AND chat_id=?")
      .bind(activeScope,actorId,String(chatId)).first();
    if (mute && Number(mute.until_ts) > nowTs()) return;
    if (mute) await env.DB.prepare("DELETE FROM system_mutes WHERE system_scope=? AND user_id=? AND chat_id=?")
      .bind(activeScope,actorId,String(chatId)).run();
  }
  if (isGroup) {
    const scopedConfig = await loadSystemConfig(env, business ? "business" : "bot");
    if (business && scopedConfig.group_auto_reply !== "1") return;
    const allowed = await isGroupAllowed(env, chatId, messageText, msg.reply_to_message, business);
    if (!allowed) return;
  } else if (!business && !isPrivate(msg.chat)) {
    return;
  }

  if (!messageText) return;
  if (business && isPrivate(msg.chat) && scopedReplyConfig.private_auto_reply === "0") return;
  // Keep Telegram Business and the standalone bot independently switchable.
  // Existing bot_enabled values continue to control the bot; Business defaults to enabled.
  if (actorId !== OWNER_ID && !(await consumeSystemRateLimit(env,activeScope,actorId,scopedReplyConfig.rate_limit_per_user))) return;
  if (business) {
    const schedule = businessScheduleState(scopedReplyConfig);
    if (!schedule.open && actorId !== OWNER_ID) {
      const away = String(scopedReplyConfig.away_message || "شكراً لرسالتك. نحن خارج ساعات العمل حالياً وسنعود إليك عند استئناف الدوام.").trim();
      await sendMessage(env,chatId,away,replyOptions(msg,business));
      await markBusinessMessageRead(env,msg,scopedReplyConfig);
      return;
    }
  }

  const preparationStarted = trace && !business ? performance.now() : 0;
  if (trace && !business) trace.currentStage = "message_preparation";
  const key = conversationKey(chatId, connectionId, actorId, business);
  const conversation = await getConversation(env, key, chatId, actorId, connectionId, msg.chat.type);
  if (!(await claimStoredMessage(env, conversation, msg.message_id))) return;
  if (trace && !business) trace.stages.message_preparation_ms = Number((performance.now() - preparationStarted).toFixed(2));
  // Usage data belongs to Supabase. The RPC updates the scoped counter and
  // appends its dated event atomically; D1 remains the operational control plane.
  if (business) {
    // Preserve the existing Business usage-accounting behavior unchanged.
    await incrementUsageCounter(env, activeScope, isGroup ? "group" : "user",
      isGroup ? String(chatId) : actorId, isGroup ? "group_message" : "private_message", 1);
  } else {
    // Bot usage accounting is best-effort: an RPC failure must never block AI.
    try {
      if (typeof incrementUsageCounter !== "function") {
        throw new Error("incrementUsageCounter dependency is not configured");
      }
      await incrementUsageCounter(env, "bot", isGroup ? "group" : "user",
        isGroup ? String(chatId) : actorId, isGroup ? "group_message" : "private_message", 1);
    } catch (usageError) {
      try { await logError(env, "USAGE_COUNTER", usageError, `scope=bot, user=${actorId}, chat=${chatId}`); }
      catch (loggingError) { console.error("Usage counter logging failed:", loggingError?.message || loggingError); }
    }
  }
  try {
    const typingDelay = business ? Math.max(0, Math.min(8, Number(scopedReplyConfig.typing_delay || 0) || 0)) : 0;
    if (typingDelay > 0) {
      await tg(env, "sendChatAction", { chat_id: chatId, action: "typing", ...(connectionId ? { business_connection_id: connectionId } : {}) });
      await new Promise(resolve => setTimeout(resolve, typingDelay * 1000));
    }
    // Bot-only typing indicator: renew Telegram's short-lived typing status
    // throughout AI generation. Business behavior above remains unchanged.
    let botTypingTimer = null;
    if (!business) {
      let typingInFlight = false;
      const sendTyping = async () => {
        if (typingInFlight) return;
        typingInFlight = true;
        try { await tg(env, "sendChatAction", { chat_id: chatId, action: "typing" }); }
        catch (_) { /* Typing indicators are best-effort and must not affect AI replies. */ }
        finally { typingInFlight = false; }
      };
      await sendTyping();
      // Telegram typing status is cosmetic. Renew less aggressively to reduce
      // external subrequests during long AI generations.
      botTypingTimer = setInterval(sendTyping, 8000);
    }
    let parsed;
    try {
      parsed = await aiReply(env, conversation.id, actorId, messageText, business, (!business && isGroup) ? chatId : null, msg.message_id, business ? null : trace, heartContextForReply);
    } finally {
      if (botTypingTimer !== null) clearInterval(botTypingTimer);
    }
    const answer = String(parsed.reply || "").trim();
    const parts = splitAnswerCoherently(answer, 2800);
    if (!parts.length) throw new Error("DAKI returned an empty answer");
    const deliveryStarted = trace && !business ? performance.now() : 0;
    if (trace && !business) trace.currentStage = "telegram_delivery";
    for (let i = 0; i < parts.length; i++) {
      if (i > 0) await new Promise(resolve => setTimeout(resolve, 1100));
      try {
        const sentMessage = await sendAnswerPart(env, chatId, parts[i], msg, business, i < parts.length - 1);
        if (!business && isGroup && typeof rememberHeartBotReply === "function") {
          rememberHeartBotReply(chatId, parts[i], sentMessage?.message_id || "", heartContextForReply);
        }
      } catch (formatError) {
        if (/parse entities|can't parse|unsupported start tag|unsupported end tag/i.test(String(formatError?.message || formatError))) {
          const fallbackOptions = replyOptions(msg, business);
          if (business) fallbackOptions.reply_markup = assistantControlKeyboard(false, msg?.business_connection_id);
          const sentMessage = await sendMessage(env, chatId, parts[i], fallbackOptions);
          if (!business && isGroup && typeof rememberHeartBotReply === "function") {
            rememberHeartBotReply(chatId, parts[i], sentMessage?.message_id || "", heartContextForReply);
          }
        } else {
          throw formatError;
        }
      }
    }
    if (trace && !business) trace.stages.telegram_delivery_ms = Number((performance.now() - deliveryStarted).toFixed(2));
    if (trace && !business) { trace.status = "success"; trace.currentStage = "completed"; }
    if (business) await markBusinessMessageRead(env,msg,scopedReplyConfig);
    else if (typeof markBotAIRecovered === "function") {
      try { await markBotAIRecovered(env, sendMessage); }
      catch (recoveryError) {
        try { await logError(env, "BOT_AI_RECOVERY_REPORT", recoveryError, `user=${actorId}, chat=${chatId}`); }
        catch (_) { console.error("Bot AI recovery reporting failed:", recoveryError?.message || recoveryError); }
      }
    }
  } catch (e) {
    if (trace && !business) {
      trace.status = "failed";
      trace.failedStage = String(trace.currentStage || "message_processing").slice(0,80);
      trace.errorType = String(e?.name || e?.category || "Error").slice(0,80);
      trace.errorCode = Number(e?.status || e?.statusCode || 0) > 0 ? String(Number(e.status || e.statusCode)) : String(e?.code || e?.category || "UNCLASSIFIED").slice(0,80);
    }
    if (business) {
      // Preserve the existing Telegram Business failure behavior exactly.
      await logError(env, "AI_REPLY", e, `user=${actorId}, chat=${chatId}`);
      await sendMessage(env, chatId,
        `تعذر على DAKI إكمال هذه الرسالة بعد عدة محاولات. تم تسجيل الخطأ تقنياً. حاول مجدداً بعد قليل.`,
        replyOptions(msg, business));
    } else {
      try { await logError(env, "AI_REPLY", e, `user=${actorId}, chat=${chatId}`); }
      catch (loggingError) { console.error("AI error logging failed:", loggingError?.message || loggingError); }
      if (typeof isBotProviderOutage === "function" && isBotProviderOutage(e)) {
      try {
        const result = await notifyBotAIOutage(env, actorId, sendMessage);
        if (result?.notifyUser) {
          try {
            await sendMessage(env, chatId, botOutageReply.text,
              { ...replyOptions(msg, false), reply_markup: botOutageReply.reply_markup });
          } catch (deliveryError) {
            try { await releaseBotAIOutageNotification(env, result.outageId, actorId); }
            catch (releaseError) { console.error("Bot outage notification release failed:", releaseError?.message || releaseError); }
            throw deliveryError;
          }
        }
      } catch (outageError) {
        try { await logError(env, "BOT_AI_OUTAGE", outageError, `user=${actorId}, chat=${chatId}`); }
        catch (_) { console.error("Bot AI outage handling failed:", outageError?.message || outageError); }
      }
      } else {
        await sendMessage(env, chatId, "✿︙عذراً، تعذّر إكمال طلبك حالياً.", replyOptions(msg, false));
      }
    }
  }
}
}
