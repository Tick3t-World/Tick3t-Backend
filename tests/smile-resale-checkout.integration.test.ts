import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import prisma from '../src/lib/prisma';
import { cancelListing, createListing } from '../src/services/marketplace.service';
import { beginSmileResaleCheckout, listSmileResaleCheckouts, refreshSmileResaleCheckout } from '../src/services/smile-resale-checkout.service';
import { smileSandboxReturnUrls } from '../src/services/smile-ticket-checkout.service';
import { transferTicket } from '../src/services/ticket.service';
import type { SmilePayGateway } from '../src/lib/smilepay';

test('sandbox resale holds a single listing and rotates admission only after payment', async () => {
  const suffix = randomUUID();
  const [seller, buyer, other] = await Promise.all(['seller', 'buyer', 'other'].map(name => prisma.user.create({
    data: {
      email: `${name}-${suffix}@example.test`, emailVerifiedAt: new Date(),
      ...(name === 'seller' && { organizerProfile: { create: { businessName: 'Seller test' } } }),
    },
  })));
  const event = await prisma.event.create({
    data: {
      organizerId: seller.id, eventCode: suffix.slice(0, 6), title: 'Resale test',
      startsAt: new Date(Date.now() + 3600000), totalCapacity: 1, status: 'published',
    },
  });
  const tier = await prisma.ticketTier.create({
    data: { eventId: event.id, name: 'General', price: 10, totalSupply: 1, remainingSupply: 0 },
  });
  const ticket = await prisma.ticket.create({
    data: {
      eventId: event.id, ticketTierId: tier.id, ownerId: seller.id, purchaserId: seller.id,
      qrCodeSecret: suffix, purchasePrice: 10, originalPrice: 10,
    },
  });
  const listing = await createListing(seller.id, { ticketId: ticket.id, askingPrice: 12.5 });
  const urls = smileSandboxReturnUrls('https://web.example.test', 'https://api.example.test')!;
  const input = { listingId: listing.id, checkoutKey: randomUUID(), priceMinor: 1250 };
  let state: 'pending' | 'paid' | 'failed' = 'pending';
  let amountMinor = input.priceMinor;
  let hostedRequests = 0;
  const gateway: SmilePayGateway = {
    async initiate(order) {
      hostedRequests++;
      assert.equal(order.amountMinor, input.priceMinor);
      assert.match(order.returnUrl, /^https:\/\/web.example.test\/marketplace\?resaleCheckout=/);
      return 'https://zbnet.zb.co.zw/wallet_sandbox_checkout?test=only';
    },
    async status(reference) {
      return { state, reference, amountMinor, currency: 'USD' };
    },
  };
  try {
    await assert.rejects(beginSmileResaleCheckout(seller.id, input, gateway, urls), /no longer available/);
    await assert.rejects(beginSmileResaleCheckout(buyer.id, { ...input, priceMinor: 1000 }, gateway, urls), /no longer available/);
    const attempts = await Promise.all([
      beginSmileResaleCheckout(buyer.id, input, gateway, urls),
      beginSmileResaleCheckout(buyer.id, input, gateway, urls),
    ]);
    assert.equal(attempts[0].paymentId, attempts[1].paymentId);
    assert.equal(hostedRequests, 1);
    assert.equal((await listSmileResaleCheckouts(buyer.id)).length, 1);
    assert.deepEqual(await listSmileResaleCheckouts(other.id), []);
    await assert.rejects(beginSmileResaleCheckout(other.id, input, gateway, urls), /no longer available/);
    await assert.rejects(cancelListing(listing.id, seller.id), /cannot be cancelled/);
    await assert.rejects(transferTicket(ticket.id, seller.id, other.email), /Cancel your marketplace listing/);

    const check = () => refreshSmileResaleCheckout({ paymentId: attempts[0].paymentId }, gateway);
    assert.equal((await check())?.status, 'pending');
    state = 'failed';
    const failed = await Promise.all([check(), check()]);
    assert.deepEqual(failed.map(row => row?.status), ['failed', 'failed']);
    assert.equal((await prisma.marketplaceListing.findUniqueOrThrow({ where: { id: listing.id } })).status, 'active');
    assert.equal((await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } })).qrCodeSecret, suffix);

    const retry = await beginSmileResaleCheckout(other.id, { ...input, checkoutKey: randomUUID() }, gateway, urls);
    const checkRetry = () => refreshSmileResaleCheckout({ paymentId: retry.paymentId }, gateway);
    state = 'paid';
    amountMinor = 1249;
    await assert.rejects(checkRetry(), /does not match/);
    amountMinor = 1250;
    const completed = await Promise.all([checkRetry(), checkRetry()]);
    assert.deepEqual(completed.map(row => row?.status), ['completed', 'completed']);
    assert.deepEqual(completed[0]?.tickets, [ticket.id]);
    assert.equal(await prisma.ticketTransfer.count({ where: { ticketId: ticket.id, transferType: 'sale' } }), 1);
    const transferred = await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
    assert.equal(transferred.ownerId, other.id);
    assert.notEqual(transferred.qrCodeSecret, suffix);
    assert.equal((await prisma.payment.findUniqueOrThrow({ where: { id: retry.paymentId } })).recipientAmount, null);

    const relisted = await createListing(other.id, { ticketId: ticket.id, askingPrice: 12.5 });
    const disputed = await beginSmileResaleCheckout(buyer.id, {
      ...input, listingId: relisted.id, checkoutKey: randomUUID(),
    }, gateway, urls);
    await prisma.ticket.update({ where: { id: ticket.id }, data: { status: 'used' } });
    const reviewed = await refreshSmileResaleCheckout({ paymentId: disputed.paymentId }, gateway);
    assert.equal(reviewed?.status, 'reconciliation_required');
    assert.equal((await listSmileResaleCheckouts(buyer.id)).at(0)?.status, 'reconciliation_required');
    assert.equal((await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } })).ownerId, other.id);
  } finally {
    await prisma.smileResaleCheckout.deleteMany({ where: { listingId: listing.id } });
    await prisma.payment.deleteMany({ where: { eventId: event.id } });
    await prisma.marketplaceListing.delete({ where: { id: listing.id } });
    await prisma.ticketTransfer.deleteMany({ where: { ticketId: ticket.id } });
    await prisma.ticket.delete({ where: { id: ticket.id } });
    await prisma.event.delete({ where: { id: event.id } });
    await prisma.user.deleteMany({ where: { id: { in: [seller.id, buyer.id, other.id] } } });
    await prisma.$disconnect();
  }
});
