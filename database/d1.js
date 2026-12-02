// D1 adapter configuration. Existing runtime queries remain unchanged in this stage.
export function getD1(env) {
  if (!env?.DB) throw new Error("Missing Cloudflare D1 binding: DB");
  return env.DB;
}
