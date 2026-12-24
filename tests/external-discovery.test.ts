import test from 'node:test';
import assert from 'node:assert/strict';
import { createDiscovery, normalizeExternalEvents } from '../src/services/external-discovery';

const place = { id: 'harare-zw', city: 'Harare', country: 'Zimbabwe' };
const now = Date.parse('2026-12-24T12:00:00Z');
const future = { event_id: '123', eventname: 'Synthetic event fixture', event_url: 'https://allevents.in/harare/example/123?utm_source=ae_api', start_at: '2027-01-01T18:00:00+02:00', display: { short: '1 Jan' }, venue: { name: 'Fixture venue', city: 'Harare', country: 'Zimbabwe' }, is_online: false };
const env = { AE_DISCOVERY_ENABLED: 'true', AE_API_KEY: 'test-only', AE_DISCOVERY_PLACES: JSON.stringify([place]) };

test('disabled or invalid configuration cannot make provider requests', () => {
  assert.deepEqual(createDiscovery({}).places, []);
  assert.deepEqual(createDiscovery({ ...env, AE_DISCOVERY_ENABLED: 'false' }).places, []);
  assert.deepEqual(createDiscovery({ ...env, AE_DISCOVERY_PLACES: 'invalid' }).places, []);
});
test('external records reject past, wrong-country, online, unsafe links and duplicates', () => {
  const rows = normalizeExternalEvents([future, future, { ...future, event_id: '124', event_url: 'https://allevents.in.example.com/124' }, { ...future, event_id: '125', start_at: '2020-01-01T00:00:00Z' }, { ...future, event_id: '126', venue: { ...future.venue, country: 'Other' } }, { ...future, event_id: '127', is_online: true }], place, now);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, 'allevents:123');
  assert.equal(rows[0].url, future.event_url);
  assert.equal('available' in rows[0], false);
});
test('requests coalesce, cache and use the server-side key', async () => {
  let calls = 0;
  const mock: typeof fetch = async (url, init) => {
    calls++;
    assert.ok(String(url).startsWith('https://developer.allevents.in/v1/events/list_es?'));
    assert.equal(new Headers(init?.headers).get('X-API-Key'), 'test-only');
    return Response.json({ error: 0, data: [future] });
  };
  const service = createDiscovery(env, mock, () => now);
  const [first, second] = await Promise.all([service.get(place), service.get(place)]);
  assert.deepEqual(first, second);
  assert.equal(first.events.length, 1);
  await service.get(place);
  assert.equal(calls, 1);
});
test('provider failures do not become imaginary events or trigger rapid retries', async () => {
  let calls = 0;
  const mock: typeof fetch = async () => { calls++; return Response.json({ error: 1, message: 'This city is not in your coverage.' }); };
  const service = createDiscovery(env, mock, () => now);
  assert.deepEqual(await service.get(place), { status: 'unavailable', events: [] });
  await service.get(place);
  assert.equal(calls, 1);
});
