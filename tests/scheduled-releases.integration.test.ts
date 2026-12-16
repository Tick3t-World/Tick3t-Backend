import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app';
import prisma from '../src/lib/prisma';
import { signAccessToken } from '../src/services/auth.service';
import { saleSummary } from '../src/lib/sale-window';

test('opening is inclusive and closing is exclusive', () => {
  const tier = { totalSupply: 10, saleStartsAt: new Date(1000), saleEndsAt: new Date(2000) };
  const summary = (at: number, remainingSupply = 2) =>
    saleSummary([{ ...tier, remainingSupply }], new Date(3000), new Date(at));
  assert.equal(summary(999).nextSaleAt?.getTime(), 1000);
  assert.equal(summary(1000).saleStatus, 'open');
  assert.equal(summary(1999, 0).saleStatus, 'sold_out');
  assert.equal(summary(2000).saleStatus, 'closed');
  assert.equal(summary(999).activeCapacity, 0);
  assert.equal(summary(1000).activeCapacity, 10);
});

test('draft and incremental releases enforce dates, capacity and checkout under competing edits', async () => {
  const app = await buildApp();
  const owner = await prisma.user.create({ data: { email: randomUUID() + '@example.test', organizerProfile: { create: {} } } });
  const headers = { authorization: 'Bearer ' + signAccessToken({ sub: owner.id, email: owner.email, role: 'organizer' }) };
  const after = (hours: number) => new Date(Date.now() + hours * 3600000).toISOString();
  const event = { title: 'Release test', startsAt: after(5), totalCapacity: 2, settings: { purchaseLimitPerAccount: 2 } };
  const tier = { name: 'First release', totalSupply: 2, saleStartsAt: after(1), saleEndsAt: after(3), price: 0 };
  try {
    const draft = await app.inject({ method: 'POST', url: '/events', headers, payload: event });
    const id = draft.json().id;
    const url = '/events/' + id;
    const add = (payload: object) => app.inject({ method: 'POST', url: url + '/tiers', headers, payload });
    const put = (path: string, payload: object) => app.inject({ method: 'PUT', url: url + path, headers, payload });
    assert.equal((await add({ ...tier, saleEndsAt: after(6) })).statusCode, 400);
    const results = await Promise.all([add(tier), add(tier)]);
    assert.deepEqual(results.map(response => response.statusCode).sort(), [201, 409]);
    const ticketTierId = results.find(response => response.statusCode === 201)!.json().id;
    const path = '/tiers/' + ticketTierId;
    assert.equal((await put(path, { saleStartsAt: after(4) })).statusCode, 400);
    assert.equal((await put(path, { totalSupply: 3 })).statusCode, 409);
    assert.equal((await put('', { startsAt: after(2) })).statusCode, 400);
    assert.equal((await put('', { totalCapacity: 1 })).statusCode, 409);
    const release = () => app.inject({ url: url + '/publish', method: 'POST', headers });
    await prisma.ticketTier.update({ where: { id: ticketTierId }, data: { saleEndsAt: new Date(0) } });
    assert.equal((await release()).statusCode, 400);
    await put(path, { saleEndsAt: tier.saleEndsAt });
    assert.equal((await release()).statusCode, 200);
    const read = async () => (await app.inject({ url })).json();
    const before = await read();
    const freeMatches = async () => (await app.inject({ url: '/events?priceMax=0&search=Release%20test' }))
      .json().events.some((row: { id: string }) => row.id === id);
    assert.equal(await freeMatches(), false);
    assert.equal(before.saleStatus, 'scheduled');
    assert.equal(before.nextSaleAt, tier.saleStartsAt);
    assert.equal(before.ticketTiers.length, 0);
    assert.equal((await app.inject({ method: 'POST', url: url + '/claim', headers,
      payload: { ticketTierId, quantity: 1, checkoutKey: randomUUID() } })).statusCode, 409);
    assert.equal((await put('', { settings: {} })).statusCode, 200);
    assert.equal((await read()).purchaseLimitPerAccount, 2);
    await put(path, { saleStartsAt: after(-1) });
    assert.equal((await read()).available, 2);
    assert.equal(await freeMatches(), true);
    const payment = { eventId: id, userId: owner.id, paymentMethod: 'bank_transfer' as const,
      status: 'completed' as const, amount: 12.34, recipientId: owner.id };
    await prisma.payment.createMany({ data: [payment, { ...payment, recipientId: null }, { ...payment, status: 'pending' }] });
    for (const endpoint of [url + '/analytics', '/organizers/me/analytics']) {
      const response = await app.inject({ url: endpoint, headers });
      assert.equal(response.json().summary.totalRevenue, 12.34);
    }
  } finally {
    await prisma.payment.deleteMany({ where: { userId: owner.id } });
    await prisma.event.deleteMany({ where: { organizerId: owner.id } });
    await prisma.user.delete({ where: { id: owner.id } });
    await app.close();
  }
});
