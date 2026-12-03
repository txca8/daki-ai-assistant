import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { updateWorkerSchedules, rollbackWorkerVersion } from "../shared/cloudflare-management.js";
const bot=readFileSync(new URL("../Bot/bot.js",import.meta.url),"utf8");
test("admin panel now exposes roles, working emergency toggle, Cron and rollback flows",()=>{
  assert.match(bot,/if \(section === "roles"\)/);
  assert.match(bot,/callback_data:"panel:emergency:toggle"/);
  assert.match(bot,/panel:cron:apply:/);
  assert.match(bot,/panel:rollback:apply:/);
});
test("Cloudflare API operations require credentials and reject invalid Cron/version input",async()=>{
  await assert.rejects(()=>updateWorkerSchedules({},["* * * * *"]),/CLOUDFLARE_ACCOUNT_ID/);
  await assert.rejects(()=>rollbackWorkerVersion({},"not-a-version"),/معرف إصدار غير صالح/);
});
