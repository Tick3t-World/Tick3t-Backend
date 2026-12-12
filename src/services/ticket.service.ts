import { randomBytes } from 'crypto';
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
        event: { select: { id: true, title: true, startsAt: true, locationCity: true, coverImageUrl: true, venueName: true } },
        ticketTier: { select: { name: true, tierType: true, price: true, perksJson: true } },
        listing: { select: { id: true, askingPrice: true, status: true } },
        owner: { include: { profile: { select: { displayName: true, avatarUrl: true } } } },
      },
    }),
    prisma.ticket.count({ where }),
  ]);

  return {
    tickets: tickets.map(formatPurchasedTicket),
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

// Shared transactional primitive for future gift-funded checkout.
// Caller owns payment validation and post-commit notifications.
export async function issueTicketsInTransaction(tx: Prisma.TransactionClient, opts: {
  eventId: string; ticketTierId: string; purchaserId: string; quantity: number; purchasePrice: number;
}, originalPrice: Prisma.Decimal) {
  if (!Number.isInteger(opts.quantity) || opts.quantity < 1 || opts.quantity > 10) throw new Error('Invalid ticket quantity');
    // Atomically claim supply: only decrement if sufficient stock still exists.
    // This prevents overselling when concurrent payments complete simultaneously.
    const claimed = await tx.ticketTier.updateMany({
      where: {
        id: opts.ticketTierId,
        eventId: opts.eventId,
        remainingSupply: { gte: opts.quantity },
      },
      data: { remainingSupply: { decrement: opts.quantity } },
    });

    if (claimed.count === 0) {
      throw Object.assign(new Error('Ticket supply exhausted — not enough remaining'), { statusCode: 409 });
    }

    // Create tickets
    const created = [];
    for (let i = 0; i < opts.quantity; i++) {
      const qrCodeSecret = generateQrSecret(randomBytes(8).toString('hex'));
      const ticket = await tx.ticket.create({
        data: {
          eventId: opts.eventId,
          ticketTierId: opts.ticketTierId,
          ownerId: opts.purchaserId,
          purchaserId: opts.purchaserId,
          category: 'concert',
          qrCodeSecret,
          purchasePrice: opts.purchasePrice,
          originalPrice,
        },
      });
      created.push(ticket);
    }
    return created;

}

// ─── Transfer ticket ──────────────────────────────────────────────────────────

export async function transferTicket(ticketId: string, fromUserId: string, toEmail: string) {
  await prisma.$transaction(async tx => {
    // Serialize changes to the same admission credential with marketplace listing.
    await tx.$queryRaw`SELECT id FROM tickets WHERE id = ${ticketId} FOR UPDATE`;
    const ticket = await tx.ticket.findUnique({ where: { id: ticketId }, include: { listing: true } });
    if (!ticket) throw Object.assign(new Error('Ticket not found'), { statusCode: 404 });
    if (ticket.ownerId !== fromUserId) throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
    if (ticket.status !== 'valid') throw Object.assign(new Error('Ticket cannot be transferred'), { statusCode: 400 });
    if (ticket.tonNftAddress) {
      throw Object.assign(new Error('This ticket requires an on-chain transfer'), { statusCode: 409 });
    }

    if (ticket.listing?.status === 'reserved' || ticket.listing?.status === 'active') {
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
    image: ticket.event.coverImageUrl ?? 'https://tick3t.co/placeholder-ticket.png',
    attributes: [
      { trait_type: 'Event', value: ticket.event.title },
      { trait_type: 'Tier', value: ticket.ticketTier.name },
      { trait_type: 'Date', value: ticket.event.startsAt.toISOString() },
      { trait_type: 'Venue', value: ticket.event.venueName ?? 'TBD' },
      { trait_type: 'Seat', value: ticket.seatInfo ?? 'General Admission' },
    ],
  };
}
