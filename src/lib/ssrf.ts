/**
 * SSRF protection for outbound webhook delivery.
 *
 * Design:
 *   - validateWebhookUrl()      — syntactic check at create/update time (fast, synchronous)
 *   - resolveAndValidateUrl()   — DNS resolution at delivery time; returns resolved IPs
 *   - pinnedFetch()             — connects to the pre-validated IP, never re-resolves DNS,
 *                                 refuses all redirects to prevent redirect-based bypass
 *
 * This three-layer approach defeats:
 *   • DNS rebinding             — connection is pinned to the validated IP
 *   • Redirect bypass           — redirects are refused entirely
 *   • Private IP literals       — both syntax and resolution layers normalize and check all
 *                                 private ranges including IPv4-mapped IPv6 (::ffff:x.x.x.x)
 */
import { promises as dns } from 'dns';
import * as https from 'https';
import * as http from 'http';

// ─── IP normalization ─────────────────────────────────────────────────────────

/**
 * Normalize an IP string to a canonical form for range checks.
 * Handles:
 *   - IPv6 bracket stripping: [::1] → ::1
 *   - IPv4-mapped IPv6 dotted: ::ffff:127.0.0.1 → 127.0.0.1
 *   - IPv4-mapped IPv6 hex:    ::ffff:7f00:1   → 127.0.0.1
 *   - IPv4-compatible IPv6:    ::127.0.0.1     → 127.0.0.1 (deprecated but recognized)
 */
function normalizeIp(ip: string): string {
  let addr = ip.startsWith('[') ? ip.slice(1, -1) : ip;

  // ::ffff:a.b.c.d  (dotted-decimal form, most common)
  const mappedDot = addr.match(/^(?:0*:)*:?ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/i);
  if (mappedDot) return mappedDot[1];

  // ::ffff:HHHH:HHHH  (two 16-bit hex groups encoding IPv4)
  const mappedHex = addr.match(/^(?:0*:)*:?ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
  }

  // ::a.b.c.d  (IPv4-compatible IPv6, deprecated RFC 4291 §2.5.5.1)
  const compat = addr.match(/^(?:0*:)*:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/i);
  if (compat) return compat[1];

  return addr;
}

// ─── Private range definitions ────────────────────────────────────────────────

const PRIVATE_IPV4 = [
  /^0\./,                                               // "this" network
  /^10\./,                                              // RFC 1918
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,         // RFC 6598 shared address space
  /^127\./,                                             // loopback
  /^169\.254\./,                                        // link-local / AWS+GCP metadata
  /^172\.(1[6-9]|2\d|3[01])\./,                        // RFC 1918
  /^192\.0\.0\./,                                       // IETF protocol assignments
  /^192\.168\./,                                        // RFC 1918
  /^198\.1[89]\./,                                      // benchmark testing
  /^198\.51\.100\./,                                    // TEST-NET-2
  /^203\.0\.113\./,                                     // TEST-NET-3
  /^2(?:2[4-9]|[3-4]\d|5[0-5])\./,                    // multicast / reserved (224–255)
];

const PRIVATE_IPV6 = [
  /^::1$/i,                  // loopback
  /^::$/i,                   // unspecified
  /^fc[0-9a-f]{2}:/i,        // unique local (fc00::/7)
  /^fd[0-9a-f]{2}:/i,        // unique local
  /^fe[89ab][0-9a-f]:/i,     // link-local (fe80::/10)
  /^ff/i,                    // multicast
  /^64:ff9b::/i,             // NAT64
];

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'metadata.google.internal',
  'metadata.azure.internal',
  'instance-data',
  'computemetadata',
]);

function isPrivateIp(ip: string): boolean {
  // Always normalize first so IPv4-mapped IPv6 are checked as IPv4
  const addr = normalizeIp(ip);

  // After normalization an IPv4-mapped address becomes plain IPv4 — check it
  for (const re of PRIVATE_IPV4) if (re.test(addr)) return true;

  // Check remaining IPv6 patterns on the normalized (non-mapped) form
  for (const re of PRIVATE_IPV6) if (re.test(addr)) return true;

  return false;
}

// ─── Stage 1: syntactic ──────────────────────────────────────────────────────

