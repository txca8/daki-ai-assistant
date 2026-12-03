const API = "https://api.cloudflare.com/client/v4";
function config(env) {
  const account = String(env?.CLOUDFLARE_ACCOUNT_ID || "").trim();
  const token = String(env?.CLOUDFLARE_API_TOKEN || "").trim();
  const script = String(env?.CLOUDFLARE_SCRIPT_NAME || "daki-ai-assistant").trim();
  if (!account || !token || !script) throw new Error("إدارة Cloudflare غير مهيأة. أضف CLOUDFLARE_ACCOUNT_ID وCLOUDFLARE_API_TOKEN كـ Secrets/Variables في Worker.");
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(script)) throw new Error("اسم Worker غير صالح.");
  return { account, token, script };
}
async function api(env, path, init = {}) {
  const c = config(env);
  const response = await fetch(`${API}/accounts/${encodeURIComponent(c.account)}/workers/scripts/${encodeURIComponent(c.script)}${path}`, {
    ...init, headers: { authorization: `Bearer ${c.token}`, "content-type": "application/json", ...(init.headers || {}) }
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.success === false) throw new Error((payload.errors || []).map(x => x.message).join("; ") || `Cloudflare API HTTP ${response.status}`);
  return payload.result || {};
}
export async function listWorkerDeployments(env) {
  const result = await api(env, "/deployments?per_page=20");
  return Array.isArray(result.deployments) ? result.deployments : [];
}
export async function rollbackWorkerVersion(env, versionId) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(versionId))) throw new Error("معرف إصدار غير صالح.");
  const deployments = await listWorkerDeployments(env);
  const known = deployments.some(d => (d.versions || []).some(v => v.version_id === versionId));
  if (!known) throw new Error("الإصدار غير موجود ضمن سجل النشر المتاح؛ لم يتم تنفيذ التراجع.");
  return api(env, "/deployments", { method: "POST", body: JSON.stringify({ strategy: "percentage", versions: [{ version_id: versionId, percentage: 100 }], annotations: { "workers/message": "Rollback requested from DAKI Telegram admin", "workers/triggered_by": "daki-telegram-admin" } }) });
}
export async function getWorkerSchedules(env) {
  const result = await api(env, "/schedules");
  return Array.isArray(result.schedules) ? result.schedules : [];
}
export async function updateWorkerSchedules(env, crons) {
  if (!Array.isArray(crons) || crons.length > 5 || crons.some(x => typeof x !== "string" || !/^[\w*,\-/L# ]{9,80}$/.test(x.trim()) || x.trim().split(/\s+/).length !== 5)) throw new Error("صيغة Cron غير صالحة. استخدم خمسة حقول.");
  return api(env, "/schedules", { method: "PUT", body: JSON.stringify(crons.map(cron => ({ cron: cron.trim() }))) });
}
