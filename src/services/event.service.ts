import { customAlphabet } from 'nanoid';
import prisma from '../lib/prisma';
import type { EventCategory, EventStatus, TicketTierType } from '@prisma/client';
import { formatEvent, formatVouchEvent } from '../lib/formatters';

const genEventCode = customAlphabet('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 6);

// ─── List Events (public) ─────────────────────────────────────────────────────

export async function listEvents(filters: {
  category?: string;
  locationCity?: string;
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  priceMin?: number;
  priceMax?: number;
  page?: number;
  limit?: number;
}) {
  const { category, locationCity, search, dateFrom, dateTo, priceMin, priceMax, page = 1, limit = 20 } = filters;
  const skip = (page - 1) * Math.min(limit, 100);

  const where: any = {
    status: 'published',
    ...(category && { category: category as EventCategory }),
    ...(locationCity && { locationCity: { contains: locationCity, mode: 'insensitive' } }),
    ...(search && {
      OR: [
        { title: { contains: search, mode: 'insensitive' } },
        { description: { contains: search, mode: 'insensitive' } },
        { venueName: { contains: search, mode: 'insensitive' } },
      ],
    }),
    ...(dateFrom || dateTo ? {
      startsAt: {
        ...(dateFrom && { gte: new Date(dateFrom) }),
        ...(dateTo && { lte: new Date(dateTo) }),
      },
    } : { startsAt: { gte: new Date() } }),
  };

  const [events, total] = await Promise.all([
    prisma.event.findMany({
      where,
      skip,
      take: Math.min(limit, 100),
      orderBy: { startsAt: 'asc' },
      include: {
        organizer: {
          select: { businessName: true, businessLogoUrl: true },
        },
        ticketTiers: {
          orderBy: { price: 'asc' },
          take: 1,
        },
        _count: { select: { tickets: { where: { status: 'valid' } } } },
      },
    }),
    prisma.event.count({ where }),
  ]);

  return {
    events: events.map(formatEvent),
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
}

// ─── Get single event ─────────────────────────────────────────────────────────

export async function getEvent(id: string, userId?: string) {
  const event = await prisma.event.findUnique({
    where: { id },
    include: {
      organizer: {
        select: { businessName: true, businessLogoUrl: true, contactEmail: true },
      },
      ticketTiers: { orderBy: { price: 'asc' } },
      reviews: {
        include: { user: { select: { profile: true } } },
        orderBy: { createdAt: 'desc' },
        take: 10,
      },
      _count: { select: { tickets: true, reviews: true } },
    },
  });

  if (!event) throw Object.assign(new Error('Event not found'), { statusCode: 404 });
  if (event.status !== 'published') {
    if (!userId || event.organizerId !== userId) {
      throw Object.assign(new Error('Event not found'), { statusCode: 404 });
    }
  }

  const avgRating = event.reviews.length
    ? event.reviews.reduce((s, r) => s + r.rating, 0) / event.reviews.length
    : null;

  return formatEvent({ ...event, avgRating });
}

// ─── Create event ─────────────────────────────────────────────────────────────

export async function createEvent(organizerId: string, input: {
  title: string;
  description?: string;
  category?: string;
  coverImageUrl?: string;
  venueName?: string;
  venueAddress?: string;
  locationCity?: string;
  locationCountry?: string;
  startsAt: string;
  endsAt?: string;
  totalCapacity: number;
  settings?: Record<string, unknown>;
}) {
  const eventCode = genEventCode();

  const event = await prisma.event.create({
    data: {
      organizerId,
      title: input.title,
      description: input.description,
      category: (input.category as EventCategory) ?? 'other',
      coverImageUrl: input.coverImageUrl,
      venueName: input.venueName,
      venueAddress: input.venueAddress,
      locationCity: input.locationCity,
      locationCountry: input.locationCountry,
      startsAt: new Date(input.startsAt),
      endsAt: input.endsAt ? new Date(input.endsAt) : null,
      totalCapacity: input.totalCapacity,
      eventCode,
      settings: (input.settings ?? {}) as any,
      status: 'draft',
    },
    include: { ticketTiers: true },
  });

  return event;
}

// ─── Update event ─────────────────────────────────────────────────────────────

export async function updateEvent(eventId: string, organizerId: string, input: Partial<{
  title: string;
  description: string;
  category: string;
  coverImageUrl: string;
  venueName: string;
  venueAddress: string;
  locationCity: string;
  locationCountry: string;
  startsAt: string;
  endsAt: string;
  totalCapacity: number;
  settings: Record<string, unknown>;
}>) {
  const event = await prisma.event.findUnique({ where: { id: eventId } });
  if (!event) throw Object.assign(new Error('Event not found'), { statusCode: 404 });
  if (event.organizerId !== organizerId) throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
  if (event.status === 'cancelled') throw Object.assign(new Error('Cannot edit cancelled event'), { statusCode: 400 });

  return prisma.event.update({
    where: { id: eventId },
    data: {
      ...input,
      ...(input.category && { category: input.category as EventCategory }),
      ...(input.startsAt && { startsAt: new Date(input.startsAt) }),
      ...(input.endsAt && { endsAt: new Date(input.endsAt) }),
      ...(input.settings && { settings: input.settings as any }),
    } as any,
  });
}

// ─── Publish / Cancel event ───────────────────────────────────────────────────

export async function publishEvent(eventId: string, organizerId: string) {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    include: { ticketTiers: true },
  });
  if (!event) throw Object.assign(new Error('Event not found'), { statusCode: 404 });
  if (event.organizerId !== organizerId) throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
  if (!event.ticketTiers.length) {
    throw Object.assign(new Error('Add at least one ticket tier before publishing'), { statusCode: 400 });
  }

  return prisma.event.update({ where: { id: eventId }, data: { status: 'published' } });
}

