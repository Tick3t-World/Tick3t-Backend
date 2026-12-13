import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { buildApp } from '../src/app';
import { createSmilePaySandbox, type SmilePayGateway } from '../src/lib/smilepay';
import prisma from '../src/lib/prisma';
import { cancelEvent } from '../src/services/event.service';
import { beginSmileTicketCheckout, refreshSmileTicketCheckout, smileSandboxReturnUrls } from '../src/services/smile-ticket-checkout.service';
import { claimFreeTickets } from '../src/services/ticket.service';

test('hosted checkout requires the sandbox gateway, a hold and exact verified payment', async () => {
  const suffix = randomUUID();
  const [organizer, buyer, other] = await Promise.all(
    ['organizer', 'buyer', 'other'].map(name => prisma.user.create({
      data: {
        email: `${name}-${suffix}@example.test`, emailVerifiedAt: new Date(),
        ...(name === 'organizer' ? { organizerProfile: { create: { businessName: 'Test' } } } : {}),
      },
    })),
  );
  const event = await prisma.event.create({
    data: {
      organizerId: organizer.id, title: 'Paid sandbox test', eventCode: suffix.slice(0, 6),
      startsAt: new Date(Date.now() + 60 * 60 * 1000), totalCapacity: 3, status: 'published',
      settings: { purchaseLimitPerAccount: 1 },
    },
  });
  const [tier, freeTier] = await Promise.all([
    prisma.ticketTier.create({ data: { eventId: event.id, name: 'General', price: 10, totalSupply: 2, remainingSupply: 2 } }),
    prisma.ticketTier.create({ data: { eventId: event.id, name: 'Free', price: 0, totalSupply: 1, remainingSupply: 1 } }),
  ]);
  const urls = smileSandboxReturnUrls('https://staging.example.test', 'https://api.example.test')!;
  const request = { eventId: event.id, ticketTierId: tier.id, quantity: 1, checkoutKey: randomUUID() };
  let hostedRequests = 0;
  let responseState: 'pending' | 'paid' | 'failed' = 'pending';
  let amountMinor = 1000;
  const gateway: SmilePayGateway = {
    async initiate() {
      hostedRequests++;
      return 'https://zbnet.zb.co.zw/wallet_sandbox_checkout?test=only';
    },
    async status(reference) {
      return { state: responseState, reference, currency: 'USD', amountMinor };
    },
  };

  try {
    const attempt = () => beginSmileTicketCheckout(buyer.id, request, gateway, urls);
    const [first, replayed] = await Promise.all([attempt(), attempt()]);
    assert.equal(first.paymentId, replayed.paymentId);
    assert.equal(hostedRequests, 1);
    assert.equal((await prisma.ticketTier.findUniqueOrThrow({ where: { id: tier.id } })).remainingSupply, 1);
    assert.equal(await prisma.ticket.count({ where: { eventId: event.id } }), 0);
    await assert.rejects(claimFreeTickets({
      eventId: event.id, ticketTierId: freeTier.id, userId: buyer.id, quantity: 1, checkoutKey: randomUUID(),
    }), /Ticket limit reached/);
    await assert.rejects(cancelEvent(event.id, organizer.id), /Reconcile pending/);

    const criteria = { paymentId: first.paymentId, payment: { userId: buyer.id } };
    assert.equal(await refreshSmileTicketCheckout({ ...criteria, payment: { userId: other.id } }, gateway), null);
    assert.equal((await refreshSmileTicketCheckout(criteria, gateway))?.status, 'pending');
    responseState = 'paid';
    amountMinor = 999;
    await assert.rejects(refreshSmileTicketCheckout(criteria, gateway), /amount or currency/);
    assert.equal(await prisma.ticket.count({ where: { eventId: event.id } }), 0);

    amountMinor = 1000;
    const paid = await Promise.all([refreshSmileTicketCheckout(criteria, gateway), refreshSmileTicketCheckout(criteria, gateway)]);
    assert.deepEqual(paid[0]?.tickets, paid[1]?.tickets);
    assert.equal(paid[0]?.status, 'completed');
    assert.equal(await prisma.ticket.count({ where: { eventId: event.id, ownerId: buyer.id } }), 1);
    assert.equal((await prisma.ticketTier.findUniqueOrThrow({ where: { id: tier.id } })).remainingSupply, 1);

    const uncertain = await beginSmileTicketCheckout(other.id, { ...request, checkoutKey: randomUUID() }, {
      ...gateway, initiate: async () => { throw new Error('Network timeout'); },
    }, urls);
    assert.equal(uncertain.redirectUrl, null);
    assert.equal((await prisma.ticketTier.findUniqueOrThrow({ where: { id: tier.id } })).remainingSupply, 0);
    responseState = 'failed';
    const getFailed = () => refreshSmileTicketCheckout({ paymentId: uncertain.paymentId }, gateway);
    const failed = await Promise.all([getFailed(), getFailed()]);
    assert.deepEqual(failed.map(result => result?.status), ['failed', 'failed']);
    assert.equal((await prisma.ticketTier.findUniqueOrThrow({ where: { id: tier.id } })).remainingSupply, 1);
  } finally {
    await prisma.smileTicketCheckout.deleteMany({ where: { eventId: event.id } });
    await prisma.payment.deleteMany({ where: { eventId: event.id } });
    await prisma.ticket.deleteMany({ where: { eventId: event.id } });
    await prisma.event.delete({ where: { id: event.id } });
    await prisma.user.deleteMany({ where: { id: { in: [organizer.id, buyer.id, other.id] } } });
    await prisma.$disconnect();
  }
});

