import { createHash, randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';
import prisma from '../lib/prisma';
import { generateQrSecret } from '../lib/qrcode';
import type { SmilePayGateway } from '../lib/smilepay';
import type { smileSandboxReturnUrls } from './smile-ticket-checkout.service';

const checkoutInclude = {
  payment: true,
  listing: { include: { ticket: { include: { event: true } } } },
} satisfies Prisma.SmileResaleCheckoutInclude;
type Checkout = Prisma.SmileResaleCheckoutGetPayload<{ include: typeof checkoutInclude }>;

function present(checkout: Checkout) {
  return {
    paymentId: checkout.paymentId,
    listingId: checkout.listingId,
    offerId: checkout.offerId,
    eventTitle: checkout.listing.ticket.event.title,
    status: checkout.payment.status === 'processing' ? 'reconciliation_required' : checkout.payment.status,
    tickets: checkout.payment.ticketIdsJson,
    amount: checkout.payment.amount.toFixed(2),
    currency: checkout.payment.currency,
    redirectUrl: checkout.payment.status === 'pending' ? checkout.redirectUrl : null,
  };
}

const unavailable = () => Object.assign(new Error('This ticket listing is no longer available for checkout'), { statusCode: 409 });

async function lockListing(tx: Prisma.TransactionClient, eventId: string, ticketId: string, listingId: string) {
  await tx.$queryRaw`SELECT id FROM events WHERE id = ${eventId} FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM tickets WHERE id = ${ticketId} FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM marketplace_listings WHERE id = ${listingId} FOR UPDATE`;
}

type ResaleListing = Checkout['listing'];

function canTransfer(listing: ResaleListing) {
  const { ticket } = listing;
  return ticket.status === 'valid' && ticket.ownerId === listing.sellerId &&
    !ticket.tonNftAddress && ticket.event.status === 'published';
}

function canOffer(listing: ResaleListing, now: Date) {
  return canTransfer(listing) && listing.ticket.event.startsAt > now &&
    (!listing.expiresAt || listing.expiresAt > now) && listing.currency === 'USD';
}

export async function respondToSmileResaleOffer(offerId: string, sellerId: string, action: 'accept' | 'release') {
  return prisma.$transaction(async tx => {
    const location = await tx.marketplaceOffer.findUnique({
      where: { id: offerId }, select: {
        listingId: true, listing: { select: { ticketId: true, ticket: { select: { eventId: true } } } },
      },
    });
    if (!location) throw unavailable();
    await lockListing(tx, location.listing.ticket.eventId, location.listing.ticketId, location.listingId);
    const offer = await tx.marketplaceOffer.findUnique({
      where: { id: offerId },
      include: { listing: checkoutInclude.listing, buyer: { select: { emailVerifiedAt: true } } },
    });
    if (!offer || offer.sellerId !== sellerId || offer.listing.sellerId !== sellerId ||
        offer.createdAt < offer.listing.listedAt) throw unavailable();
    const { listing } = offer;
    const now = new Date();
    if (action === 'accept') {
      if (offer.status === 'accepted' && offer.sandboxAcceptedAt && listing.status === 'reserved') return { status: 'accepted' };
      if (offer.status !== 'pending' || listing.status !== 'active' || !canOffer(listing, now) ||
          !offer.buyer.emailVerifiedAt || offer.offerAmount.lte(0)) throw unavailable();
      const accepted = await tx.marketplaceOffer.updateMany({
        where: { id: offerId, status: 'pending' },
        data: { status: 'accepted', sandboxAcceptedAt: now, respondedAt: now },
      });
      if (!accepted.count) throw unavailable();
      await tx.marketplaceListing.update({ where: { id: listing.id }, data: { status: 'reserved' } });
      return { status: 'accepted' };
    }
    if (offer.status !== 'accepted' || !offer.sandboxAcceptedAt || listing.status !== 'reserved') throw unavailable();
    const checkout = await tx.smileResaleCheckout.findFirst({ where: { listingId: listing.id, resolvedAt: null } });
    if (checkout) throw Object.assign(new Error('An active payment must be resolved before releasing this offer'), { statusCode: 409 });
    await tx.marketplaceOffer.update({ where: { id: offerId }, data: { status: 'rejected', respondedAt: now } });
    await tx.marketplaceListing.update({
      where: { id: listing.id }, data: { status: canOffer(listing, now) ? 'active' : 'expired' },
    });
    return { status: 'rejected' };
  });
}

export async function beginSmileResaleCheckout(
  userId: string,
  input: { listingId: string; checkoutKey: string; priceMinor: number; offerId?: string },
  gateway: SmilePayGateway,
  urls: NonNullable<ReturnType<typeof smileSandboxReturnUrls>>,
) {
  const reference = 'T3S-' + createHash('sha256')
    .update(JSON.stringify(['resale', userId, input.listingId, input.checkoutKey, ...(input.offerId ? [input.offerId] : [])])).digest('hex').slice(0, 32);
  const order = await prisma.$transaction(async tx => {
    const location = await tx.marketplaceListing.findUnique({
      where: { id: input.listingId }, select: { ticketId: true, ticket: { select: { eventId: true } } },
    });
    if (!location) throw unavailable();
    await lockListing(tx, location.ticket.eventId, location.ticketId, input.listingId);

    const previous = await tx.smileResaleCheckout.findFirst({
      where: { listingId: input.listingId, payment: { userId, providerReference: reference } },
      include: checkoutInclude,
    });
    if (previous) {
      if (previous.payment.amount.mul(100).toNumber() !== input.priceMinor) throw unavailable();
      return { checkout: previous, buyerEmail: null };
    }

    const listing = await tx.marketplaceListing.findUnique({
      where: { id: input.listingId }, include: checkoutInclude.listing.include,
    });
    const offer = input.offerId ? await tx.marketplaceOffer.findUnique({ where: { id: input.offerId } }) : null;
    const amount = offer?.offerAmount ?? listing?.askingPrice;
    if (!listing || !canOffer(listing, new Date()) || listing.sellerId === userId ||
        listing.status !== (input.offerId ? 'reserved' : 'active') ||
        !amount || amount.lte(0) || amount.mul(100).toNumber() !== input.priceMinor) throw unavailable();

    if (input.offerId && (!offer || !offer.sandboxAcceptedAt || offer.status !== 'accepted' ||
        offer.listingId !== listing.id || offer.buyerId !== userId || offer.sellerId !== listing.sellerId ||
        offer.createdAt < listing.listedAt)) throw unavailable();

    if (offer && await tx.smileResaleCheckout.findFirst({
      where: { listingId: listing.id, resolvedAt: null },
    })) throw Object.assign(new Error('A checkout is already open for this offer'), { statusCode: 409 });

    const buyer = await tx.user.findUniqueOrThrow({
      where: { id: userId }, select: { email: true, emailVerifiedAt: true },
    });
    if (!buyer.emailVerifiedAt) throw Object.assign(new Error('Verify your email before paying for tickets'), { statusCode: 403 });

    await tx.marketplaceListing.update({ where: { id: listing.id }, data: { status: 'reserved' } });
    const checkout = await tx.smileResaleCheckout.create({
      data: {
        sellerId: listing.sellerId,
        listing: { connect: { id: listing.id } },
        ...(offer && { offer: { connect: { id: offer.id } } }),
        payment: { create: {
          userId, eventId: location.ticket.eventId, amount, currency: 'USD',
          paymentMethod: 'smilepay_zw', providerReference: reference,
          metadataJson: { type: 'sandbox_resale_checkout' },
        } },
      },
      include: checkoutInclude,
    });
    return { checkout, buyerEmail: buyer.email };
  });

  if (!order.buyerEmail) return present(order.checkout);
  const returnUrl = new URL('/marketplace', urls.frontendUrl);
  returnUrl.searchParams.set('resaleCheckout', order.checkout.paymentId);
  let redirectUrl: string;
  try {
    redirectUrl = await gateway.initiate({
      reference, amountMinor: input.priceMinor, buyerEmail: order.buyerEmail,
      title: order.checkout.listing.ticket.event.title, description: 'Resale ticket',
      returnUrl: returnUrl.href, resultUrl: urls.resultUrl,
    });
  } catch {
    // A transport failure does not establish that the gateway rejected the order.
    return present(order.checkout);
  }
  return present(await prisma.smileResaleCheckout.update({
    where: { paymentId: order.checkout.paymentId }, data: { redirectUrl }, include: checkoutInclude,
  }));
}

export async function listSmileResaleCheckouts(userId: string) {
  const rows = await prisma.smileResaleCheckout.findMany({
    where: { payment: { userId, status: { in: ['pending', 'processing'] } } },
    orderBy: { payment: { createdAt: 'desc' } }, include: checkoutInclude, take: 30,
  });
  return rows.map(present);
}

export async function refreshSmileResaleCheckout(criteria: Prisma.SmileResaleCheckoutWhereInput, gateway: SmilePayGateway) {
  const initial = await prisma.smileResaleCheckout.findFirst({ where: criteria, include: checkoutInclude });
  if (!initial) return null;
  const reference = initial.payment.providerReference;
  if (initial.payment.status !== 'pending' || !reference) return present(initial);
  const evidence = await gateway.status(reference);
  if (evidence.reference !== reference || (evidence.state === 'paid' &&
      (evidence.currency !== initial.payment.currency || evidence.amountMinor !== initial.payment.amount.mul(100).toNumber()))) {
    throw Object.assign(new Error('Verified resale payment does not match the checkout'), { statusCode: 502 });
  }
  if (evidence.state === 'pending') return present(initial);

  return prisma.$transaction(async tx => {
    await lockListing(tx, initial.listing.ticket.eventId, initial.listing.ticketId, initial.listingId);
    const checkout = await tx.smileResaleCheckout.findUniqueOrThrow({ where: { paymentId: initial.paymentId }, include: checkoutInclude });
    const { payment, listing, sellerId } = checkout;
    if (payment.status !== 'pending') return present(checkout);
    const { ticket } = listing;
    const ownsReservation = listing.status === 'reserved' && listing.sellerId === sellerId;
    const transferable = canTransfer(listing);
    const now = new Date();

    if (evidence.state === 'paid' && (!ownsReservation || !transferable)) {
      const updated = await tx.payment.update({ where: { id: payment.id }, data: { status: 'processing' } });
      return present({ ...checkout, payment: updated });
    }
    if (evidence.state === 'failed' && ownsReservation) {
      const canRelist = canOffer(listing, now);
      if (checkout.offerId) await tx.marketplaceOffer.update({
        where: { id: checkout.offerId }, data: { status: 'rejected', respondedAt: now },
      });
      await tx.marketplaceListing.update({
        where: { id: listing.id }, data: { status: canRelist ? 'active' : 'expired' },
      });
    }
    if (evidence.state === 'paid') {
      await tx.ticket.update({
        where: { id: ticket.id },
        data: { ownerId: payment.userId, qrCodeSecret: generateQrSecret(randomBytes(8).toString('hex')) },
      });
      await tx.ticketTransfer.create({
        data: {
          ticketId: ticket.id, fromUserId: sellerId, toUserId: payment.userId,
          transferType: 'sale', salePrice: payment.amount, status: 'completed', completedAt: now,
        },
      });
      await tx.marketplaceListing.update({ where: { id: listing.id }, data: { status: 'sold', soldAt: now } });
      await tx.marketplaceOffer.updateMany({
        where: { listingId: listing.id, status: 'pending' }, data: { status: 'rejected', respondedAt: now },
      });
    }
    await tx.smileResaleCheckout.update({ where: { paymentId: payment.id }, data: { resolvedAt: now } });
    const updated = await tx.payment.update({
      where: { id: payment.id },
      data: { status: evidence.state === 'paid' ? 'completed' : 'failed', ...(evidence.state === 'paid' && { ticketIdsJson: [ticket.id] }) },
    });
    return present({ ...checkout, payment: updated });
  });
}
