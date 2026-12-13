import { config } from '../src/config';
import { crc32, deflateSync } from 'node:zlib';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { buildApp } from '../src/app';
import prisma from '../src/lib/prisma';
import { signAccessToken } from '../src/services/auth.service';

function sandboxOptions(t: import('node:test').TestContext, enabled: boolean) {
  const previous = { frontendUrl: config.frontendUrl, apiBaseUrl: config.apiBaseUrl };
  const values = {
    SMILEPAY_SANDBOX_ENABLED: String(enabled), SMILEPAY_API_KEY: 'test-only', SMILEPAY_API_SECRET: 'test-only',
  };
  for (const [key, value] of Object.entries(values)) {
    const old = process.env[key];
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
    process.env[key] = value;
  }
  t.after(() => { Object.assign(config, previous); });
  Object.assign(config, { frontendUrl: 'https://web.example.test', apiBaseUrl: 'https://api.example.test' });
}

test('central event publishing, preferences, waitlist and free checkout share persisted state', async t => {
  sandboxOptions(t, true);
  const suffix = randomUUID();
  const [organizer, attendee] = await Promise.all([
    prisma.user.create({ data: { email: `organizer-${suffix}@example.test`, organizerProfile: { create: { businessName: 'Test venue' } } } }),
    prisma.user.create({ data: { email: `attendee-${suffix}@example.test` } }),
  ]);
  const app = await buildApp();
  const organizerHeaders = { authorization: 'Bearer ' + signAccessToken({ sub: organizer.id, email: organizer.email, role: 'organizer' }) };
  const attendeeHeaders = { authorization: 'Bearer ' + signAccessToken({ sub: attendee.id, email: attendee.email, role: 'user' }) };
  let eventId: string | undefined;

  try {
    const follow = await app.inject({ method: 'PUT', url: `/users/me/following/${organizer.id}`, headers: attendeeHeaders });
    assert.equal(follow.statusCode, 204, follow.body);
    const draft = {
      currentStep: 2, eventData: { title: 'My saved draft' }, ticketDesign: {},
      generationConfig: {}, ticketFeatures: {}, pricingData: {},
    };
    const artwork = (headers: typeof organizerHeaders) => app.inject({
      method: 'POST', url: '/organizers/me/event-artwork',
      headers: { ...headers, 'content-type': 'multipart/form-data; boundary=upload' },
      payload: '--upload\r\nContent-Disposition: form-data; name="file"; filename="art.png"\r\nContent-Type: image/png\r\n\r\ninvalid\r\n--upload--\r\n',
    });
    assert.equal((await artwork(attendeeHeaders)).statusCode, 403);
    assert.equal((await artwork(organizerHeaders)).statusCode, 400);
    const draftUrl = '/organizers/me/event-draft';
    const savedDraft = await app.inject({ method: 'PUT', url: draftUrl, headers: organizerHeaders, payload: draft });
    assert.equal(savedDraft.statusCode, 204, savedDraft.body);
    const ownDraft = await app.inject({ url: draftUrl, headers: organizerHeaders });
    assert.deepEqual(ownDraft.json(), { draft });
    assert.equal((await app.inject({ url: draftUrl, headers: attendeeHeaders })).statusCode, 403);

    const chunk = (type: string, data: Buffer) => {
      const bytes = Buffer.alloc(data.length + 12);
      bytes.writeUInt32BE(data.length);
      bytes.write(type, 4);
      data.copy(bytes, 8);
      bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
      return bytes;
    };
    const png = Buffer.concat([
      Buffer.from('89504e470d0a1a0a', 'hex'),
      chunk('IHDR', Buffer.from('00000460000001e00806000000', 'hex')),
      chunk('IDAT', deflateSync(Buffer.alloc(480 * (1120 * 4 + 1)))),
      chunk('IEND', Buffer.alloc(0)),
    ]);
    const design = { templateId: 'concert', layers: [{ type: 'text', content: 'Opening night' }] };
    const invalid = await app.inject({
      method: 'POST', url: '/events/publish', headers: organizerHeaders,
      payload: {
        title: 'Invalid design', startsAt: new Date(Date.now() + 3600000).toISOString(),
        totalCapacity: 1, tiers: [{ name: 'Free', price: 0, totalSupply: 1 }],
        ticketDesign: { design, artwork: 'data:image/png;base64,' + png.subarray(0, -1).toString('base64') },
      },
    });
    assert.equal(invalid.statusCode, 400);
    assert.deepEqual((await app.inject({ url: draftUrl, headers: organizerHeaders })).json(), { draft });
    const published = await app.inject({
      method: 'POST', url: '/events/publish', headers: organizerHeaders,
      payload: {
        ticketDesign: { design, artwork: 'data:image/png;base64,' + png.toString('base64') },
        title: `Concert ${suffix}`, startsAt: new Date(Date.now() + 3_600_000).toISOString(),
        totalCapacity: 3, settings: { purchaseLimitPerAccount: 1 },
        tiers: [{ name: 'Free', price: 0, totalSupply: 2 }, { name: 'Paid', price: 10, totalSupply: 1 }],
      },
    });
    assert.equal(published.statusCode, 201, published.body);
    const event = published.json();
    eventId = event.id;
    assert.equal(event.featured, false);
    const setFeatured = (headers: typeof organizerHeaders, featured: boolean) => app.inject({
      method: 'PUT', url: '/admin/events/' + event.id + '/featured', headers, payload: { featured },
    });
    assert.equal((await setFeatured(organizerHeaders, true)).statusCode, 403);
    const admin = await prisma.user.create({ data: { email: randomUUID() + '@example.test', role: { create: { role: 'admin' } } } });
    try {
      const headers = { authorization: 'Bearer ' + signAccessToken({ sub: admin.id, email: admin.email, role: 'admin' }) };
      assert.equal((await setFeatured(headers, true)).statusCode, 200);
      const listing = await app.inject({ url: '/events?search=' + suffix });
      assert.equal(listing.json().events[0].featured, true);
      assert.equal((await setFeatured(headers, false)).statusCode, 200);
      await prisma.userRole.update({ where: { userId: admin.id }, data: { role: 'user' } });
      assert.equal((await setFeatured(headers, true)).statusCode, 403);
    } finally {
      await prisma.user.delete({ where: { id: admin.id } });
    }
    const counts = await app.inject({ url: '/events/upcoming-counts' });
    assert.equal(counts.statusCode, 200, counts.body);
    assert.ok(counts.json().events >= counts.json().organizers && counts.json().organizers >= 1, counts.body);
    const finishedDraft = await app.inject({ url: draftUrl, headers: organizerHeaders });
    assert.deepEqual(finishedDraft.json(), { draft: null });
    const [freeTier, paidTier] = event.tiers;
    assert.equal(event.available, 3);

    const catalogue = await app.inject({ url: `/events?search=${suffix}` });
    assert.equal(catalogue.json().events[0].available, 3);
    const save = await app.inject({ method: 'PUT', url: `/users/me/saved-events/${event.id}`, headers: attendeeHeaders });
    assert.equal(save.statusCode, 204, save.body);
    const saved = await app.inject({ url: '/users/me/saved-events', headers: attendeeHeaders });
    assert.deepEqual(saved.json(), [event.id]);
    const inbox = await app.inject({ url: '/users/me/notifications', headers: attendeeHeaders });
    assert.equal(inbox.json().notifications[0].type, 'event_published');

    const waitlistPath = `/events/${event.id}/waitlist/member`;
    const joined = await app.inject({ method: 'POST', url: waitlistPath, headers: attendeeHeaders, payload: {} });
    assert.equal(joined.statusCode, 201, joined.body);
    const waiting = await app.inject({ url: '/events/waitlist', headers: attendeeHeaders });
    assert.equal(waiting.json()[0].eventId, event.id);
    const left = await app.inject({ method: 'DELETE', url: waitlistPath, headers: attendeeHeaders });
    assert.equal(left.statusCode, 204, left.body);

    const claim = (id: string, checkoutKey: string) => app.inject({
      method: 'POST', url: `/events/${event.id}/claim`, headers: attendeeHeaders,
      payload: { ticketTierId: id, quantity: 1, checkoutKey },
    });
    const checkoutKey = randomUUID();
    const claims = await Promise.all([claim(freeTier.id, checkoutKey), claim(freeTier.id, checkoutKey)]);
    for (const result of claims) assert.equal(result.statusCode, 201, result.body);
    assert.deepEqual(claims[0].json(), claims[1].json());
    assert.equal((await claim(freeTier.id, randomUUID())).statusCode, 409);
    assert.equal((await claim(paidTier.id, randomUUID())).statusCode, 409);
    const [ticketId] = claims[0].json().tickets;
    const vault = await app.inject({ url: '/tickets/vault', headers: attendeeHeaders });
    const ticket = vault.json().tickets.find((item: any) => item.id === ticketId);
    assert.equal(ticket.organizerName, 'Test venue');
    assert.equal(ticket.ticketArtworkPath, '/events/' + event.id + '/ticket-artwork.png');
    assert.ok(!vault.body.includes('Opening night') && !published.body.includes('Opening night'));
    const art = await app.inject({ url: ticket.ticketArtworkPath });
    assert.equal(art.headers['content-type'], 'image/png');
    assert.deepEqual(art.rawPayload, png);
    const url = '/organizers/me/events/' + event.id + '/ticket-design';
    assert.deepEqual((await app.inject({ url, headers: organizerHeaders })).json(), { design });
    assert.equal((await app.inject({ url, headers: attendeeHeaders })).statusCode, 403);
    const metadata = await app.inject({ url: `/ton/metadata/${ticketId}` });
    assert.equal(metadata.statusCode, 200, metadata.body);
    assert.equal('image' in metadata.json(), false);
    assert.deepEqual(metadata.json().attributes.map((attr: { trait_type: string }) => attr.trait_type), ['Event', 'Tier', 'Date']);
    const qr = await app.inject({ url: `/tickets/${ticketId}/qr`, headers: attendeeHeaders });
    assert.equal(qr.statusCode, 200, qr.body);
    assert.match(qr.json().dataUrl, /^data:image\/png;base64,/);
    assert.equal((await app.inject({ url: `/tickets/${ticketId}/qr`, headers: organizerHeaders })).statusCode, 403);
    const status = await app.inject({ url: `/events/${event.id}/purchase-status`, headers: attendeeHeaders });
    assert.deepEqual(status.json(), { purchasedQuantity: 1, available: 2 });
  } finally {
    await app.close();
    if (eventId) {
      await prisma.payment.deleteMany({ where: { eventId } });
      await prisma.ticket.deleteMany({ where: { eventId } });
      await prisma.event.delete({ where: { id: eventId } });
    }
    await prisma.user.deleteMany({ where: { id: { in: [organizer.id, attendee.id] } } });
    await prisma.$disconnect();
  }
});

