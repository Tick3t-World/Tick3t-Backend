import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { buildApp } from '../src/app';
import prisma from '../src/lib/prisma';
import { signAccessToken } from '../src/services/auth.service';

test('Party Animals shares attendance only with connected friends who received explicit access', async () => {
  const suffix = randomUUID();
  const [alice, bob, outsider] = await Promise.all(
    ['Alice', 'Bob', 'Outsider'].map(displayName => prisma.user.create({
      data: {
        email: `${displayName}-${suffix}@example.test`,
        profile: { create: { displayName } },
        ...(displayName === 'Alice' ? { organizerProfile: { create: { businessName: 'Test organizer' } } } : {}),
      },
    })),
  );
  const event = await prisma.event.create({
    data: {
      organizerId: alice.id, title: 'Private plans test', eventCode: suffix.slice(0, 6),
      startsAt: new Date(Date.now() + 60 * 60 * 1000), totalCapacity: 1, status: 'published',
    },
  });
  const tier = await prisma.ticketTier.create({
    data: { eventId: event.id, name: 'General', price: 0, totalSupply: 1, remainingSupply: 0 },
  });
  const ticket = await prisma.ticket.create({
    data: {
      eventId: event.id, ticketTierId: tier.id, ownerId: alice.id, purchaserId: alice.id,
      qrCodeSecret: suffix, purchasePrice: 0, originalPrice: 0,
    },
  });

  const app = await buildApp();
  const base = '/users/me/party-animals';
  const auth = (user: typeof alice) => ({
    authorization: 'Bearer ' + signAccessToken({ sub: user.id, email: user.email, role: 'user' }),
  });
  const list = (user: typeof alice) => app.inject({ url: base, headers: auth(user) });
  const changeShare = (method: 'PUT' | 'DELETE', user: typeof alice) => app.inject({
    method, headers: auth(user), url: base + '/events/' + event.id,
  });

  try {
    assert.equal((await app.inject({ url: base })).statusCode, 401);
    assert.equal((await changeShare('PUT', outsider)).statusCode, 404);
    const invitation = await app.inject({ method: 'POST', url: base + '/invites', headers: auth(alice) });
    assert.equal(invitation.statusCode, 201, invitation.body);
    const { code } = invitation.json();
    const accept = (user: typeof alice) => app.inject({
      method: 'POST', url: base + '/accept', headers: auth(user), payload: { code },
    });
    assert.equal((await accept(alice)).statusCode, 400);
    const [first, duplicate] = await Promise.all([accept(bob), accept(bob)]);
    assert.deepEqual([first.statusCode, duplicate.statusCode].sort(), [204, 404]);
    assert.equal((await accept(outsider)).statusCode, 404);

    const before = await list(bob);
    assert.equal(before.statusCode, 200, before.body);
    assert.equal(before.headers['cache-control'], 'private, no-store');
    assert.deepEqual(before.json().friends, [{ id: alice.id, name: 'Alice', events: [] }]);

    assert.equal((await changeShare('PUT', alice)).statusCode, 204);
    assert.equal((await list(bob)).json().friends[0].events[0].id, event.id);
    assert.deepEqual((await list(outsider)).json().friends, []);
    assert.equal((await changeShare('DELETE', alice)).statusCode, 204);
    assert.deepEqual((await list(bob)).json().friends[0].events, []);

    assert.equal((await changeShare('PUT', alice)).statusCode, 204);
    await prisma.ticket.update({ where: { id: ticket.id }, data: { ownerId: outsider.id } });
    assert.deepEqual((await list(bob)).json().friends[0].events, []);

    const removed = await app.inject({ method: 'DELETE', url: base + '/friends/' + alice.id, headers: auth(bob) });
    assert.equal(removed.statusCode, 204, removed.body);
    assert.deepEqual((await list(alice)).json().friends, []);
  } finally {
    await app.close();
    await prisma.ticket.delete({ where: { id: ticket.id } });
    await prisma.ticketTier.delete({ where: { id: tier.id } });
    await prisma.event.delete({ where: { id: event.id } });
    await prisma.user.deleteMany({ where: { id: { in: [alice.id, bob.id, outsider.id] } } });
    await prisma.$disconnect();
  }
});