export async function cancelEvent(eventId: string, organizerId: string, isAdmin = false) {
  const event = await prisma.event.findUnique({ where: { id: eventId } });
  if (!event) throw Object.assign(new Error('Event not found'), { statusCode: 404 });
  if (!isAdmin && event.organizerId !== organizerId) {
    throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
  }

  return prisma.event.update({ where: { id: eventId }, data: { status: 'cancelled' } });
}

// ─── Ticket tiers ─────────────────────────────────────────────────────────────

export async function createTicketTier(eventId: string, organizerId: string, input: {
  name: string;
  description?: string;
  tierType?: string;
  price: number;
  currency?: string;
  totalSupply: number;
  perks?: unknown[];
  saleStartsAt?: string;
  saleEndsAt?: string;
}) {
  const event = await prisma.event.findUnique({ where: { id: eventId } });
  if (!event) throw Object.assign(new Error('Event not found'), { statusCode: 404 });
  if (event.organizerId !== organizerId) throw Object.assign(new Error('Forbidden'), { statusCode: 403 });

  return prisma.ticketTier.create({
    data: {
      eventId,
      name: input.name,
      description: input.description,
      tierType: (input.tierType as TicketTierType) ?? 'general',
      price: input.price,
      currency: input.currency ?? 'USD',
      totalSupply: input.totalSupply,
      remainingSupply: input.totalSupply,
      perksJson: (input.perks ?? []) as any,
      saleStartsAt: input.saleStartsAt ? new Date(input.saleStartsAt) : null,
      saleEndsAt: input.saleEndsAt ? new Date(input.saleEndsAt) : null,
    },
  });
}

// ─── Event-scoped analytics ───────────────────────────────────────────────────