test('the gateway uses hosted checkout and rejects mismatched authoritative references', async () => {
  const reference = 'T3S-' + 'a'.repeat(32);
  const calls: Array<{ url: string; options?: RequestInit }> = [];
  const responses = [
    { responseCode: '00', paymentUrl: 'https://zbnet.zb.co.zw/wallet_sandbox_checkout?reference=example' },
    { orderReference: reference, status: 'PAID', amount: '12.75', currencyCode: '840' },
    { orderReference: 'a different order', status: 'PAID', amount: '12.75', currencyCode: '840' },
  ];
  const gateway = createSmilePaySandbox('test-key', 'test-secret', async (url, options) => {
    calls.push({ url: String(url), options });
    return Response.json(responses.shift());
  });
  await gateway.initiate({
    reference, amountMinor: 1275, title: 'Test event', description: 'One ticket',
    buyerEmail: 'example@example.test', returnUrl: 'https://staging.example.test/event/1',
    resultUrl: 'https://api.example.test/payments/smilepay/callback',
  });
  assert.equal(new Headers(calls[0].options?.headers).get('x-api-key'), 'test-key');
  assert.equal(new Headers(calls[0].options?.headers).get('x-api-secret'), 'test-secret');
  assert.equal(calls[0].options?.redirect, 'error');
  assert.equal(JSON.parse(String(calls[0].options?.body)).amount, 12.75);
  assert.deepEqual(await gateway.status(reference), { reference, state: 'paid', amountMinor: 1275, currency: 'USD' });
  assert.ok(calls[1].url.endsWith('/payments/transaction/' + reference + '/status/check'));
  await assert.rejects(gateway.status(reference), /could not confirm/);
});

test('the sandbox is unavailable on the default deployment without credentials', async () => {
  const app = await buildApp();
  try {
    const availability = await app.inject({ url: '/payments/smilepay/availability' });
    assert.deepEqual(availability.json(), { sandbox: false });
    const options = await app.inject({ url: '/payments/ticket-options' });
    assert.deepEqual(options.json(), { currencies: ['USD'], free: true, hosted: null });
    const callback = await app.inject({
      method: 'POST', url: '/payments/smilepay/callback',
      payload: { orderReference: 'T3S-' + 'a'.repeat(32), status: 'PAID' },
    });
    assert.equal(callback.statusCode, 404);
  } finally {
    await app.close();
  }
});
