import { expireActiveListing } from '../lib/listing-window';
import { latestAcquisition, assertTransferOpen, transferUnlock } from '../lib/transfer-window';
import { onSale } from '../lib/sale-window';
import { createHash, randomBytes } from 'crypto';
import prisma from '../lib/prisma';
import { generateQrSecret, signQrPayload, generateQrDataUrl } from '../lib/qrcode';
import { dispatchEmail, dispatchTonMint } from '../lib/queue';
import { ticketPurchasedTemplate } from '../lib/email';
import type { TicketCategory, Prisma } from '@prisma/client';
import { formatPurchasedTicket } from '../lib/formatters';

// ─── Get user's ticket vault ──────────────────────────────────────────────────

export async function getUserVault(userId: string, filters: {
  category?: string;
  status?: string;
  search?: string;
  page?: number;
  limit?: number;
}) {
  const { category, status, search, page = 1, limit = 20 } = filters;
  const skip = (page - 1) * Math.min(limit, 100);

  const where: any = {
    ownerId: userId,
    ...(category && { category: category as TicketCategory }),
    status: status || { not: 'transferred' },
    ...(search && {
      event: { title: { contains: search, mode: 'insensitive' } },
    }),
  };

  const [tickets, total] = await Promise.all([
    prisma.ticket.findMany({
      where,
      skip,
      take: Math.min(limit, 100),
      orderBy: { createdAt: 'desc' },
      include: {
        transfersFrom: latestAcquisition,
        event: { select: {
          organizer: { select: { businessName: true } },
          ticketDesign: { select: { eventId: true } },
          status: true, settings: true, id: true, title: true, startsAt: true, locationCity: true, coverImageUrl: true, venueName: true } },
        ticketTier: { select: { name: true, tierType: true, price: true, currency: true, perksJson: true } },
        listing: { select: { id: true, askingPrice: true, status: true, expiresAt: true, sellerId: true } },
        owner: { include: { profile: { select: { displayName: true, avatarUrl: true } } } },
      },
    }),
    prisma.ticket.count({ where }),
  ]);

  return {
    tickets: tickets.map(ticket => ({ ...formatPurchasedTicket(ticket), transferUnlockAt: transferUnlock(ticket) })),
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    stats: await getVaultStats(userId),
  };
}

async function getVaultStats(userId: string) {
  const [attended, upcoming, spent, resaleEarnings] = await Promise.all([
    prisma.ticket.count({ where: { ownerId: userId, status: 'used' } }),
    prisma.ticket.count({
      where: {
        ownerId: userId,
        status: 'valid',
        event: { startsAt: { gte: new Date() } },
      },
    }),
    prisma.payment.aggregate({
      where: { userId, status: 'completed' },
      _sum: { amount: true },
    }),
    prisma.marketplaceListing.aggregate({
      where: { sellerId: userId, status: 'sold' },
      _sum: { askingPrice: true },
    }),
  ]);

  return {
    eventsAttended: attended,
    upcoming,
    totalSpent: Number(spent._sum.amount ?? 0),
    resaleEarnings: Number(resaleEarnings._sum.askingPrice ?? 0),
  };
}

// ─── Get ticket QR code ───────────────────────────────────────────────────────

export async function getTicketQr(ticketId: string, userId: string) {
  const ticket = await prisma.ticket.findUnique({
    where: { id: ticketId },
    include: { event: true },
  });

  if (!ticket) throw Object.assign(new Error('Ticket not found'), { statusCode: 404 });
  if (ticket.ownerId !== userId) throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
  if (ticket.status !== 'valid') throw Object.assign(new Error('Ticket is not valid'), { statusCode: 400 });

  if (ticket.event.status !== 'published' || (ticket.event.endsAt && ticket.event.endsAt <= new Date())) {
    throw Object.assign(new Error('Admission is unavailable for this event'), { statusCode: 409 });
  }
  const payload = signQrPayload(ticket.qrCodeSecret);
  const dataUrl = await generateQrDataUrl(payload);

  return {
    payload,
    dataUrl,
    ticket: {
      id: ticket.id,
      eventTitle: ticket.event.title,
      eventDate: ticket.event.startsAt,
      seatInfo: ticket.seatInfo,
      status: ticket.status,
    },
  };
}

// ─── Issue tickets after payment confirmed ───────────────────────────────────

export async function issueTickets(opts: {
  eventId: string;
  ticketTierId: string;
  purchaserId: string;
  quantity: number;
  purchasePrice: number;
  ownerWalletAddress?: string;
  paymentId: string;
}) {
  const tier = await prisma.ticketTier.findUnique({
    where: { id: opts.ticketTierId },
    include: { event: true },
  });

  if (!tier) throw new Error('Ticket tier not found');

  const tickets = await prisma.$transaction(tx => issueTicketsInTransaction(tx, opts, tier.price));

  // Get buyer info for email
  const buyer = await prisma.user.findUnique({
    where: { id: opts.purchaserId },
    include: { profile: true },
  });

  // Send confirmation email (async)
  if (buyer) {
    const tpl = ticketPurchasedTemplate({
      name: buyer.profile?.displayName ?? buyer.email,
      eventTitle: tier.event.title,
      ticketCount: tickets.length,
    });
    dispatchEmail({ to: buyer.email, ...tpl }).catch(() => {});
  }

  // Queue TON minting if wallet provided
  if (opts.ownerWalletAddress) {
    for (const ticket of tickets) {
      const metadataUri = `${process.env.API_BASE_URL}/ton/metadata/${ticket.id}`;
      dispatchTonMint({
        ticketId: ticket.id,
        ownerWalletAddress: opts.ownerWalletAddress,
        metadataUri,
      }).catch(() => {});
    }
  }

  return tickets;
}

