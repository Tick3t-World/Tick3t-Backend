/**
 * In-process one-time code store for OAuth token exchange.
 * Codes are 32-byte hex strings, valid for 60 seconds, consumed on first use.
 * Safe for single-server deploys. Replace with Redis TTL keys for multi-instance.
 */
import { randomBytes } from 'crypto';

interface OtcEntry {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

const store = new Map<string, OtcEntry>();

// Prune expired entries every 2 minutes
setInterval(() => {
  const now = Date.now();
  for (const [code, entry] of store) {
    if (entry.expiresAt < now) store.delete(code);
  }
}, 2 * 60 * 1000);

export function createOtc(accessToken: string, refreshToken: string): string {
  const code = randomBytes(32).toString('hex');
  store.set(code, { accessToken, refreshToken, expiresAt: Date.now() + 60_000 });
  return code;
}

/** Returns tokens and removes the code (one-time use). Throws if expired/invalid. */
export function consumeOtc(code: string): { accessToken: string; refreshToken: string } {
  const entry = store.get(code);
  if (!entry) throw Object.assign(new Error('Invalid or expired code'), { statusCode: 400 });
  if (entry.expiresAt < Date.now()) {
    store.delete(code);
    throw Object.assign(new Error('Code has expired'), { statusCode: 400 });
  }
  store.delete(code);
  return { accessToken: entry.accessToken, refreshToken: entry.refreshToken };
}
