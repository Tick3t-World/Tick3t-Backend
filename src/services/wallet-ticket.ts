import { createHash } from 'node:crypto';
import prisma from '../lib/prisma';

export async function getEligibleTicket(ticketId: string, ownerId: string) {
  const ticket = await prisma.ticket.findFirst({
    where: {
      id: ticketId, ownerId, status: 'valid', category: 'concert',
      event: { status: 'published', OR: [{ endsAt: null }, { endsAt: { gt: new Date() } }] },
      NOT: { listing: { is: { status: 'reserved' } } },
    },
    select: {
      id: true, eventId: true, qrCodeSecret: true, seatInfo: true,
      event: { select: { title: true, startsAt: true, endsAt: true, venueName: true, venueAddress: true, locationCity: true } },
      ticketTier: { select: { name: true } },
    },
  });
  if (!ticket) throw Object.assign(new Error('This ticket is unavailable for Wallet'), { statusCode: 404 });
  return ticket;
}

export function serialNumber(ticket: Awaited<ReturnType<typeof getEligibleTicket>>) {
  return createHash('sha256').update(ticket.qrCodeSecret).digest('hex');
}