export function validateWebhookUrl(rawUrl: string): void {
  let parsed: URL;
  try { parsed = new URL(rawUrl); } catch {
    throw Object.assign(new Error('Invalid webhook URL'), { statusCode: 400 });
  }

  if (parsed.protocol !== 'https:') {
    throw Object.assign(new Error('Webhook URL must use HTTPS'), { statusCode: 400 });
  }

  const hostname = parsed.hostname.toLowerCase();
  if (BLOCKED_HOSTNAMES.has(hostname)) {
    throw Object.assign(new Error('Webhook URL targets a disallowed host'), { statusCode: 400 });
  }
  if (isPrivateIp(hostname)) {
    throw Object.assign(new Error('Webhook URL targets a private/internal address'), { statusCode: 400 });
  }
}

// ─── Stage 2: DNS resolution ─────────────────────────────────────────────────

/**
 * Resolves the hostname and verifies every returned address is public (after normalization).
 * Returns the first validated IP to use as a pinned connection target.
 * Throws for any private address — caller should abort delivery.
 */
export async function resolveAndValidateUrl(rawUrl: string): Promise<string> {
  validateWebhookUrl(rawUrl); // syntactic gate first

  const { hostname } = new URL(rawUrl);
  let addresses: string[] = [];

  const [v4Result, v6Result] = await Promise.allSettled([
    dns.resolve4(hostname),
    dns.resolve6(hostname),
  ]);

  if (v4Result.status === 'fulfilled') addresses.push(...v4Result.value);
  if (v6Result.status === 'fulfilled') addresses.push(...v6Result.value);

  if (addresses.length === 0) {
    try {
      const results = await dns.lookup(hostname, { all: true });
      addresses = results.map((r) => r.address);
    } catch {
      throw new Error(`Webhook hostname does not resolve: ${hostname}`);
    }
  }

  if (addresses.length === 0) {
    throw new Error(`Webhook hostname does not resolve: ${hostname}`);
  }

  for (const ip of addresses) {
    // normalizeIp handles ::ffff: forms before the private check
    if (isPrivateIp(ip)) {
      throw new Error(
        `Webhook hostname ${hostname} resolved to private/reserved address ${ip} — delivery blocked (SSRF guard)`
      );
    }
  }

  return addresses[0]; // first validated IP for pinned connection
}

// ─── Stage 3: pinned delivery ─────────────────────────────────────────────────

/**
 * Delivers an HTTP POST pinned to the pre-validated `resolvedIp`.
 *
 * Security properties:
 *   • Never re-resolves DNS — connects directly to `resolvedIp`
 *   • Sets Host header + TLS SNI to the original hostname
 *   • Refuses all redirects (redirect target is unvalidated)
 */
export async function pinnedFetch(opts: {
  url: string;
  resolvedIp: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
}): Promise<{ statusCode: number; body: string }> {
  const parsed = new URL(opts.url);
  const isHttps = parsed.protocol === 'https:';
  const port = parsed.port ? parseInt(parsed.port, 10) : (isHttps ? 443 : 80);
  const transport = isHttps ? https : http;
  const timeoutMs = opts.timeoutMs ?? 10_000;

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => req.destroy(new Error('Webhook delivery timeout')), timeoutMs);

    const req = transport.request(
      {
        hostname: opts.resolvedIp,           // connect to pre-validated IP — never re-resolves
        port,
        path: parsed.pathname + parsed.search,
        method: opts.method ?? 'POST',
        headers: {
          ...opts.headers,
          Host: parsed.hostname,             // virtual-host / SNI hostname
        },
        ...(isHttps ? { servername: parsed.hostname } : {}), // TLS SNI
      },
      (res) => {
        clearTimeout(timer);

        // Refuse redirects — following them would bypass the SSRF guard
        if (res.statusCode && [301, 302, 303, 307, 308].includes(res.statusCode)) {
          req.destroy();
          reject(new Error(`Webhook URL redirected to ${res.headers.location} — not followed (SSRF guard)`));
          return;
        }

        let data = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => { data += chunk; });
        res.on('end', () => resolve({ statusCode: res.statusCode ?? 0, body: data.substring(0, 500) }));
        res.on('error', reject);
      },
    );

    req.on('error', (err) => { clearTimeout(timer); reject(err); });
    if (opts.body) req.write(opts.body);
    req.end();
  });
}