export async function getEventAnalytics(eventId: string, organizerId: string) {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    include: { _count: { select: { tickets: true } }, ticketTiers: true },
  });
  if (!event) throw Object.assign(new Error('Event not found'), { statusCode: 404 });

  const [ticketsByTier, recentTickets, usedCount, revenue] = await Promise.all([
    prisma.ticketTier.findMany({
      where: { eventId },
      include: { _count: { select: { tickets: true } } },
      orderBy: { price: 'asc' },
    }),
    prisma.ticket.findMany({
      where: { eventId },
      include: {
        owner: { include: { profile: { select: { displayName: true, avatarUrl: true } } } },
        ticketTier: { select: { name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 20,
    }),
    prisma.ticket.count({ where: { eventId, status: 'used' } }),
    prisma.payment.aggregate({
      where: { eventId, status: 'completed' },
      _sum: { amount: true },
      _count: true,
    }),
  ]);

  return {
    event: { id: event.id, title: event.title, startsAt: event.startsAt, status: event.status },
    summary: {
      totalCapacity: Number(event.totalCapacity),
      totalTicketsSold: event._count.tickets,
      ticketsValidated: usedCount,
      attendanceRate: event.totalCapacity > 0
        ? ((usedCount / Number(event.totalCapacity)) * 100).toFixed(1)
        : '0.0',
      totalRevenue: Number(revenue._sum.amount ?? 0),
      totalPayments: revenue._count,
    },
    ticketsByTier: ticketsByTier.map((t) => ({
      tierId: t.id,
      tierName: t.name,
      price: Number(t.price),
      totalSupply: t.totalSupply,
      remainingSupply: t.remainingSupply,
      sold: t._count.tickets,
    })),
    recentAttendees: recentTickets,
  };
}

// ─── Vouch-formatted organizer events ─────────────────────────────────────────

export async function getOrganizerEventsForVouch(organizerId: string) {
  const events = await prisma.event.findMany({
    where: {
      organizerId,
      status: { in: ['published', 'cancelled'] },
    },
    include: {
      _count: { select: { tickets: true } },
    },
    orderBy: { startsAt: 'desc' },
  });

  // Fetch validated counts for each event
  const validatedCounts = await Promise.all(
    events.map((e) => prisma.ticket.count({ where: { eventId: e.id, status: 'used' } }))
  );

  return events.map((e, i) =>
    formatVouchEvent(e, {
      ticketsSold: e._count.tickets,
      ticketsValidated: validatedCounts[i],
    })
  );
}

// ─── Organizer analytics ──────────────────────────────────────────────────────

export async function getOrganizerAnalytics(organizerId: string, period = 30) {
  const since = new Date(Date.now() - period * 24 * 60 * 60 * 1000);

  const [events, recentTickets, revenue] = await Promise.all([
    prisma.event.findMany({
      where: { organizerId },
      include: { _count: { select: { tickets: true } }, ticketTiers: true },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.ticket.findMany({
      where: {
        event: { organizerId },
        createdAt: { gte: since },
      },
      include: { ticketTier: true, event: { select: { title: true } } },
      orderBy: { createdAt: 'desc' },
      take: 50,
    }),
    prisma.payment.aggregate({
      where: {
        eventId: { in: await prisma.event.findMany({ where: { organizerId }, select: { id: true } }).then(es => es.map(e => e.id)) },
        status: 'completed',
        createdAt: { gte: since },
      },
      _sum: { amount: true },
      _count: true,
    }),
  ]);

  const totalRevenue = events.reduce((sum, e) => {
    const sold = e._count.tickets;
    const price = Number(e.ticketTiers[0]?.price ?? 0);
    return sum + sold * price;
  }, 0);

  return {
    summary: {
      totalEvents: events.length,
      activeEvents: events.filter((e) => e.status === 'published').length,
      totalTicketsSold: events.reduce((s, e) => s + e._count.tickets, 0),
      totalRevenue,
      periodRevenue: Number(revenue._sum?.amount ?? 0),
      periodPayments: revenue._count,
    },
    events: events.slice(0, 10),
    recentTickets: recentTickets.slice(0, 20),
  };
}

// ─── Attendees ────────────────────────────────────────────────────────────────

export async function getEventAttendees(eventId: string, organizerId: string, page = 1, limit = 50) {
  const event = await prisma.event.findUnique({ where: { id: eventId } });
  if (!event || event.organizerId !== organizerId) {
    throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
  }

  const [attendees, total] = await Promise.all([
    prisma.ticket.findMany({
      where: { eventId },
      skip: (page - 1) * limit,
      take: limit,
      include: {
        owner: { include: { profile: true } },
        ticketTier: { select: { name: true } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.ticket.count({ where: { eventId } }),
  ]);

  return {
    attendees,
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    checkedIn: await prisma.ticket.count({ where: { eventId, status: 'used' } }),
  };
}
