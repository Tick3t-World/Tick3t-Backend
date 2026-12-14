import { expireActiveListing, openListingWindow } from '../lib/listing-window';
import { latestAcquisition, assertTransferOpen } from '../lib/transfer-window';
import { generateQrSecret } from '../lib/qrcode';
import { randomBytes } from 'crypto';
import prisma from '../lib/prisma';
import { dispatchEmail } from '../lib/queue';
import { offerReceivedTemplate } from '../lib/email';
import { initiatePaynowPayment } from '../lib/paynow';
import { calculateFeeBreakdown } from './payout.service';
import { formatMarketplaceListing } from '../lib/formatters';

// ─── List marketplace listings ────────────────────────────────────────────────

export async function listMarketplace(filters: {
  search?: string;
  category?: string;
  priceMin?: number;
  priceMax?: number;
  city?: string;
  sortBy?: string;
  page?: number;
  limit?: number;
}) {
  const { search, category, priceMin, priceMax, city, sortBy = 'date', page = 1, limit = 20 } = filters;
  const skip = (page - 1) * Math.min(limit, 100);

  const now = new Date();
  const where: any = {
    status: 'active',
    OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    ...(priceMin != null || priceMax != null ? {
      askingPrice: {
        ...(priceMin != null && { gte: priceMin }),
        ...(priceMax != null && { lte: priceMax }),
      },
    } : {}),
    ticket: {
      status: 'valid',
      event: {
        ...(category && { category }),
        status: 'published',
        startsAt: { gt: now },
        ...(city && { locationCity: { contains: city, mode: 'insensitive' } }),
        ...(search && { title: { contains: search, mode: 'insensitive' } }),
      },
    },
  };

  const orderBy: any = sortBy === 'price_asc' ? { askingPrice: 'asc' }
    : sortBy === 'price_desc' ? { askingPrice: 'desc' }
    : { listedAt: 'desc' };

  const [listings, total] = await Promise.all([
    prisma.marketplaceListing.findMany({
      where,
      skip,
      take: Math.min(limit, 100),
      orderBy: [orderBy, { id: "asc" }],
      include: {
        ticket: {
          include: {
            event: {
              select: { title: true, startsAt: true, locationCity: true, venueName: true, coverImageUrl: true, category: true },
            },
            ticketTier: { select: { name: true, price: true, currency: true } },
          },
        },
        seller: { select: { profile: { select: { displayName: true } }, organizerProfile: { select: { verificationStatus: true } } } },
        _count: { select: { offers: { where: { status: 'pending' } } } },
      },
    }),
    prisma.marketplaceListing.count({ where }),
  ]);

  return {
    listings: listings.map(formatMarketplaceListing).map(withResaleEstimate),
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
}

// ─── Get single listing ───────────────────────────────────────────────────────

export async function getListing(listingId: string) {
  const listing = await prisma.marketplaceListing.findUnique({
    where: { id: listingId },
    include: {
      ticket: {
        include: {
          event: true,
          ticketTier: true,
        },
      },
      seller: { select: { profile: { select: { displayName: true } }, organizerProfile: { select: { verificationStatus: true } } } },
      _count: { select: { offers: { where: { status: 'pending' } } } },
    },
  });

  if (!listing || listing.status !== 'active' || (listing.expiresAt && listing.expiresAt <= new Date()) ||
      listing.ticket.status !== 'valid' || listing.ticket.ownerId !== listing.sellerId ||
      listing.ticket.event.status !== 'published' || listing.ticket.event.startsAt <= new Date()) {
    throw Object.assign(new Error('Listing not found'), { statusCode: 404 });
  }

  return withResaleEstimate(formatMarketplaceListing(listing));
}

function withResaleEstimate(listing: ReturnType<typeof formatMarketplaceListing>) {
  return {
    ...listing,
    resaleEstimate: listing.currency === 'USD' ? calculateFeeBreakdown(listing.resalePrice) : null,
  };
}

// ─── Create listing ───────────────────────────────────────────────────────────

export function previewResale(askingPrice: number) {
  if (!Number.isFinite(askingPrice) || askingPrice <= 0 || askingPrice > 99999999.99 ||
      Number(askingPrice.toFixed(2)) !== askingPrice) {
    throw Object.assign(new Error('Enter a positive USD price with up to two decimal places'), { statusCode: 400 });
  }
  return { currency: 'USD', askingPrice, ...calculateFeeBreakdown(askingPrice) };
}

export async function createListing(userId: string, input: {
  ticketId: string;
  askingPrice: number;
  description?: string;
  expiresAt?: string;
}) {
  previewResale(input.askingPrice);
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM tickets WHERE id = ${input.ticketId} FOR UPDATE`;
    const ticket = await tx.ticket.findUnique({
      where: { id: input.ticketId },
      include: { event: true, transfersFrom: latestAcquisition },
    });

    if (!ticket) throw Object.assign(new Error('Ticket not found'), { statusCode: 404 });
    if (ticket.ownerId !== userId) throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
    if (ticket.status !== 'valid') throw Object.assign(new Error('Ticket is not valid'), { statusCode: 400 });
    assertTransferOpen(ticket);
    if (ticket.event.status !== 'published' || ticket.event.startsAt <= new Date()) {
      throw Object.assign(new Error('Cannot list tickets for past events'), { statusCode: 400 });
    }

    const now = new Date();
    if (input.expiresAt && !(new Date(input.expiresAt) > now)) {
      throw Object.assign(new Error('Listing expiry must be in the future'), { statusCode: 400 });
    }
    await expireActiveListing(tx, ticket.id, now);

    // Block relisting when a payment or accepted offer is in-flight.
    // 'active' = already listed; 'reserved' = payment initiated or offer accepted.
    const existing = await tx.marketplaceListing.findUnique({ where: { ticketId: input.ticketId } });
    if (existing?.status === 'active') {
      throw Object.assign(new Error('Ticket is already listed'), { statusCode: 409 });
    }
    if (existing?.status === 'reserved') {
      throw Object.assign(
        new Error('Ticket listing is currently reserved for a pending payment — cannot relist'),
        { statusCode: 409 }
      );
    }

    // Only create or update if the existing listing is in a terminal state (sold/cancelled/expired)
    return tx.marketplaceListing.upsert({
      where: { ticketId: input.ticketId },
      create: {
        ticketId: input.ticketId,
        sellerId: userId,
        askingPrice: input.askingPrice,
        description: input.description,
        expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
        status: 'active',
      },
      update: {
        sellerId: userId,
        askingPrice: input.askingPrice,
        description: input.description ?? null,
        expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
        status: 'active',
        soldAt: null,
        listedAt: new Date(),
      },
    });
  });
}

// ─── Cancel listing ───────────────────────────────────────────────────────────

export async function cancelListing(listingId: string, userId: string) {
  const listing = await prisma.marketplaceListing.findUnique({ where: { id: listingId } });
  if (!listing) throw Object.assign(new Error('Listing not found'), { statusCode: 404 });
  if (listing.sellerId !== userId) throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
  if (listing.status === 'reserved') {
    throw Object.assign(
      new Error('Listing cannot be cancelled while a payment is in progress'),
      { statusCode: 409 }
    );
  }

  await prisma.$transaction(async tx => {
    const cancelled = await tx.marketplaceListing.updateMany({
      where: { id: listingId, sellerId: userId, status: 'active', listedAt: listing.listedAt },
      data: { status: 'cancelled' },
    });
    if (!cancelled.count) {
      const current = await tx.marketplaceListing.findUnique({
        where: { id: listingId },
        select: { status: true },
      });
      if (current?.status === 'cancelled') return;
      throw Object.assign(new Error('Listing is no longer active'), { statusCode: 409 });
    }
    await tx.marketplaceOffer.updateMany({
      where: { listingId, status: 'pending' },
      data: { status: 'rejected' },
    });
  });
}

// ─── Initiate resale purchase (requires payment, not instant transfer) ────────
// Buyer pays via PayNow → webhook confirms → ownership transfers atomically.

export async function initiateResalePurchase(opts: {
  listingId: string;
  buyerId: string;
  buyerEmail: string;
  buyerPhone?: string;
}) {
  const listing = await prisma.marketplaceListing.findUnique({
    where: { id: opts.listingId },
    include: {
      ticket: { include: { event: { select: { title: true } } } },
      seller: { include: { profile: true } },
    },
  });

  // Only allow purchase of active listings (reserved = offer accepted or direct-buy in-flight)
  if (!listing || listing.status !== 'active') {
    const msg = listing?.status === 'reserved'
      ? 'Listing is currently reserved — please try again shortly or find another listing'
      : 'Listing not found or no longer available';
    throw Object.assign(new Error(msg), { statusCode: 409 });
  }
  if (listing.sellerId === opts.buyerId) {
    throw Object.assign(new Error('Cannot buy your own listing'), { statusCode: 400 });
  }
  if (listing.ticket.status !== 'valid') {
    throw Object.assign(new Error('Ticket is no longer valid'), { statusCode: 400 });
  }

  // Block duplicate in-flight purchases for same listing
  const existingPendingPayment = await prisma.payment.findFirst({
    where: {
      userId: opts.buyerId,
      status: 'pending',
      metadataJson: { path: ['listingId'], equals: opts.listingId },
    },
  });
  if (existingPendingPayment) {
    throw Object.assign(new Error('You already have a pending payment for this listing'), { statusCode: 409 });
  }

  const amount = Number(listing.askingPrice);
  const reference = `T3R-${randomBytes(6).toString('hex').toUpperCase()}`;

  // Atomically reserve the listing before creating the payment.
  // This prevents concurrent buyers and seller relisting during the payment window.
  // Uses updateMany(WHERE status=active) as a conditional claim.
  const reserved = await prisma.marketplaceListing.updateMany({
    where: { id: opts.listingId, status: 'active', sellerId: listing.sellerId,
      listedAt: listing.listedAt, askingPrice: listing.askingPrice, ...openListingWindow(new Date()) },
    data: { status: 'reserved' },
  });
  if (reserved.count === 0) {
    throw Object.assign(new Error('Listing is no longer available — possibly just reserved'), { statusCode: 409 });
  }

  // Create a pending payment record (listing is now reserved)
  const payment = await prisma.payment.create({
    data: {
      userId: opts.buyerId,
      amount,
      currency: 'USD',
      paymentMethod: 'paynow_zw',
      status: 'pending',
      metadataJson: {
        type: 'resale',
        listingId: opts.listingId,
        ticketId: listing.ticketId,
        sellerId: listing.sellerId,
      } as any,
    },
  });

  const paynowResult = await initiatePaynowPayment({
    reference: `${reference}-${payment.id}`,
    email: opts.buyerEmail,
    amount,
    description: `Resale: ${listing.ticket.event.title}`,
    phone: opts.buyerPhone,
  });

  if (!paynowResult.success) {
    // Release the reservation so the listing becomes buyable again
    await Promise.all([
      prisma.payment.update({ where: { id: payment.id }, data: { status: 'failed' } }),
      prisma.marketplaceListing.update({ where: { id: opts.listingId }, data: { status: 'active' } }),
    ]);
    throw Object.assign(new Error(paynowResult.error ?? 'Payment initiation failed'), { statusCode: 502 });
  }

  await prisma.payment.update({
    where: { id: payment.id },
    data: {
      providerReference: paynowResult.reference,
      paynowPollUrl: paynowResult.pollUrl,
      paynowRedirectUrl: paynowResult.redirectUrl,
    },
  });

  return {
    paymentId: payment.id,
    redirectUrl: paynowResult.redirectUrl,
    pollUrl: paynowResult.pollUrl,
    amount,
    reference,
  };
}

// ─── Complete resale purchase (called after payment confirmed) ────────────────
// Handles both direct resale ('resale') and accepted-offer resale ('resale_offer').
// Atomic: marks listing sold + transfers ticket + records transfer in one tx.

export async function completeResalePurchase(paymentId: string): Promise<void> {
  // Claim the payment atomically — only one caller (webhook or polling) wins
  const claimed = await prisma.payment.updateMany({
    where: { id: paymentId, status: 'pending' },
    data: { status: 'processing' },
  });
  if (claimed.count === 0) return; // already in-flight or completed

  const payment = await prisma.payment.findUnique({ where: { id: paymentId } });
  if (!payment) return;

  const meta = payment.metadataJson as any;
  if (meta?.type !== 'resale' && meta?.type !== 'resale_offer') {
    // Not a resale payment — revert the status change
    await prisma.payment.update({ where: { id: paymentId }, data: { status: 'pending' } });
    return;
  }

  const { listingId, ticketId, sellerId } = meta;

  await prisma.$transaction(async (tx) => {
    // Atomic listing claim: both direct-buy ('resale') and offer ('resale_offer') payments
    // now arrive with the listing in 'reserved' state — direct-buy is reserved at initiation,
    // offer-buy is reserved when the seller accepts. Both transition to 'sold'.
    // updateMany(WHERE status='reserved') is the conditional claim; count=0 → already claimed.
    const expectedStatus = 'reserved';
    const listingClaimed = await tx.marketplaceListing.updateMany({
      where: { id: listingId, status: expectedStatus },
      data: { status: 'sold', soldAt: new Date() },
    });
    if (listingClaimed.count === 0) {
      // Listing already sold/cancelled/changed — auto-refund, no ticket transfer
      await tx.payment.update({ where: { id: paymentId }, data: { status: 'refunded' } });
      return;
    }

    // Re-check ticket is still valid and owned by the seller
    const ticket = await tx.ticket.findFirst({
      where: { id: ticketId, status: 'valid', ownerId: sellerId },
    });
    if (!ticket) {
      // Ticket no longer valid (edge case: cancelled/transferred since listing was created)
      await tx.marketplaceListing.update({ where: { id: listingId }, data: { status: 'cancelled' } });
      await tx.payment.update({ where: { id: paymentId }, data: { status: 'refunded' } });
      return;
    }

    // Reject any remaining pending offers (already done for offer path, idempotent here)
    await tx.marketplaceOffer.updateMany({
      where: { listingId, status: 'pending' },
      data: { status: 'rejected' },
    });

    await tx.ticket.update({ where: { id: ticketId }, data: { ownerId: payment.userId, qrCodeSecret: generateQrSecret(randomBytes(8).toString('hex')) } });
    await tx.ticketTransfer.create({
      data: {
        ticketId,
        fromUserId: sellerId,
        toUserId: payment.userId,
        transferType: 'sale',
        salePrice: payment.amount,
        status: 'completed',
        completedAt: new Date(),
      },
    });

    // Record fee breakdown — seller is the recipient for marketplace sales
    const { platformFeeAmount, recipientAmount } = calculateFeeBreakdown(Number(payment.amount));

    await tx.payment.update({
      where: { id: paymentId },
      data: {
        status: 'completed',
        ticketIdsJson: [ticketId] as any,
        platformFeeAmount,
        recipientId: sellerId,
        recipientAmount,
      },
    });
  });
}

// ─── Make offer ───────────────────────────────────────────────────────────────

export async function makeOffer(listingId: string, buyerId: string, input: {
  offerAmount: number;
  note?: string;
}) {
  const { listing, offer } = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM marketplace_listings WHERE id = ${listingId} FOR UPDATE`;
    const listing = await tx.marketplaceListing.findUnique({
      where: { id: listingId },
      include: {
        seller: { include: { profile: true } },
        ticket: { include: { event: { select: { title: true, startsAt: true, status: true } } } },
      },
    });
    const now = new Date();
    if (!listing || listing.status !== 'active' || (listing.expiresAt && listing.expiresAt <= now) ||
        listing.ticket.status !== 'valid' || listing.ticket.ownerId !== listing.sellerId ||
        listing.ticket.event.status !== 'published' || listing.ticket.event.startsAt <= now) {
      throw Object.assign(new Error('Listing not found'), { statusCode: 404 });
    }
    if (listing.sellerId === buyerId) {
      throw Object.assign(new Error('Cannot offer on your own listing'), { statusCode: 400 });
    }
    await tx.marketplaceOffer.updateMany({
      where: { listingId, buyerId, status: 'pending' },
      data: { status: 'withdrawn', respondedAt: now },
    });
    const offer = await tx.marketplaceOffer.create({
      data: { listingId, buyerId, sellerId: listing.sellerId, offerAmount: input.offerAmount, note: input.note },
    });
    return { listing, offer };
  });

  // Notify seller
  const sellerName = listing.seller.profile?.displayName ?? 'Organizer';
  const tpl = offerReceivedTemplate(sellerName, `${listing.currency} ${offer.offerAmount.toFixed(2)}`, listing.ticket.event.title);
  dispatchEmail({ to: listing.seller.email, ...tpl }).catch(() => {});

  return offer;
}

