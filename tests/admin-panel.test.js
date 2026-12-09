import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const bot=readFileSync(new URL("../Bot/bot.js",import.meta.url),"utf8");
const handler=readFileSync(new URL("../shared/message-handler.js",import.meta.url),"utf8");
const backup=readFileSync(new URL("../shared/database-backup.js",import.meta.url),"utf8");
const commands=readFileSync(new URL("../Bot/commands.js",import.meta.url),"utf8");
const schema=readFileSync(new URL("../shared/system-schema.js",import.meta.url),"utf8");

test("admin panel exposes real Bot-scoped management actions",()=>{
  for(const action of [
    "panel:ban:add","panel:ban:remove","panel:memory:clear:","panel:role:manage:","panel:role:removeask:","panel:role:remove:","panel:role:set:",
    "panel:alerts:toggle","panel:ai:toggle","panel:content:toggle:","panel:content:delete:",
    "panel:backup:create"
  ]) assert.ok(bot.includes(action),`missing ${action}`);
  assert.match(bot,/system_bans WHERE system_scope='bot'/);
  assert.match(bot,/system_custom_commands WHERE system_scope='bot'/);
  assert.match(bot,/system_admins WHERE system_scope='bot'/);
});

test("emergency and AI switches affect Bot only, not Business",()=>{
  assert.match(handler,/!business && actorId !== OWNER_ID && await getSetting\(env,"emergency_mode","0"\)/);
  assert.match(handler,/!business && actorId !== OWNER_ID && await getSetting\(env,"ai_enabled","1"\)/);
});

test("group activity and challenge tables are included in backup scope handling",()=>{
  for(const table of ["system_group_alerts","system_bot_group_activity_daily","system_bot_group_challenges","system_bot_group_challenge_entries","system_bot_group_challenge_attempts"]) {
    assert.ok(bot.includes(table),`backup list missing ${table}`);
  }
  assert.match(backup,/system_group_alerts/);
  assert.match(backup,/system_group_instruction_events/);
  assert.match(backup,/system_group_instructions/);
});

test("broadcast preview and delivery both preserve optional inline buttons",()=>{
  assert.match(bot,/reply_markup=Array\.isArray\(content\.inline_keyboard\)/);
  assert.match(bot,/previewRows=\[\.\.\.\(preview\.inline_keyboard\|\|\[\]\)/);
});

test("role management is owner-only and uses the selected admin ID",()=>{
  assert.match(bot,/callback_data:`panel:role:manage:\$\{r\.user_id\}`/);
  assert.match(bot,/data\.startsWith\("panel:role:manage:"\)/);
  assert.match(bot,/data\.startsWith\("panel:role:removeask:"\)/);
  assert.match(bot,/data\.startsWith\("panel:role:remove:"\)/);
  assert.match(bot,/DELETE FROM system_admins WHERE system_scope='bot' AND user_id=\?/);
  assert.match(bot,/actor!==OWNER_ID/);
});

test("legacy admin statistics use the unified text frame and panel navigation",()=>{
  assert.match(bot,/text:panelText\("إحصائيات المستخدمين"/);
  assert.match(bot,/text:panelText\("إحصائيات المجموعات"/);
  assert.doesNotMatch(bot,/callback_data:"adm:home"/);
});


test("group activity panel keeps the compact 7-day and 30-day summary",()=>{
  assert.match(bot,/آخر 7 أيام[\s\S]*آخر 30 يوماً[\s\S]*البيانات متاحة منذ تفعيل نظام التتبع/);
  assert.doesNotMatch(bot,/إحصاءات الرسائل والأعضاء النشطين من البيانات التي بدأ البوت بجمعها/);
});

test("admin inputs use guided steps instead of requiring pipe-delimited fields",()=>{
  assert.match(bot,/custom_command_description/);
  assert.match(bot,/custom_command_response/);
  assert.match(bot,/custom_command_rank/);
  assert.match(bot,/banuser_reason/);
  assert.match(bot,/group_alert_hours/);
  assert.match(bot,/group_challenge_title/);
  assert.doesNotMatch(bot,/match\(\/\^\(\d\{1,3\}\)\s\*\[\|｜\]/);
  assert.doesNotMatch(bot,/match\(\/\^\(\[\^\|｜\]/);
});

test("challenge answers require replying to the challenge post and allow one attempt per member",()=>{
  assert.match(handler,/msg\.reply_to_message\?\.message_id/);
  assert.match(handler,/INSERT OR IGNORE INTO system_bot_group_challenge_entries/);
  assert.match(handler,/system_bot_group_challenge_attempts/);
  assert.doesNotMatch(handler,/يمكنك المحاولة مجدداً/);
  assert.match(bot,/SUM\(a\.points\)/);
});


test("attachments are not downloaded or persisted by message handling",()=>{
  assert.doesNotMatch(handler,/getFile/);
  assert.doesNotMatch(handler,/putScopedTigrisObject/);
  assert.doesNotMatch(handler,/upsertFileMetadata/);
  assert.match(handler,/Attachments are intentionally never downloaded or persisted/);
  assert.match(handler,/if \(hasAttachment && !messageText\) return/);
});

test("admin back buttons return to their parent section and duplicate labels are filtered",()=>{
  assert.match(bot,/function panelBackTarget\(section = "home"\)/);
  assert.match(bot,/communication: "home"/);
  assert.match(bot,/section === "stats:users" \|\| section === "stats:groups"/);
  assert.match(bot,/callback_data: panelBackTarget\(section\)/);
  assert.match(bot,/toLocaleLowerCase\(\)/);
  assert.match(bot,/فحص الاتصالات/);
});


test("retired slash commands are cleared and /start is private-only",()=>{
  
  assert.match(commands,/all_private_chats", commands: \[\{ command: "start"/);
  assert.match(commands,/all_group_chats", commands: \[\]/);
  assert.match(handler,/command\.name !== "start" \|\| isGroup/);
  assert.doesNotMatch(handler,/command\?\.name === "bot"/);
});

test("challenge answer key is collected privately and participants answer with plain text",()=>{
  
  assert.match(bot,/group_challenge_answer_private/);
  assert.match(bot,/أرسل الإجابة الصحيحة للتحدي بشكل خاص/);
  assert.match(handler,/messageText && !messageText\.startsWith\("\/"\)/);
  assert.doesNotMatch(handler,/جواب\|answer/);
});

test("legacy backup log schemas gain system_scope before scoped backup queries",()=>{
  
  assert.match(schema,/PRAGMA table_info\(system_backup_logs\)/);
  assert.match(schema,/ALTER TABLE system_backup_logs ADD COLUMN system_scope/);
});

test("group custom-instruction controls and prompt hooks are removed",()=>{
  for(const label of ["إضافة تعليمات","إظهار التعليمات","حذف التعليمات","استعادة آخر تعليمات"]) assert.doesNotMatch(bot,new RegExp(label));
  assert.doesNotMatch(bot,/group:add:|group:show:|group:delete:|group:restore:/);
  assert.doesNotMatch(bot,/SELECT instruction FROM system_group_instructions/);
  assert.doesNotMatch(schema,/system_group_instructions/);
});
