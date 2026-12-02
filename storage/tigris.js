// Tigris S3-compatible object storage adapter for Cloudflare Workers.
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, HeadObjectCommand, HeadBucketCommand } from "@aws-sdk/client-s3";
import { getTigrisConfig } from "../config/tigris.js";
export { getTigrisConfig } from "../config/tigris.js";


function client(env) {
  const c = getTigrisConfig(env);
  return { config: c, s3: new S3Client({ region: "auto", endpoint: c.endpoint, forcePathStyle: true, credentials: { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey } }) };
}
function safeKey(key) {
  const value = String(key || "").replace(/^\/+/, "");
  if (!value || value.length > 1024 || value.split("/").some(part => part === "..")) throw new TypeError("Invalid Tigris object key");
  return value;
}
export async function putTigrisObject(env, key, body, contentType = "application/octet-stream", metadata = {}) {
  const { config, s3 } = client(env);
  await s3.send(new PutObjectCommand({ Bucket: config.bucket, Key: safeKey(key), Body: body, ContentType: contentType, Metadata: Object.fromEntries(Object.entries(metadata || {}).map(([key, value]) => [String(key).toLowerCase(), String(value)])) }));
  return { key: safeKey(key), bucket: config.bucket };
}
export async function getTigrisObject(env, key) {
  const { config, s3 } = client(env);
  const result = await s3.send(new GetObjectCommand({ Bucket: config.bucket, Key: safeKey(key) }));
  return { body: result.Body, contentType: result.ContentType || "application/octet-stream", contentLength: result.ContentLength ?? null, metadata: result.Metadata || {} };
}
export async function deleteTigrisObject(env, key) {
  const { config, s3 } = client(env);
  await s3.send(new DeleteObjectCommand({ Bucket: config.bucket, Key: safeKey(key) }));
  return true;
}
export async function headTigrisObject(env, key) {
  const { config, s3 } = client(env);
  const result = await s3.send(new HeadObjectCommand({ Bucket: config.bucket, Key: safeKey(key) }));
  return { exists: true, contentType: result.ContentType || null, contentLength: result.ContentLength ?? null, lastModified: result.LastModified || null, metadata: result.Metadata || {} };
}
export async function testTigrisConnection(env) {
  const { config, s3 } = client(env);
  // HeadBucket avoids XML response parsing paths not required in Workers.
  await s3.send(new HeadBucketCommand({ Bucket: config.bucket }));
  return true;
}


function scopedObjectKey(scope, ownerType, ownerId, fileId) {
  if (!['bot', 'business'].includes(scope)) throw new TypeError('Invalid storage system scope');
  if (!['user', 'group'].includes(ownerType)) throw new TypeError('Owner type must be user or group');
  const parts = [ownerId, fileId].map(value => String(value || ''));
  if (parts.some(value => !value || value.length > 180 || /[\/\\]/.test(value) || value === '.' || value === '..')) {
    throw new TypeError('Invalid storage owner or file identifier');
  }
  return `objects/${scope}/${ownerType}/${parts[0]}/${parts[1]}`;
}

// Namespaced object helpers prevent key collisions between Bot/Business and
// between owners. Callers must still authorize the Telegram actor before use.
export async function putScopedTigrisObject(env, scope, ownerType, ownerId, fileId, body, contentType, metadata = {}) {
  const key = scopedObjectKey(scope, ownerType, ownerId, fileId);
  return putTigrisObject(env, key, body, contentType, { ...metadata, system_scope: scope, owner_type: ownerType, owner_id: String(ownerId), file_id: String(fileId) });
}
export async function getScopedTigrisObject(env, scope, ownerType, ownerId, fileId) {
  const key = scopedObjectKey(scope, ownerType, ownerId, fileId);
  const object = await getTigrisObject(env, key);
  if (object.metadata?.system_scope !== scope || object.metadata?.owner_type !== ownerType || object.metadata?.owner_id !== String(ownerId) || object.metadata?.file_id !== String(fileId)) {
    throw new Error('Stored object ownership metadata does not match the requested owner');
  }
  return object;
}
export async function deleteScopedTigrisObject(env, scope, ownerType, ownerId, fileId) {
  const key = scopedObjectKey(scope, ownerType, ownerId, fileId);
  let object;
  try {
    object = await headTigrisObject(env, key);
  } catch (error) {
    const status = Number(error?.$metadata?.httpStatusCode || error?.statusCode || error?.status || 0);
    if (status === 404 || /not.?found|nosuchkey/i.test(String(error?.name || error?.message || ""))) return true;
    throw error;
  }
  if (object.metadata?.system_scope !== scope || object.metadata?.owner_type !== ownerType || object.metadata?.owner_id !== String(ownerId) || object.metadata?.file_id !== String(fileId)) {
    throw new Error('Stored object ownership metadata does not match the requested owner');
  }
  return deleteTigrisObject(env, key);
}