export async function listMyMarketplaceOffers(userId: string) {
  const rows = await prisma.marketplaceOffer.findMany({
    where: { OR: [{ buyerId: userId }, { sellerId: userId }] },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 50,
    include: {
      listing: { include: { ticket: { include: { event: true } } } },
      buyer: { select: { emailVerifiedAt: true } },
      smileResaleCheckouts: {
        where: { OR: [{ resolvedAt: null }, { payment: { status: 'completed' } }] },
        select: { resolvedAt: true, payment: { select: { status: true } } },
        take: 1,
      },
    },
  });
  const now = new Date();
  return rows.map(offer => {
    const { listing } = offer;
    const { ticket } = listing;
    const received = offer.sellerId === userId;
    const current = listing.sellerId === offer.sellerId && offer.createdAt >= listing.listedAt;
    const expired = !current || listing.status === 'expired' || ticket.event.startsAt <= now ||
      ticket.event.status !== 'published' || (listing.expiresAt && listing.expiresAt <= now);
    const eligible = current && listing.currency === 'USD' && ticket.status === 'valid' &&
      ticket.ownerId === listing.sellerId && !ticket.tonNftAddress &&
      ticket.event.status === 'published' && ticket.event.startsAt > now &&
      (!listing.expiresAt || listing.expiresAt > now);
    const checkout = offer.smileResaleCheckouts[0];
    const reserved = current && listing.status === 'reserved' && offer.status === 'accepted' && !!offer.sandboxAcceptedAt;
    return {
      id: offer.id, listingId: listing.id, eventTitle: ticket.event.title, amount: offer.offerAmount.toFixed(2),
      currency: listing.currency, note: offer.note, direction: received ? 'received' : 'sent',
      status: checkout?.payment.status === 'completed' ? 'paid' : checkout ? 'payment_pending' : expired && offer.status === 'pending' ? 'expired' : offer.status,
      canAccept: received && eligible && listing.status === 'active' && offer.status === 'pending' && !!offer.buyer.emailVerifiedAt,
      canReject: received && !expired && offer.status === 'pending',
      canRelease: received && reserved && !checkout,
      canPay: !received && reserved && eligible && !checkout,
    };
  });
}

