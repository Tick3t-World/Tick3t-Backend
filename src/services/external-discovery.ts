import { z } from 'zod';

const Place = z.object({ id: z.string().regex(/^[a-z0-9-]{1,48}$/), city: z.string().min(1).max(100), state: z.string().max(100).optional(), country: z.string().min(1).max(100) });
type Place = z.infer<typeof Place>;
const Places = z.array(Place).max(12).refine(rows => new Set(rows.map(p => p.id)).size === rows.length);
type ExternalEvent = { id: string; title: string; url: string; startsAt: string; when: string; venue: string; city: string; country: string; image: string | null };
type Result = { status: 'ready' | 'unavailable'; events: ExternalEvent[] };
const Row = z.object({ event_id: z.string().regex(/^\d+$/), eventname: z.string().min(1).max(500), event_url: z.string(), start_at: z.string(), display: z.object({ short: z.string().max(150) }), venue: z.object({ name: z.string().nullable(), city: z.string().nullable(), country: z.string().nullable() }), is_online: z.boolean().optional(), thumb_url: z.string().optional() });
function safeUrl(value: string, eventLink = false) {
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
    if (eventLink && u.hostname !== 'allevents.in' && u.hostname !== 'www.allevents.in') return null;
    return u.href;
  } catch { return null; }
}
export function normalizeExternalEvents(input: unknown[], place: Place, now = Date.now()): ExternalEvent[] {
  const seen = new Set<string>();
  const match = (a: string | null, b: string) => a?.trim().toLowerCase() === b.trim().toLowerCase();
  const result: ExternalEvent[] = [];
  for (const item of input.slice(0, 10)) {
    const row = Row.safeParse(item);
    if (!row.success) continue;
    const e = row.data, start = Date.parse(e.start_at), url = safeUrl(e.event_url, true);
    if (!url || !Number.isFinite(start) || start <= now || e.is_online || !match(e.venue.city, place.city) || !match(e.venue.country, place.country) || seen.has(e.event_id)) continue;
    seen.add(e.event_id);
    result.push({ id: 'allevents:' + e.event_id, title: e.eventname, url, startsAt: e.start_at, when: e.display.short, venue: e.venue.name ?? '', city: place.city, country: place.country, image: e.thumb_url ? safeUrl(e.thumb_url) : null });
  }
  return result.sort((a,b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
}
export function createDiscovery(env = process.env, transport: typeof fetch = fetch, clock = Date.now) {
  let places: Place[] = [];
  const key = env.AE_API_KEY;
  if (env.AE_DISCOVERY_ENABLED === 'true' && key) {
    try { places = Places.parse(JSON.parse(env.AE_DISCOVERY_PLACES ?? '[]')); } catch { /* invalid configuration fails closed */ }
  }
  const cache = new Map<string, { expires: number; value: Result }>();
  const pending = new Map<string, Promise<Result>>();
  async function get(place: Place): Promise<Result> {
    const now = clock(), hit = cache.get(place.id);
    if (hit && hit.expires > now) return { ...hit.value, events: hit.value.events.filter(e => Date.parse(e.startsAt) > now) };
    const active = pending.get(place.id);
    if (active) return active;
    const request = (async () => {
      let value: Result = { status: 'unavailable', events: [] };
      let ttl = 8 * 60 * 60 * 1000;
      try {
        const params = new URLSearchParams({ city: place.city, country: place.country, sort: 'date', page: '0', reqRows: '10', ...(place.state ? { state: place.state } : {}) });
        const response = await transport('https://developer.allevents.in/v1/events/list_es?' + params, { headers: { 'X-API-Key': key! }, redirect: 'error', signal: AbortSignal.timeout(8000) });
        if (response.ok) {
          const body: unknown = await response.json();
          const parsed = z.object({ error: z.number(), message: z.string().optional(), data: z.array(z.unknown()).optional() }).safeParse(body);
          if (parsed.success && parsed.data.error === 0 && parsed.data.data) value = { status: 'ready', events: normalizeExternalEvents(parsed.data.data, place, clock()) };
          else if (parsed.success && /^No events found\.?$/i.test(parsed.data.message ?? '')) value = { status: 'ready', events: [] };
        }
        if (value.status === 'unavailable') ttl = Math.max(ttl, Math.min(86400000, (Number(response.headers.get('retry-after')) || 0) * 1000));
      } catch { /* never expose or log provider secrets or payloads */ }
      cache.set(place.id, { expires: clock() + ttl, value });
      return value;
    })();
    pending.set(place.id, request);
    try { return await request; } finally { pending.delete(place.id); }
  }
  return { places, get };
}
