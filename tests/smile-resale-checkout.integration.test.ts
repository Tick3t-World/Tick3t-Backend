import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import prisma from '../src/lib/prisma';
import { listMarketplace, getListing, cancelListing, createListing, initiateOfferPayment, listMyMarketplaceOffers, makeOffer, rejectOffer } from '../src/services/marketplace.service';
import { beginSmileResaleCheckout, listSmileResaleCheckouts, refreshSmileResaleCheckout, respondToSmileResaleOffer } from '../src/services/smile-resale-checkout.service';
import { smileSandboxReturnUrls } from '../src/services/smile-ticket-checkout.service';
import { getUserVault, transferTicket } from '../src/services/ticket.service';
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
      organizerId: seller.id, eventCode: suffix.slice(0, 6), title: 'Resale test ' + suffix, category: 'sports',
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
      assert.equal(order.amountMinor, amountMinor);
      assert.match(order.returnUrl, /^https:\/\/web.example.test\/marketplace\?resaleCheckout=/);
      return 'https://zbnet.zb.co.zw/wallet_sandbox_checkout?test=only';
    },
    async status(reference) {
      return { state, reference, amountMinor, currency: 'USD' };
    },
  };
  try {
    assert.equal((await getListing(listing.id)).sellerVerified, false);
    await prisma.organizerProfile.update({ where: { id: seller.id }, data: { verificationStatus: 'verified' } });
    const catalog = await listMarketplace({ category: 'sports', search: suffix });
    assert.equal(catalog.listings.length, 1);
    assert.equal(catalog.listings[0].sellerVerified, true);
    assert.deepEqual(catalog.listings[0].resaleEstimate, { platformFeeAmount: 0.63, recipientAmount: 11.87 });
    assert.deepEqual((await getListing(listing.id)).resaleEstimate, catalog.listings[0].resaleEstimate);
    assert.equal((await getListing(listing.id)).sellerVerified, true);
    assert.equal((await listMarketplace({ category: 'music', search: suffix })).listings.length, 0);
    const vaultListing = async () => (await getUserVault(seller.id, {})).tickets[0].listing;
    assert.equal((await vaultListing())?.status, 'active');
    const stale = await makeOffer(listing.id, buyer.id, { offerAmount: 10 });
    await prisma.marketplaceListing.update({ where: { id: listing.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await assert.rejects(getListing(listing.id), { statusCode: 404 });
    assert.equal(await vaultListing(), null);
    assert.equal((await listMyMarketplaceOffers(buyer.id)).find(row => row.id === stale.id)?.status, 'expired');
    await assert.rejects(createListing(seller.id, { ticketId: ticket.id, askingPrice: 12.5, expiresAt: new Date(0).toISOString() }), /future/);
    await createListing(seller.id, { ticketId: ticket.id, askingPrice: 12.5 });
    assert.equal((await prisma.marketplaceOffer.findUniqueOrThrow({ where: { id: stale.id } })).status, 'rejected');
    assert.equal((await vaultListing())?.status, 'active');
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
    await prisma.marketplaceListing.update({ where: { id: listing.id }, data: { expiresAt: new Date(0) } });
    assert.equal((await vaultListing())?.status, 'reserved');
    await assert.rejects(createListing(seller.id, { ticketId: ticket.id, askingPrice: 13 }), /reserved/);
    await assert.rejects(cancelListing(listing.id, seller.id), /cannot be cancelled/);
    await assert.rejects(transferTicket(ticket.id, seller.id, other.email), /Cancel your marketplace listing/);

    await prisma.marketplaceListing.update({ where: { id: listing.id }, data: { expiresAt: null } });
    const check = () => refreshSmileResaleCheckout({ paymentId: attempts[0].paymentId }, gateway);
    assert.equal((await check())?.status, 'pending');
    state = 'failed';
    const failed = await Promise.all([check(), check()]);
    assert.deepEqual(failed.map(row => row?.status), ['failed', 'failed']);
    assert.equal((await prisma.marketplaceListing.findUniqueOrThrow({ where: { id: listing.id } })).status, 'active');
    assert.equal((await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } })).qrCodeSecret, suffix);

    const original = await makeOffer(listing.id, other.id, { offerAmount: 8.75 });
    const competing = await makeOffer(listing.id, buyer.id, { offerAmount: 8 });
    await assert.rejects(respondToSmileResaleOffer(original.id, buyer.id, 'accept'), /no longer available/);
    assert.equal((await listMyMarketplaceOffers(seller.id)).find(row => row.id === original.id)?.canAccept, true);
    assert.equal((await listMyMarketplaceOffers(buyer.id)).some(row => row.id === original.id), false);
    const responses = await Promise.allSettled([
      respondToSmileResaleOffer(original.id, seller.id, 'accept'),
      respondToSmileResaleOffer(competing.id, seller.id, 'accept'),
    ]);
    assert.equal(responses.filter(response => response.status === 'fulfilled').length, 1);
    const accepted = responses[0].status === 'fulfilled' ? original : competing;
    const pending = accepted === original ? competing : original;
    await respondToSmileResaleOffer(accepted.id, seller.id, 'release');
    assert.equal((await prisma.marketplaceOffer.findUniqueOrThrow({ where: { id: accepted.id } })).status, 'rejected');
    await respondToSmileResaleOffer(pending.id, seller.id, 'accept');
    const pendingInput = { ...input, offerId: pending.id, checkoutKey: randomUUID(), priceMinor: pending.offerAmount.mul(100).toNumber() };
    await assert.rejects(beginSmileResaleCheckout(pending.buyerId, { ...input, checkoutKey: randomUUID() }, gateway, urls), /no longer available/);
    await assert.rejects(beginSmileResaleCheckout(accepted.buyerId, pendingInput, gateway, urls), /no longer available/);
    await assert.rejects(rejectOffer(pending.id, seller.id), /no longer pending/);
    await assert.rejects(initiateOfferPayment({
      offerId: pending.id, buyerId: pending.buyerId, buyerEmail: 'unused@example.test',
    }), /Use Smile&Pay/);
    amountMinor = pendingInput.priceMinor;
    const failedOfferCheckout = await beginSmileResaleCheckout(pending.buyerId, pendingInput, gateway, urls);
    assert.equal(failedOfferCheckout.offerId, pending.id);
    await assert.rejects(respondToSmileResaleOffer(pending.id, seller.id, 'release'), /active payment/);
    await assert.rejects(beginSmileResaleCheckout(pending.buyerId, { ...pendingInput, checkoutKey: randomUUID() }, gateway, urls), /already open/);
    assert.equal((await refreshSmileResaleCheckout({ paymentId: failedOfferCheckout.paymentId }, gateway))?.status, 'failed');
    assert.equal((await listMyMarketplaceOffers(pending.buyerId)).find(row => row.id === pending.id)?.status, 'rejected');

    const winning = await makeOffer(listing.id, other.id, { offerAmount: 9.25 });
    await respondToSmileResaleOffer(winning.id, seller.id, 'accept');
    assert.equal((await listMyMarketplaceOffers(other.id)).find(row => row.id === winning.id)?.canPay, true);
    const offerInput = { ...input, offerId: winning.id, checkoutKey: randomUUID(), priceMinor: 925 };
    await assert.rejects(beginSmileResaleCheckout(other.id, { ...offerInput, priceMinor: 924 }, gateway, urls), /no longer available/);
    amountMinor = 925;
    const retry = await beginSmileResaleCheckout(other.id, offerInput, gateway, urls);
    const checkRetry = () => refreshSmileResaleCheckout({ paymentId: retry.paymentId }, gateway);
    state = 'paid';
    amountMinor = 924;
    await assert.rejects(checkRetry(), /does not match/);
    amountMinor = 925;
    const completed = await Promise.all([checkRetry(), checkRetry()]);
    assert.deepEqual(completed.map(row => row?.status), ['completed', 'completed']);
    assert.deepEqual(completed[0]?.tickets, [ticket.id]);
    assert.equal(completed[0]?.amount, '9.25');
    assert.equal((await listMyMarketplaceOffers(seller.id)).find(row => row.id === winning.id)?.status, 'paid');
    assert.equal(await prisma.ticketTransfer.count({ where: { ticketId: ticket.id, transferType: 'sale' } }), 1);
    const transferred = await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
    assert.equal(transferred.ownerId, other.id);
    assert.notEqual(transferred.qrCodeSecret, suffix);
    assert.equal((await prisma.payment.findUniqueOrThrow({ where: { id: retry.paymentId } })).recipientAmount, null);

    await prisma.ticket.update({ where: { id: ticket.id }, data: { createdAt: new Date(Date.now() - 7200000) } });
    await prisma.event.update({ where: { id: event.id }, data: { settings: { transferCooldownHours: 1 } } });
    await assert.rejects(createListing(other.id, { ticketId: ticket.id, askingPrice: 12.5 }), /unlock/);
    await prisma.event.update({ where: { id: event.id }, data: { settings: {} } });
    const relisted = await createListing(other.id, { ticketId: ticket.id, askingPrice: 12.5 });
    const historical = (await listMyMarketplaceOffers(seller.id)).find(row => row.id === winning.id);
    assert.equal(historical?.direction, 'received');
    assert.equal(historical?.canRelease, false);
    amountMinor = 1250;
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

test('expired listings allow gifting and serialize competing relists without exposing a replacement ticket', async () => {
  const suffix = randomUUID();
  const owner = await prisma.user.create({ data: { email: suffix + '@example.test',
    organizerProfile: { create: { businessName: 'Expiry test' } } } });
  const recipient = await prisma.user.create({ data: { email: 'recipient-' + suffix + '@example.test' } });
  const event = await prisma.event.create({ data: { organizerId: owner.id, eventCode: suffix.slice(0, 6),
    title: suffix, startsAt: new Date(Date.now() + 3600000), totalCapacity: 2, status: 'published' } });
  try {
    const tier = await prisma.ticketTier.create({ data: {
      eventId: event.id, name: 'General', price: 10, totalSupply: 2, remainingSupply: 0,
    } });
    for (const race of [false, true]) {
      const ticket = await prisma.ticket.create({ data: {
        eventId: event.id, ticketTierId: tier.id, ownerId: owner.id, purchaserId: owner.id,
        qrCodeSecret: randomUUID(), originalPrice: 10, purchasePrice: 10,
      } });
      const input = { ticketId: ticket.id, askingPrice: 12 };
      const listing = await createListing(owner.id, input);
      await prisma.marketplaceListing.update({ where: { id: listing.id }, data: { expiresAt: new Date(0) } });
      const attempts = await Promise.allSettled([
        transferTicket(ticket.id, owner.id, recipient.email),
        ...(race ? [createListing(owner.id, input)] : []),
      ]);
      assert.equal(attempts.filter(row => row.status === 'fulfilled').length, 1);
      const gifted = attempts[0].status === 'fulfilled';
      const stored = await prisma.marketplaceListing.findUniqueOrThrow({ where: { id: listing.id } });
      assert.equal(stored.status, gifted ? 'expired' : 'active');
      const original = await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
      assert.equal(original.status, gifted ? 'transferred' : 'valid');
    }
    const incoming = await getUserVault(recipient.id, {});
    assert.ok(incoming.tickets.length >= 1);
    assert.ok(incoming.tickets.every(ticket => ticket.listing === null));
  } finally {
    await prisma.marketplaceListing.deleteMany({ where: { ticket: { eventId: event.id } } });
    await prisma.ticketTransfer.deleteMany({ where: { ticket: { eventId: event.id } } });
    await prisma.ticket.deleteMany({ where: { eventId: event.id } });
    await prisma.event.delete({ where: { id: event.id } });
    await prisma.user.deleteMany({ where: { id: { in: [owner.id, recipient.id] } } });
  }
});
