import test from "node:test";
import assert from "node:assert/strict";
import { notifyBotAIOutage, markBotAIRecovered, isBotProviderOutage, botOutageReply, flushBotAnnouncements, queueReleaseAnnouncement } from "../Bot/outage.js";
import { runAIWithRetry } from "../shared/ai-runtime.js";

function mockDb() {
  const state = { outage_id: 0, is_outage: 0, notified: new Set(), outbox: [], nextId: 1 };
  return { state, prepare(sql) {
    return { values: [], bind(...values) { this.values = values; return this; },
      async run() {
        if (sql.includes("INSERT OR IGNORE INTO system_bot_ai_outage_notified")) { const k=`${this.values[0]}:${this.values[1]}`; const n=state.notified.size; state.notified.add(k); return {meta:{changes:state.notified.size>n?1:0}}; }
        if (sql.includes("INSERT OR IGNORE INTO system_bot_announcements_outbox")) { const [dedupe_key,kind,chat_id,message_text,next_attempt_at]=this.values; if(state.outbox.some(x=>x.dedupe_key===dedupe_key)) return {meta:{changes:0}}; state.outbox.push({id:state.nextId++,dedupe_key,kind,chat_id,message_text,status:"pending",attempts:0,next_attempt_at}); return {meta:{changes:1}}; }
        if (sql.includes("SET status='sending'")) { const row=state.outbox.find(x=>x.id===this.values[1]&&x.status==="pending"); if(row) row.status="sending"; return {meta:{changes:row?1:0}}; }
        if (sql.includes("SET status='sent'")) { const row=state.outbox.find(x=>x.id===this.values[2]); if(row) row.status="sent"; return {meta:{changes:row?1:0}}; }
        if (sql.includes("SET status='pending', attempts=")) { const row=state.outbox.find(x=>x.id===this.values[4]); if(row) Object.assign(row,{status:"pending",attempts:this.values[0],next_attempt_at:this.values[1]}); return {meta:{changes:row?1:0}}; }
        return {meta:{changes:0}};
      },
      async all() { return {results:state.outbox.filter(x=>x.status==="pending"&&x.next_attempt_at<=this.values[0]).slice(0,this.values[1])}; },
      async first() { if(sql.startsWith("UPDATE system_bot_ai_outage")){ if(sql.includes("SET outage_id = outage_id + 1")){if(state.is_outage)return null;state.outage_id++;state.is_outage=1;return {outage_id:state.outage_id};} if(state.is_outage){state.is_outage=0;return {outage_id:state.outage_id};}return null;} if(sql.includes("SELECT outage_id"))return state.is_outage?{outage_id:state.outage_id}:null; return null; }
    };
  }};
}

test("outage and recovery announcements are deduplicated per outage cycle", async () => {
  const DB=mockDb(), env={DB}, posts=[]; const send=async(_e,chat,text)=>posts.push({chat,text});
  const a=await notifyBotAIOutage(env,"u1",send), b=await notifyBotAIOutage(env,"u1",send), c=await notifyBotAIOutage(env,"u2",send);
  assert.equal(a.notifyUser,true); assert.equal(b.notifyUser,false); assert.equal(c.notifyUser,true); assert.equal(posts.length,1);
  assert.equal(await markBotAIRecovered(env,send),true); assert.equal(await markBotAIRecovered(env,send),false); assert.equal(posts.length,2);
  assert.equal((await notifyBotAIOutage(env,"u1",send)).notifyUser,true); assert.equal(DB.state.outage_id,2); assert.equal(posts.length,3);
});

test("announcement outbox retries failed Telegram deliveries", async () => {
  const DB=mockDb(), env={DB}; let calls=0;
  await queueReleaseAnnouncement(env,"version-1",{version:"3.1.5",title:"اختبار",added:["ميزة"]});
  const first=await flushBotAnnouncements(env,async()=>{calls++;throw new Error("Telegram unavailable");});
  assert.equal(first.failed,1); assert.equal(DB.state.outbox[0].status,"pending");
  DB.state.outbox[0].next_attempt_at=0;
  const second=await flushBotAnnouncements(env,async()=>{calls++;});
  assert.equal(second.sent,1); assert.equal(DB.state.outbox[0].status,"sent"); assert.equal(calls,2);
});

test("release announcements are deduplicated by deployed version", async () => {
  const DB=mockDb(), env={DB};
  assert.equal(await queueReleaseAnnouncement(env,"version-1",{version:"3.1.5",added:["ميزة"]}),true);
  assert.equal(await queueReleaseAnnouncement(env,"version-1",{version:"3.1.5",added:["ميزة"]}),false);
  assert.equal(DB.state.outbox.length,1);
});

test("only complete Bot provider-rotation failures are classified as outages", () => {
  assert.equal(isBotProviderOutage(new Error("All bot AI providers failed in this rotation pass. Gemini: rate_limit")),true);
  assert.equal(isBotProviderOutage(new Error("All bot AI providers are temporarily unavailable")),true);
  assert.equal(isBotProviderOutage(new Error("Gemini request timed out")),false);
  assert.equal(isBotProviderOutage(new Error("All business AI providers failed in this rotation pass")),false);
  assert.equal(botOutageReply.reply_markup.inline_keyboard[0][0].url,"https://t.me/DakiUpdates");
});

test("Bot tries all four providers in order and retains safe failure diagnostics", async () => {
  const originalFetch=globalThis.fetch, attempted=[];
  globalThis.fetch=async url=>{const t=String(url);attempted.push(t.includes("generativelanguage")?"Gemini":t.includes("api.groq")?"Groq":"OpenRouter");const status=t.includes("generativelanguage")?401:t.includes("api.groq")?429:503;const message=status===401?"invalid API key":status===429?"rate limit exceeded":"upstream unavailable";return new Response(JSON.stringify({error:{message}}),{status});};
  const env={AI:{run:async()=>{throw new Error("Workers AI temporarily unavailable");}},GEMINI_API_KEY:"test-gemini-key",GROQ_API_KEY:"test-groq-key",OPENROUTER_API_KEY:"test-openrouter-key",DB:{prepare(){return{bind(){return this;},async all(){return{results:[]};},async run(){return{};}};}}};
  try { await assert.rejects(runAIWithRetry(env,[{role:"user",content:"hello"}],undefined,64,"@cf/test/model",{fallback:true,scope:"bot"}),e=>{assert.match(e.message,/All bot AI providers failed in this rotation pass/);assert.match(e.message,/Cloudflare Workers AI: temporary/);assert.match(e.message,/Gemini: credentials/);assert.match(e.message,/Groq: rate_limit/);assert.match(e.message,/OpenRouter: temporary/);return true;});assert.deepEqual(attempted,["Gemini","Groq","OpenRouter"]); }
  finally {globalThis.fetch=originalFetch;}
});
