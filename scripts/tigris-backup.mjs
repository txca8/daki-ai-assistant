#!/usr/bin/env node
// Offline operator tool for backing up/restoring DAKI's scoped Tigris objects.
// It only handles objects/bot/ and objects/business/; it never deletes objects.
import { S3Client, ListObjectsV2Command, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const [action, suppliedDir] = process.argv.slice(2);
const root = path.resolve(suppliedDir || './daki-tigris-backup');
const endpoint = String(process.env.TIGRIS_ENDPOINT || '');
const bucket = String(process.env.TIGRIS_BUCKET || '');
const accessKeyId = String(process.env.TIGRIS_ACCESS_KEY_ID || '');
const secretAccessKey = String(process.env.TIGRIS_SECRET_ACCESS_KEY || '');
if (!['export', 'restore'].includes(action)) throw new Error('Usage: node scripts/tigris-backup.mjs export|restore [directory]');
if (![endpoint, bucket, accessKeyId, secretAccessKey].every(Boolean)) throw new Error('Tigris credentials are incomplete; set TIGRIS_ENDPOINT, TIGRIS_BUCKET, TIGRIS_ACCESS_KEY_ID and TIGRIS_SECRET_ACCESS_KEY');
if (!/^https:\/\//i.test(endpoint)) throw new Error('TIGRIS_ENDPOINT must use HTTPS');
const s3 = new S3Client({ region: 'auto', endpoint, forcePathStyle: true, credentials: { accessKeyId, secretAccessKey } });
const manifestPath = path.join(root, 'manifest.json');
const safeObjectPath = key => {
  if (typeof key !== 'string' || !/^objects\/(bot|business)\/(user|group)\/[A-Za-z0-9_-]{1,180}\/[A-Za-z0-9_-]{1,180}$/.test(key)) throw new Error(`Refusing unexpected object key: ${String(key).slice(0,160)}`);
  const dest = path.resolve(root, key);
  if (!dest.startsWith(root + path.sep)) throw new Error('Object path escapes backup directory');
  return dest;
};
const toBuffer = async body => Buffer.from(await body.transformToByteArray());

if (action === 'export') {
  const objects = [];
  for (const scope of ['bot', 'business']) {
    let ContinuationToken;
    do {
      const page = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: `objects/${scope}/`, ContinuationToken }));
      for (const item of page.Contents || []) {
        if (!item.Key || item.Key.endsWith('/')) continue;
        const object = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: item.Key }));
        const destination = safeObjectPath(item.Key);
        await mkdir(path.dirname(destination), { recursive: true });
        const bytes = await toBuffer(object.Body);
        await writeFile(destination, bytes, { flag: 'wx' }).catch(async error => {
          if (error.code !== 'EEXIST') throw error;
          await writeFile(destination, bytes);
        });
        objects.push({ key: item.Key, size_bytes: bytes.length, content_type: object.ContentType || 'application/octet-stream', metadata: object.Metadata || {}, last_modified: item.LastModified?.toISOString() || null });
      }
      ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (ContinuationToken);
  }
  await mkdir(root, { recursive: true });
  await writeFile(manifestPath, JSON.stringify({ format: 'daki-tigris-backup-v1', bucket, exported_at: new Date().toISOString(), object_count: objects.length, objects }, null, 2));
  process.stdout.write(`Exported ${objects.length} objects to ${root}\n`);
} else {
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  if (manifest.format !== 'daki-tigris-backup-v1' || !Array.isArray(manifest.objects)) throw new Error('Unsupported or invalid Tigris backup manifest');
  let restored = 0;
  for (const item of manifest.objects) {
    const source = safeObjectPath(item.key);
    const body = await readFile(source);
    if (body.length !== Number(item.size_bytes)) throw new Error(`Size mismatch for ${item.key}; restore stopped`);
    await s3.send(new PutObjectCommand({ Bucket: bucket, Key: item.key, Body: body, ContentType: item.content_type || 'application/octet-stream', Metadata: item.metadata || {} }));
    restored++;
  }
  process.stdout.write(`Restored ${restored} objects to bucket ${bucket}; no objects were deleted\n`);
}
