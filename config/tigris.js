export function getTigrisConfig(env) {
  const endpoint = String(env?.TIGRIS_ENDPOINT || "");
  const bucket = String(env?.TIGRIS_BUCKET || "");
  const accessKeyId = String(env?.TIGRIS_ACCESS_KEY_ID || "");
  const secretAccessKey = String(env?.TIGRIS_SECRET_ACCESS_KEY || "");
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) throw new Error("Tigris is not configured: endpoint, bucket and S3 credentials are required");
  const parsed = new URL(endpoint);
  if (parsed.protocol !== "https:") throw new TypeError("Tigris endpoint must use HTTPS");
  return { endpoint: parsed.origin, bucket, accessKeyId, secretAccessKey };
}

