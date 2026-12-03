import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const bot=readFileSync(new URL("../Bot/bot.js",import.meta.url),"utf8");
const handler=readFileSync(new URL("../shared/message-handler.js",import.meta.url),"utf8");
const backup=readFileSync(new URL("../shared/database-backup.js",import.meta.url),"utf8");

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
  for(const table of ["system_group_alerts","system_group_instruction_events","system_bot_group_activity_daily","system_bot_group_challenges","system_bot_group_challenge_entries"]) {
    assert.ok(bot.includes(table),`backup list missing ${table}`);
  }
  assert.match(backup,/system_group_alerts/);
  assert.match(backup,/system_group_instruction_events/);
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