test('organizer interest is private, reversible and independent of the application', async () => {
  const app = await buildApp();
  const user = await prisma.user.create({ data: { email: randomUUID() + '@example.test' } });
  const headers = { authorization: 'Bearer ' + signAccessToken({ sub: user.id, email: user.email, role: 'user' }) };
  const url = '/organizers/me/pro-interest';
  const set = (interested: boolean) => app.inject({ method: 'PUT', url, headers, payload: { interested } });
  const apply = (businessName: string) => app.inject({ method: 'POST', url: '/organizers/apply', headers, payload: { businessName } });
  try {
    assert.equal((await app.inject({ url })).statusCode, 401);
    assert.deepEqual((await app.inject({ url, headers })).json(), { interested: false });
    for (const response of await Promise.all([set(true), set(true)])) assert.equal(response.statusCode, 200);
    assert.deepEqual((await app.inject({ url, headers })).json(), { interested: true });
    assert.equal(await prisma.userRole.count({ where: { userId: user.id } }), 0);
    assert.equal((await apply('   ')).statusCode, 400);
    assert.equal((await apply('  Test Events  ')).statusCode, 202);
    const profile = await prisma.organizerProfile.findUniqueOrThrow({ where: { id: user.id } });
    assert.equal(profile.businessName, 'Test Events');
    assert.equal(profile.verificationStatus, 'pending');
    assert.equal((await set(false)).statusCode, 200);
    assert.deepEqual((await app.inject({ url, headers })).json(), { interested: false });
  } finally {
    await app.close();
    await prisma.user.delete({ where: { id: user.id } });
  }
});