// ─── Accept offer — seller confirms, initiates payment from buyer ─────────────
// Accepting locks the listing. Payment is still required from buyer.
// After seller accepts, buyer receives a payment link to complete purchase.

export async function acceptOffer(offerId: string, sellerId: string, listingId?: string) {
  const offer = await prisma.marketplaceOffer.findUnique({
    where: { id: offerId },
    include: { listing: { include: { ticket: true, seller: true } } },
  });

  if (!offer) throw Object.assign(new Error('Offer not found'), { statusCode: 404 });
  if (offer.listing.sellerId !== sellerId) throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
  // Verify the offer belongs to the listing specified in the route path
  if (listingId && offer.listingId !== listingId) {
    throw Object.assign(new Error('Offer does not belong to this listing'), { statusCode: 404 });
  }
  if (offer.status !== 'pending') throw Object.assign(new Error('Offer is no longer pending'), { statusCode: 400 });
  if (offer.listing.status !== 'active') throw Object.assign(new Error('Listing is no longer active'), { statusCode: 400 });

  // Atomically reserve the listing so no other buyer can purchase while the accepted buyer pays.
  // Uses updateMany(WHERE status=active) as a conditional claim — if count=0 the listing was
  // already sold/reserved by a concurrent request.
  await prisma.$transaction(async tx => {
    const reserved = await tx.marketplaceListing.updateMany({
      where: { id: offer.listingId, sellerId, status: 'active', listedAt: { lte: offer.createdAt }, ...openListingWindow(new Date()) },
      data: { status: 'reserved' },
    });
    if (!reserved.count) throw Object.assign(new Error('Listing is no longer available'), { statusCode: 409 });

    const accepted = await tx.marketplaceOffer.updateMany({
      where: { id: offerId, status: 'pending' },
      data: { status: 'accepted', respondedAt: new Date() },
    });
    if (!accepted.count) throw Object.assign(new Error('Offer is no longer pending'), { statusCode: 409 });
    await tx.marketplaceOffer.updateMany({
      where: { listingId: offer.listingId, status: 'pending' },
      data: { status: 'rejected' },
    });
  });

  return {
    message: 'Offer accepted. Buyer must now complete payment to receive the ticket.',
    offerId: offer.id,
    buyerId: offer.buyerId,
    amount: Number(offer.offerAmount),
  };
}