type TicketIssuance = {
  eventId: string; ticketTierId: string; purchaserId: string; quantity: number;
  purchasePrice: number | Prisma.Decimal;
};

export async function reserveTicketStock(tx: Prisma.TransactionClient, eventId: string, ticketTierId: string, quantity: number) {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) throw new Error('Invalid ticket quantity');
  const claimed = await tx.ticketTier.updateMany({
    where: { id: ticketTierId, eventId, remainingSupply: { gte: quantity } },
    data: { remainingSupply: { decrement: quantity } },
  });
  if (!claimed.count) {
    throw Object.assign(new Error('Ticket supply exhausted — not enough remaining'), { statusCode: 409 });
  }
}

// Caller has already decremented stock for a persisted checkout in this database.
export async function issueReservedTickets(tx: Prisma.TransactionClient, order: TicketIssuance, originalPrice: Prisma.Decimal) {
  const tickets = [];
  for (let i = 0; i < order.quantity; i++) {
    tickets.push(await tx.ticket.create({
      data: {
        eventId: order.eventId,
        ticketTierId: order.ticketTierId,
        ownerId: order.purchaserId,
        purchaserId: order.purchaserId,
        category: 'concert',
        qrCodeSecret: generateQrSecret(randomBytes(8).toString('hex')),
        purchasePrice: order.purchasePrice,
        originalPrice,
      },
    }));
  }
  return tickets;
}

export async function issueTicketsInTransaction(tx: Prisma.TransactionClient, order: TicketIssuance, originalPrice: Prisma.Decimal) {
  await reserveTicketStock(tx, order.eventId, order.ticketTierId, order.quantity);
  return issueReservedTickets(tx, order, originalPrice);
}

export async function enforceTicketAccountLimit(tx: Prisma.TransactionClient, event: { id: string; settings: Prisma.JsonValue }, userId: string, quantity: number) {
  const settings = event.settings as { purchaseLimitPerAccount?: number } | null;
  const limit = settings?.purchaseLimitPerAccount;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit <= 0) return;
  // A gift creates a replacement with the same purchaser. Count the current credential once.
  const [purchased, reserved] = await Promise.all([
    tx.ticket.count({ where: { eventId: event.id, purchaserId: userId, status: { in: ['valid', 'used'] } } }),
    tx.smileTicketCheckout.aggregate({
      where: { eventId: event.id, releasedAt: null, payment: { userId, status: 'pending' } },
      _sum: { quantity: true },
    }),
  ]);
  if (purchased + (reserved._sum.quantity ?? 0) + quantity > limit) {
    throw Object.assign(new Error('Ticket limit reached for this event'), { statusCode: 409 });
  }
}

// ─── Transfer ticket ──────────────────────────────────────────────────────────

export async function transferTicket(ticketId: string, fromUserId: string, toEmail: string) {
  await prisma.$transaction(async tx => {
    // Serialize changes to the same admission credential with marketplace listing.
    await tx.$queryRaw`SELECT id FROM tickets WHERE id = ${ticketId} FOR UPDATE`;
    const ticket = await tx.ticket.findUnique({ where: { id: ticketId }, include: { transfersFrom: latestAcquisition, event: { select: { settings: true, status: true, startsAt: true } } } });
    if (!ticket) throw Object.assign(new Error('Ticket not found'), { statusCode: 404 });
    if (ticket.ownerId !== fromUserId) throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
    if (ticket.status !== 'valid') throw Object.assign(new Error('Ticket cannot be transferred'), { statusCode: 400 });
    if (ticket.tonNftAddress) {
      throw Object.assign(new Error('This ticket requires an on-chain transfer'), { statusCode: 409 });
    }

    if (ticket.event.status !== 'published' || ticket.event.startsAt <= new Date()) {
      throw Object.assign(new Error('This event no longer accepts transfers'), { statusCode: 409 });
    }
    assertTransferOpen(ticket);
    await expireActiveListing(tx, ticketId, new Date());
    if (await tx.marketplaceListing.findFirst({
      where: { ticketId, status: { in: ['reserved', 'active'] } }, select: { id: true },
    })) {
      throw Object.assign(new Error('Cancel your marketplace listing before transferring'), { statusCode: 409 });
    }

    const recipient = await tx.user.findUnique({ where: { email: toEmail } });
    if (!recipient) throw Object.assign(new Error('Recipient not found on Tick3t'), { statusCode: 404 });
    if (recipient.id === fromUserId) throw Object.assign(new Error('Cannot transfer to yourself'), { statusCode: 400 });

    await tx.ticket.update({ where: { id: ticketId }, data: { status: 'transferred' } });
    await tx.ticket.create({
      data: {
        eventId: ticket.eventId,
        ticketTierId: ticket.ticketTierId,
        ownerId: recipient.id,
        purchaserId: ticket.purchaserId,
        category: ticket.category,
        qrCodeSecret: generateQrSecret(randomBytes(8).toString('hex')),
        purchasePrice: ticket.purchasePrice,
        originalPrice: ticket.originalPrice,
        seatInfo: ticket.seatInfo,
        ...(ticket.metadataJson !== null && { metadataJson: ticket.metadataJson }),
      },
    });
    await tx.ticketTransfer.create({
      data: {
        ticketId,
        fromUserId,
        toUserId: recipient.id,
        transferType: 'gift',
        status: 'completed',
        completedAt: new Date(),
      },
    });
  });

  return { message: `Ticket transferred to ${toEmail}` };
}