test('publishing validates tier pricing and expires early inventory consistently across reads and claims', async t => {
  sandboxOptions(t, true);
  const app = await buildApp();
  const suffix = randomUUID();
  const owner = await prisma.user.create({ data: { email: suffix + '@example.test', organizerProfile: { create: {} } } });
  const headers = { authorization: 'Bearer ' + signAccessToken({ sub: owner.id, email: owner.email, role: 'organizer' }) };
  const deadline = new Date(Date.now() + 3600000).toISOString();
  const publish = (early: Record<string, unknown>) => app.inject({
    method: 'POST', url: '/events/publish', headers, payload: {
      title: 'Sale ' + suffix, startsAt: new Date(Date.now() + 7200000).toISOString(), totalCapacity: 5,
      tiers: [{ name: 'Standard', price: 12.25, totalSupply: 3 },
        { name: 'Early', tierType: 'early_bird', price: 0, totalSupply: 2, saleEndsAt: deadline, ...early }],
    },
  });
  try {
    for (const invalid of [{ currency: 'GBP' }, { price: 1.001 }, { saleEndsAt: new Date(0).toISOString() },
      { saleEndsAt: new Date(Date.now() + 10800000).toISOString() }]) {
      assert.equal((await publish(invalid)).statusCode, 400);
    }
    const result = await publish({ perks: ['Entry'] });
    assert.equal(result.statusCode, 201, result.body);
    const event = result.json();
    assert.equal(event.available, 5);
    assert.equal(event.tiers[0].saleEndsAt, deadline);
    assert.deepEqual(event.tiers[0].perks, ['Entry']);
    const ticketTierId = event.tiers[0].id;
    await prisma.ticketTier.update({ where: { id: ticketTierId }, data: { saleEndsAt: new Date(0) } });
    const url = '/events/' + event.id;
    const details = (await app.inject({ url })).json();
    assert.equal(details.available, 3);
    assert.equal(details.price, 12.25);
    assert.equal(details.ticketTiers.length, 1);
    assert.equal((await app.inject({ url: url + '/purchase-status', headers })).json().available, 3);
    const claim = await app.inject({ url: url + '/claim', method: 'POST', headers,
      payload: { ticketTierId, quantity: 1, checkoutKey: randomUUID() } });
    assert.equal(claim.statusCode, 409, claim.body);
  } finally {
    await app.close();
    await prisma.event.deleteMany({ where: { organizerId: owner.id } });
    await prisma.user.delete({ where: { id: owner.id } });
  }
});