// ─── Complete an accepted offer (buyer pays after seller accepts) ─────────────

export async function initiateOfferPayment(opts: {
  offerId: string;
  buyerId: string;
  buyerEmail: string;
  buyerPhone?: string;
}) {
  const offer = await prisma.marketplaceOffer.findUnique({
    where: { id: opts.offerId },
    include: { listing: { include: { ticket: { include: { event: { select: { title: true, startsAt: true, status: true } } } } } } },
  });

  if (!offer) throw Object.assign(new Error('Offer not found'), { statusCode: 404 });
  if (offer.buyerId !== opts.buyerId) throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
  if (offer.sandboxAcceptedAt) throw Object.assign(new Error('Use Smile&Pay checkout for this offer'), { statusCode: 409 });
  if (offer.status !== 'accepted') throw Object.assign(new Error('Offer is not in accepted state'), { statusCode: 400 });
  // Listing must be 'reserved' (set by acceptOffer)
  if (offer.listing.status !== 'reserved') throw Object.assign(new Error('Listing is not reserved for this offer'), { statusCode: 400 });

  const now = new Date();
  if ((offer.listing.expiresAt && offer.listing.expiresAt <= now) ||
      offer.listing.ticket.event.startsAt <= now || offer.listing.ticket.event.status !== 'published' ||
      offer.createdAt < offer.listing.listedAt || offer.listing.ticket.ownerId !== offer.sellerId) {
    throw Object.assign(new Error('Offer is no longer available'), { statusCode: 409 });
  }

  // Idempotency guard: if there is already a pending payment for this offer,
  // return it instead of creating a new one and making a second PayNow charge.
  const existingPayment = await prisma.payment.findFirst({
    where: {
      userId: opts.buyerId,
      status: 'pending',
      metadataJson: { path: ['offerId'], equals: opts.offerId },
    },
  });
  if (existingPayment) {
    return {
      paymentId: existingPayment.id,
      redirectUrl: (existingPayment as any).paynowRedirectUrl ?? null,
      amount: Number(existingPayment.amount),
      existing: true,
    };
  }

  const amount = Number(offer.offerAmount);
  const reference = `T3O-${randomBytes(6).toString('hex').toUpperCase()}`;

  const payment = await prisma.payment.create({
    data: {
      userId: opts.buyerId,
      amount,
      currency: 'USD',
      paymentMethod: 'paynow_zw',
      status: 'pending',
      metadataJson: {
        type: 'resale_offer',
        offerId: opts.offerId,
        listingId: offer.listingId,
        ticketId: offer.listing.ticketId,
        sellerId: offer.listing.sellerId,
      } as any,
    },
  });

  const paynowResult = await initiatePaynowPayment({
    reference: `${reference}-${payment.id}`,
    email: opts.buyerEmail,
    amount,
    description: `Ticket offer: ${offer.listing.ticket.event.title}`,
    phone: opts.buyerPhone,
  });

  if (!paynowResult.success) {
    // Release the reservation so the listing and offer return to open state
    await Promise.all([
      prisma.payment.update({ where: { id: payment.id }, data: { status: 'failed' } }),
      prisma.marketplaceListing.update({ where: { id: offer.listingId }, data: { status: 'active' } }),
      prisma.marketplaceOffer.update({ where: { id: opts.offerId }, data: { status: 'pending' } }),
    ]);
    throw Object.assign(new Error(paynowResult.error ?? 'Payment initiation failed'), { statusCode: 502 });
  }

  await prisma.payment.update({
    where: { id: payment.id },
    data: {
      providerReference: paynowResult.reference,
      paynowPollUrl: paynowResult.pollUrl,
      paynowRedirectUrl: paynowResult.redirectUrl,
    },
  });

  return { paymentId: payment.id, redirectUrl: paynowResult.redirectUrl, amount };
}

// ─── Reject offer ─────────────────────────────────────────────────────────────

export async function rejectOffer(offerId: string, sellerId: string, listingId?: string) {
  const offer = await prisma.marketplaceOffer.findUnique({
    where: { id: offerId },
    include: { listing: true },
  });

  if (!offer) throw Object.assign(new Error('Offer not found'), { statusCode: 404 });
  if (offer.listing.sellerId !== sellerId || (offer.sellerId && offer.sellerId !== sellerId) ||
      offer.createdAt < offer.listing.listedAt) throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
  if (listingId && offer.listingId !== listingId) {
    throw Object.assign(new Error('Offer does not belong to this listing'), { statusCode: 404 });
  }

  const rejected = await prisma.marketplaceOffer.updateMany({
    where: { id: offerId, status: 'pending' },
    data: { status: 'rejected', respondedAt: new Date() },
  });
  if (!rejected.count) throw Object.assign(new Error('Offer is no longer pending'), { statusCode: 409 });
  return prisma.marketplaceOffer.findUniqueOrThrow({ where: { id: offerId } });
}
