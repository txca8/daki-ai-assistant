// Shared 30-day expiry policy. Use createdAt, never updatedAt, to prevent accidental lifetime extension.
export const MEMORY_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export function getMemoryExpiry(createdAt) {
  const timestamp = createdAt instanceof Date ? createdAt.getTime() : new Date(createdAt).getTime();
  if (!Number.isFinite(timestamp)) throw new TypeError("Invalid memory creation timestamp");
  return new Date(timestamp + MEMORY_TTL_MS);
}
export function isMemoryExpired(createdAt, now = new Date()) {
  return getMemoryExpiry(createdAt).getTime() <= new Date(now).getTime();
}