// ─── Get NFT metadata (for TON) ───────────────────────────────────────────────

export async function getTicketNftMetadata(ticketId: string) {
  const ticket = await prisma.ticket.findUnique({
    where: { id: ticketId },
    include: {
      event: true,
      ticketTier: true,
    },
  });

  if (!ticket) throw Object.assign(new Error('Ticket not found'), { statusCode: 404 });

  return {
    name: `${ticket.event.title} — ${ticket.ticketTier.name}`,
    description: ticket.event.description ?? `Ticket for ${ticket.event.title}`,
    ...(ticket.event.coverImageUrl && { image: ticket.event.coverImageUrl }),
    attributes: [
      { trait_type: 'Event', value: ticket.event.title },
      { trait_type: 'Tier', value: ticket.ticketTier.name },
      { trait_type: 'Date', value: ticket.event.startsAt.toISOString() },
      ...(ticket.event.venueName ? [{ trait_type: 'Venue', value: ticket.event.venueName }] : []),
      ...(ticket.seatInfo ? [{ trait_type: 'Seat', value: ticket.seatInfo }] : []),
    ],
  };
}

export async function getTicketPurchaseStatus(eventId: string, userId: string) {
  const [event, purchasedQuantity] = await Promise.all([
    prisma.event.findFirst({ where: { id: eventId, status: 'published' }, include: { ticketTiers: true } }),
    prisma.ticket.count({ where: { eventId, purchaserId: userId, status: { in: ['valid', 'used'] } } }),
  ]);
  if (!event) throw Object.assign(new Error('Event not found'), { statusCode: 404 });
  const now = new Date();
  return {
    purchasedQuantity,
    available: event.startsAt <= now ? 0 : event.ticketTiers.filter(tier => onSale(tier, now)).reduce((sum, tier) => sum + tier.remainingSupply, 0),
  };
}

type FreeTicketClaim = { eventId: string; ticketTierId: string; userId: string; quantity: number; checkoutKey: string };

export async function claimFreeTickets(claim: FreeTicketClaim) {
  const { eventId, ticketTierId, userId, quantity, checkoutKey } = claim;
  const paymentId = 'free_' + createHash('sha256').update(JSON.stringify([userId, eventId, checkoutKey])).digest('hex');
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM events WHERE id = ${eventId} FOR UPDATE`;
    const prior = await tx.payment.findUnique({ where: { id: paymentId } });
    if (prior) {
      const metadata = prior.metadataJson as { ticketTierId?: string; quantity?: number } | null;
      if (metadata?.ticketTierId !== ticketTierId || metadata.quantity !== quantity) {
        throw Object.assign(new Error('Checkout request changed'), { statusCode: 409 });
      }
      return { tickets: prior.ticketIdsJson };
    }

    const event = await tx.event.findFirst({ where: { id: eventId, status: 'published', startsAt: { gt: new Date() } } });
    const tier = await tx.ticketTier.findFirst({ where: { id: ticketTierId, eventId } });
    if (!event || !tier) throw Object.assign(new Error('Event or tier is unavailable'), { statusCode: 404 });
    if (!tier.price.isZero()) throw Object.assign(new Error('This tier requires paid checkout'), { statusCode: 409 });
    const now = new Date();
    if ((tier.saleStartsAt && tier.saleStartsAt > now) || (tier.saleEndsAt && tier.saleEndsAt <= now)) {
      throw Object.assign(new Error('This tier is outside its sale window'), { statusCode: 409 });
    }

    await enforceTicketAccountLimit(tx, event, userId, quantity);

    const issued = await issueTicketsInTransaction(tx, { eventId, ticketTierId, purchaserId: userId, quantity, purchasePrice: 0 }, tier.price);
    const tickets = issued.map(ticket => ticket.id);
    await tx.payment.create({
      data: {
        id: paymentId, eventId, userId, amount: 0, currency: tier.currency, paymentMethod: 'free',
        status: 'completed', metadataJson: { type: 'free_ticket_claim', ticketTierId, quantity }, ticketIdsJson: tickets,
      },
    });
    return { tickets };
  });
}
