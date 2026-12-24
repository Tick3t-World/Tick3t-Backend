import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { buildApp } from '../src/app';
import prisma from '../src/lib/prisma';
import { signAccessToken } from '../src/services/auth.service';

test('ticket listing and transfer preserve a single valid admission credential', async () => {
  const suffix = randomUUID();
  const [owner, recipient] = await Promise.all([
    prisma.user.create({
      data: {
        email: `owner-${suffix}@example.test`,
        organizerProfile: { create: { businessName: 'Transfer test organizer' } },
      },
    }),
    prisma.user.create({ data: { email: `recipient-${suffix}@example.test` } }),
  ]);
  const event = await prisma.event.create({
    data: {
      organizerId: owner.id,
      title: 'Transfer regression',
      startsAt: new Date(Date.now() + 60_000),
      totalCapacity: 1,
      eventCode: suffix.slice(0, 6).toUpperCase(),
      status: 'published',
    },
  });
  const tier = await prisma.ticketTier.create({
    data: { eventId: event.id, name: 'General', price: 10, totalSupply: 1, remainingSupply: 0 },
  });
  const ticket = await prisma.ticket.create({
    data: {
      eventId: event.id, ticketTierId: tier.id, ownerId: owner.id, purchaserId: owner.id,
      qrCodeSecret: suffix, seatInfo: 'A1', purchasePrice: 10, originalPrice: 10,
    },
  });
  const app = await buildApp();
  const headers = { authorization: 'Bearer ' + signAccessToken({ sub: owner.id, email: owner.email, role: 'user' }) };
  const transfer = () => app.inject({
    method: 'POST', url: `/tickets/${ticket.id}/transfer`, headers, payload: { toEmail: recipient.email },
  });
  try {
    const list = () => app.inject({
      method: 'POST', url: '/marketplace/listings', headers, payload: { ticketId: ticket.id, askingPrice: 12 },
    });
    await prisma.event.update({ where: { id: event.id }, data: { settings: { transferCooldownHours: 1 } } });
    assert.equal((await transfer()).statusCode, 409);
    assert.equal((await list()).statusCode, 409);
    const organizerHeaders = { authorization: 'Bearer ' + signAccessToken({ sub: owner.id, email: owner.email, role: 'organizer' }) };
    const change = (settings: object) => app.inject({ method: 'PUT', url: '/events/' + event.id, headers: organizerHeaders, payload: { settings } });
    assert.equal((await change({ transferCooldownHours: -1 })).statusCode, 400);
    assert.equal((await change({ transferCooldownHours: 2 })).statusCode, 409);
    assert.equal((await change({ purchaseLimitPerAccount: 2 })).statusCode, 200);
    const lockedVault = await app.inject({ url: '/tickets/vault', headers });
    assert.equal(lockedVault.json().tickets[0].transferUnlockAt, new Date(ticket.createdAt.getTime() + 3600000).toISOString());
    await prisma.ticket.update({ where: { id: ticket.id }, data: { createdAt: new Date(Date.now() - 7200000) } });
    const listing = await list();
    assert.equal(listing.statusCode, 201, listing.body);
    assert.equal((await list()).statusCode, 409);
    assert.equal((await transfer()).statusCode, 409);
    const cancel = await app.inject({ method: 'DELETE', url: '/marketplace/' + listing.json().id, headers });
    assert.equal(cancel.statusCode, 204, cancel.body);
    const attempts = await Promise.all([transfer(), transfer()]);
    assert.deepEqual(attempts.map(result => result.statusCode).sort(), [200, 400]);
    const valid = await prisma.ticket.findMany({ where: { eventId: event.id, status: 'valid' } });
    assert.equal(valid.length, 1);
    assert.equal(valid[0].ownerId, recipient.id);
    assert.equal(valid[0].seatInfo, 'A1');
    const recipientToken = signAccessToken({ sub: recipient.id, email: recipient.email, role: 'user' });
    const immediate = await app.inject({ method: 'POST', url: '/tickets/' + valid[0].id + '/transfer',
      headers: { authorization: 'Bearer ' + recipientToken }, payload: { toEmail: owner.email } });
    assert.equal(immediate.statusCode, 409);
    assert.notEqual(valid[0].qrCodeSecret, ticket.qrCodeSecret);
    assert.equal((await app.inject({ url: `/tickets/${ticket.id}/qr`, headers })).statusCode, 400);
    const purchaseStatus = await app.inject({ url: '/events/' + event.id + '/purchase-status', headers });
    assert.equal(purchaseStatus.json().purchasedQuantity, 1);
    const vault = await app.inject({ url: '/tickets/vault', headers });
    assert.equal(vault.statusCode, 200, vault.body);
    assert.deepEqual(vault.json().tickets, []);
  } finally {
    await app.close();
    await prisma.ticketTransfer.deleteMany({ where: { ticketId: ticket.id } });
    await prisma.marketplaceListing.deleteMany({ where: { ticketId: ticket.id } });
    await prisma.ticket.deleteMany({ where: { eventId: event.id } });
    await prisma.event.delete({ where: { id: event.id } });
    await prisma.user.deleteMany({ where: { id: { in: [owner.id, recipient.id] } } });
    await prisma.$disconnect();
  }
});
