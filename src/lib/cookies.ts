/**
 * Lightweight cookie helpers for Fastify 4 (no plugin required).
 * Used for the OAuth CSRF state cookie — HttpOnly, SameSite=Lax, short TTL.
 */
import type { FastifyRequest, FastifyReply } from 'fastify';

/** Parse a raw Cookie header string into a key→value map. */
export function parseCookies(header: string | undefined): Record<string, string> {
  if (!header) return {};
  return Object.fromEntries(
    header.split(';').map((pair) => {
      const idx = pair.indexOf('=');
      if (idx === -1) return [pair.trim(), ''];
      return [pair.slice(0, idx).trim(), decodeURIComponent(pair.slice(idx + 1).trim())];
    })
  );
}

export interface SetCookieOptions {
  httpOnly?: boolean;
  sameSite?: 'strict' | 'lax' | 'none';
  secure?: boolean;
  path?: string;
  maxAgeSeconds?: number;
}

/** Build a Set-Cookie header value. */
export function buildSetCookie(name: string, value: string, opts: SetCookieOptions = {}): string {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  if (opts.path) parts.push(`Path=${opts.path}`);
  if (opts.maxAgeSeconds !== undefined) parts.push(`Max-Age=${opts.maxAgeSeconds}`);
  if (opts.httpOnly) parts.push('HttpOnly');
  if (opts.sameSite) parts.push(`SameSite=${opts.sameSite.charAt(0).toUpperCase() + opts.sameSite.slice(1)}`);
  if (opts.secure) parts.push('Secure');
  return parts.join('; ');
}

/** Build a Set-Cookie header that expires a cookie immediately. */
export function buildClearCookie(name: string, path = '/'): string {
  return `${name}=; Path=${path}; Max-Age=0; HttpOnly; SameSite=Lax`;
}