test('personal pending payouts exclude settled, failed, foreign currency and other accounts', async () => {
  const users = await Promise.all([0, 1].map(() => prisma.user.create({ data: { email: randomUUID() + '@example.test' } })));
  const [user, other] = users;
  const app = await buildApp();
  const headers = { authorization: 'Bearer ' + signAccessToken({ sub: user.id, email: user.email, role: 'user' }) };
  try {
    for (const payload of [{ amount: 0.001, notes: 'Bank details' }, { amount: 1, notes: '   ' }]) {
      const rejected = await app.inject({
        method: 'POST', url: '/account/payouts', headers, payload: { ...payload, requestKey: '0'.repeat(64), method: 'bank_transfer' },
      });
      assert.equal(rejected.statusCode, 400);
      assert.match(rejected.body, /notes|amount|details|multiple|validation/i);
    }
    const base = { recipientId: user.id, recipientType: 'seller', method: 'bank_transfer' } as const;
    await prisma.payout.createMany({ data: [
      { ...base, status: 'pending', amount: 1.10 },
      { ...base, status: 'processing', amount: 2.20 },
      { ...base, status: 'completed', amount: 3.30 },
      { ...base, status: 'failed', amount: 4 },
      { ...base, status: 'pending', amount: 5, currency: 'EUR' },
      { ...base, status: 'pending', amount: 6, recipientId: other.id },
    ] });
    const result = await app.inject({ url: '/account/balance', headers });
    assert.equal(result.statusCode, 200);
    const { requestKey, ...ledger } = result.json();
    assert.match(requestKey, /^[a-f0-9]{64}$/);
    assert.deepEqual(ledger, { earned: 0, pending: 3.3, reserved: 6.6, available: 0, currency: 'USD' });
  } finally {
    const ids = users.map(u => u.id);
    await prisma.payout.deleteMany({ where: { recipientId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await app.close();
  }
});

test('unavailable checkout blocks paid publication and live tier changes but allows drafts and free tickets', async t => {
  sandboxOptions(t, false);
  const app = await buildApp();
  const owner = await prisma.user.create({ data: { email: randomUUID() + '@example.test', organizerProfile: { create: {} } } });
  const headers = { authorization: 'Bearer ' + signAccessToken({ sub: owner.id, email: owner.email, role: 'organizer' }) };
  const event = { title: 'Draft pricing', startsAt: new Date(Date.now() + 3600000).toISOString(), totalCapacity: 1 };
  const tier = { name: 'General', price: 10, totalSupply: 1 };
  try {
    const options = await app.inject({ url: '/payments/ticket-options' });
    assert.equal(options.json().hosted, null);
    const publish = (price: number) => app.inject({ method: 'POST', url: '/events/publish', headers,
      payload: { ...event, tiers: [{ ...tier, price }] } });
    assert.equal((await publish(10)).statusCode, 409);
    assert.equal(await prisma.event.count({ where: { organizerId: owner.id } }), 0);
    assert.equal((await publish(0)).statusCode, 201);
    const draft = await app.inject({ method: 'POST', url: '/events', headers, payload: event });
    assert.equal(draft.statusCode, 201, draft.body);
    const base = '/events/' + draft.json().id;
    const add = () => app.inject({ method: 'POST', url: base + '/tiers', headers, payload: tier });
    const created = await add();
    assert.equal(created.statusCode, 201, created.body);
    const update = (price: number) => app.inject({ method: 'PUT', url: base + '/tiers/' + created.json().id,
      headers, payload: { price } });
    const release = () => app.inject({ method: 'POST', url: base + '/publish', headers });
    assert.equal((await release()).statusCode, 409);
    assert.equal((await update(0)).statusCode, 200);
    assert.equal((await release()).statusCode, 200);
    assert.equal((await update(10)).statusCode, 409);
    assert.equal((await update(0.001)).statusCode, 400);
    assert.equal((await add()).statusCode, 409);
    const remove = await app.inject({ method: 'DELETE', url: base + '/tiers/' + created.json().id, headers });
    assert.equal(remove.statusCode, 409);
    const tiers = await prisma.ticketTier.findMany({ where: { eventId: draft.json().id } });
    assert.deepEqual(tiers.map(row => Number(row.price)), [0]);
  } finally {
    await prisma.event.deleteMany({ where: { organizerId: owner.id } });
    await prisma.user.delete({ where: { id: owner.id } });
    await app.close();
  }
});
