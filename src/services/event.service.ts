import { saleSummary, validateWindow, validateCapacity } from '../lib/sale-window';
import { assertTicketOptions } from './ticket-options';
import { cooldownHours } from '../lib/transfer-window';
import { customAlphabet } from 'nanoid';
import prisma from '../lib/prisma';
import { Prisma, type EventCategory, type TicketTierType } from '@prisma/client';
import { formatEvent, formatVouchEvent } from '../lib/formatters';

const genEventCode = customAlphabet('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 6);

// ─── List Events (public) ─────────────────────────────────────────────────────

export async function upcomingEventCounts() {
  const upcoming = { status: 'published', startsAt: { gte: new Date() } } as const;
  const [events, organizers] = await prisma.$transaction([
    prisma.event.count({ where: upcoming }),
    prisma.organizerProfile.count({ where: { events: { some: upcoming } } }),
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  return { events, organizers };
}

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
  const now = new Date();

  const where: any = {
    status: 'published',
    ...(category && { category: category as EventCategory }),
    ...((priceMin !== undefined || priceMax !== undefined) && {
      AND: [{ startsAt: { gt: now } }, { ticketTiers: { some: {
        remainingSupply: { gt: 0 },
        price: { gte: priceMin, lte: priceMax },
        AND: [{ OR: [{ saleStartsAt: null }, { saleStartsAt: { lte: now } }] },
          { OR: [{ saleEndsAt: null }, { saleEndsAt: { gt: now } }] }],
      } } }],
    }),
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
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      include: {
        organizer: {
          select: { businessName: true, businessLogoUrl: true, verificationStatus: true },
        },
        ticketTiers: {
          orderBy: { price: 'asc' },
        },
        _count: { select: { tickets: { where: { status: { in: ['valid', 'used'] } } }, waitlist: true } },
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
        select: { businessName: true, businessLogoUrl: true, contactEmail: true, verificationStatus: true },
      },
      ticketTiers: { orderBy: { price: 'asc' } },
      reviews: {
        include: { user: { select: { profile: true } } },
        orderBy: { createdAt: 'desc' },
        take: 10,
      },
      _count: { select: { tickets: { where: { status: { in: ['valid', 'used'] } } }, reviews: true, waitlist: true } },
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

  const resale = await prisma.marketplaceListing.aggregate({
    where: {
      status: 'active',
      ticket: { eventId: id, status: 'valid', event: { status: 'published', startsAt: { gt: new Date() } } },
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    },
    _count: true,
    _min: { askingPrice: true },
  });
  return {
    ...formatEvent({ ...event, avgRating }),
    resaleAvailable: resale._count,
    resaleFromPrice: resale._min.askingPrice ? Number(resale._min.askingPrice) : undefined,
  };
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
  return prisma.event.create({ data: eventCreateData(organizerId, input), include: { ticketTiers: true } });
}

function eventCreateData(organizerId: string, input: Parameters<typeof createEvent>[1]) {
  return {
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
    eventCode: genEventCode(),
    settings: (input.settings ?? {}) as any,
  };
}

export async function createPublishedEvent(organizerId: string, input: Parameters<typeof createEvent>[1] & {
  ticketDesign?: { design: Record<string, unknown>; artwork: Buffer };
  tiers: Array<{ name: string; description?: string; price: number; currency: string; totalSupply: number;
    tierType?: TicketTierType; saleStartsAt?: string; saleEndsAt?: string; perks?: unknown[] }>;
}) {
  if (new Date(input.startsAt) <= new Date() || (input.endsAt && new Date(input.endsAt) <= new Date(input.startsAt))) {
    throw Object.assign(new Error('Enter a future start time and an end time after the start'), { statusCode: 400 });
  }
  for (const tier of input.tiers) validateWindow(tier, new Date(input.startsAt));
  if (input.tiers.reduce((sum, tier) => sum + tier.totalSupply, 0) !== input.totalCapacity) {
    throw Object.assign(new Error('Ticket tier quantities must match the event capacity'), { statusCode: 400 });
  }
  assertTicketOptions(input.tiers);
  return prisma.$transaction(async tx => {
    const event = await tx.event.create({
      data: {
        ...eventCreateData(organizerId, input),
        status: 'published',
        ticketDesign: input.ticketDesign ? { create: {
          design: input.ticketDesign.design as Prisma.InputJsonObject,
          artwork: input.ticketDesign.artwork,
        } } : undefined,
        ticketTiers: { create: input.tiers.map(({ perks, ...tier }) => ({
          ...tier, remainingSupply: tier.totalSupply, perksJson: (perks ?? []) as Prisma.InputJsonValue,
        })) },
      },
      include: { ticketTiers: { orderBy: { price: 'asc' } }, organizer: true },
    });
    const followers = await tx.organizerFollow.findMany({ where: { organizerId }, select: { userId: true } });
    if (followers.length) await tx.notification.createMany({
      data: followers.map(({ userId }) => ({
        userId, type: 'event_published', title: 'New event from an organizer you follow',
        body: event.title, dataJson: { eventId: event.id },
      })),
    });
    await tx.organizerProfile.update({
      where: { id: organizerId }, data: { eventDraft: Prisma.DbNull },
    });
    return formatEvent(event);
  });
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
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM events WHERE id = ${eventId} FOR UPDATE`;
    const event = await tx.event.findUnique({ where: { id: eventId }, include: { ticketTiers: true } });
    if (!event) throw Object.assign(new Error('Event not found'), { statusCode: 404 });
    if (event.organizerId !== organizerId) throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
    if (event.status === 'cancelled') throw Object.assign(new Error('Cannot edit cancelled event'), { statusCode: 400 });

    if (input.totalCapacity !== undefined) {
      validateCapacity(input.totalCapacity, event.ticketTiers.reduce((sum, tier) => sum + tier.totalSupply, 0));
    }
    const start = input.startsAt ? new Date(input.startsAt) : event.startsAt;
    const end = input.endsAt ? new Date(input.endsAt) : event.endsAt;
    if ((input.startsAt && start <= new Date()) || ((input.startsAt || input.endsAt) && end && end <= start)) {
      throw Object.assign(new Error('Check the event start and end times'), { statusCode: 400 });
    }
    if (input.startsAt) for (const tier of event.ticketTiers) validateWindow(tier, start, false);
    if (input.settings && event.settings && typeof event.settings === 'object' && !Array.isArray(event.settings)) {
      input.settings = { ...event.settings, ...input.settings };
    }
    if (input.settings && event.status === 'published') {
      const previous = cooldownHours(event.settings);
      if ('transferCooldownHours' in input.settings && input.settings.transferCooldownHours !== previous) {
        throw Object.assign(new Error('The transfer cooldown is fixed at publication'), { statusCode: 409 });
      }
      if (previous) input.settings.transferCooldownHours = previous;
    }
    return tx.event.update({
      where: { id: eventId },
      data: {
        ...input,
        ...(input.category && { category: input.category as EventCategory }),
        ...(input.startsAt && { startsAt: new Date(input.startsAt) }),
        ...(input.endsAt && { endsAt: new Date(input.endsAt) }),
        ...(input.settings && { settings: input.settings as any }),
      } as any,
    });
  });
}

// ─── Publish / Cancel event ───────────────────────────────────────────────────

export async function publishEvent(eventId: string, organizerId: string) {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM events WHERE id = ${eventId} FOR UPDATE`;
    const event = await tx.event.findUnique({
      where: { id: eventId },
      include: { ticketTiers: true },
    });
    if (!event) throw Object.assign(new Error('Event not found'), { statusCode: 404 });
    if (event.organizerId !== organizerId) throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
    if (!event.ticketTiers.length) {
      throw Object.assign(new Error('Add at least one ticket tier before publishing'), { statusCode: 400 });
    }

    if (event.status === 'cancelled' || event.startsAt <= new Date()) {
      throw Object.assign(new Error('Cannot publish a cancelled or past event'), { statusCode: 409 });
    }
    if (event.endsAt && event.endsAt <= event.startsAt) throw Object.assign(new Error('Invalid event end time'), { statusCode: 400 });
    if (event.status === 'published') return tx.event.findUniqueOrThrow({ where: { id: eventId } });
    for (const tier of event.ticketTiers) validateWindow(tier, event.startsAt);
    validateCapacity(event.totalCapacity, event.ticketTiers.reduce((sum, tier) => sum + tier.totalSupply, 0));
    assertTicketOptions(event.ticketTiers);
    return tx.event.update({ where: { id: eventId }, data: { status: 'published' } });
  });
}

export async function cancelEvent(eventId: string, organizerId: string, isAdmin = false) {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM events WHERE id = ${eventId} FOR UPDATE`;
    const event = await tx.event.findUnique({ where: { id: eventId } });
    if (!event) throw Object.assign(new Error('Event not found'), { statusCode: 404 });
    if (!isAdmin && event.organizerId !== organizerId) {
      throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
    }

    const [pendingPrimary, pendingResale] = await Promise.all([
      tx.smileTicketCheckout.count({ where: { eventId, payment: { status: 'pending' } } }),
      tx.smileResaleCheckout.count({ where: { payment: { eventId }, resolvedAt: null } }),
    ]);
    if (pendingPrimary || pendingResale) {
      throw Object.assign(new Error('Reconcile pending ticket checkouts before cancelling this event'), { statusCode: 409 });
    }
    return tx.event.update({ where: { id: eventId }, data: { status: 'cancelled' } });
  });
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
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM events WHERE id = ${eventId} FOR UPDATE`;
    const event = await tx.event.findUnique({ where: { id: eventId } });
    if (!event) throw Object.assign(new Error('Event not found'), { statusCode: 404 });
    if (event.organizerId !== organizerId) throw Object.assign(new Error('Forbidden'), { statusCode: 403 });

    if (event.status === 'cancelled') throw Object.assign(new Error('Cannot edit cancelled event'), { statusCode: 409 });
    validateWindow(input, event.startsAt);
    const inventory = await tx.ticketTier.aggregate({ where: { eventId }, _sum: { totalSupply: true } });
    validateCapacity(event.totalCapacity, (inventory._sum.totalSupply ?? 0) + input.totalSupply);
    if (event.status === 'published') assertTicketOptions([input]);
    return tx.ticketTier.create({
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
        owner: { select: { email: true, profile: { select: { displayName: true, avatarUrl: true } } } },
        ticketTier: { select: { name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 20,
    }),
    prisma.ticket.count({ where: { eventId, status: 'used' } }),
    prisma.payment.aggregate({
      where: { eventId, recipientId: event.organizerId, status: 'completed', currency: 'USD', smileResaleCheckout: null },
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
      ...saleSummary([t], event.startsAt, new Date()),
      saleEndsAt: t.saleEndsAt,
      tierId: t.id,
      tierName: t.name,
      price: Number(t.price),
      totalSupply: t.totalSupply,
      remainingSupply: t.remainingSupply,
      sold: t._count.tickets,
    })),
    recentAttendees: recentTickets.map(ticket => ({ id: ticket.id, status: ticket.status, owner: ticket.owner, ticketTier: ticket.ticketTier })),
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

  const eventIds = await prisma.event.findMany({ where: { organizerId }, select: { id: true } });
  const receipts = { eventId: { in: eventIds.map(row => row.id) }, recipientId: organizerId,
    status: 'completed' as const, currency: 'USD', smileResaleCheckout: null };
  const [events, recentTickets, revenue, lifetime] = await Promise.all([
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
        ...receipts,
        createdAt: { gte: since },
      },
      _sum: { amount: true },
      _count: true,
    }),
    prisma.payment.aggregate({ where: receipts, _sum: { amount: true } }),
  ]);

  const totalRevenue = Number(lifetime._sum.amount ?? 0);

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
        owner: { select: { email: true, profile: { select: { displayName: true } } } },
        ticketTier: { select: { name: true } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.ticket.count({ where: { eventId } }),
  ]);

  return {
    attendees: attendees.map(ticket => ({
      id: ticket.id, status: ticket.status, ticketCode: ticket.id,
      owner: ticket.owner, ticketTier: ticket.ticketTier,
    })),
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    checkedIn: await prisma.ticket.count({ where: { eventId, status: 'used' } }),
  };
}

export async function listAccountWaitlist(userId: string) {
  const entries = await prisma.waitlistEntry.findMany({
    where: { userId, event: { status: 'published', startsAt: { gt: new Date() } } },
    include: { event: true },
    orderBy: { createdAt: 'desc' },
  });
  return Promise.all(entries.map(async entry => {
    const event = formatEvent(entry.event);
    const ahead = await prisma.waitlistEntry.count({
      where: {
        eventId: entry.eventId,
        OR: [{ createdAt: { lt: entry.createdAt } }, { createdAt: entry.createdAt, id: { lt: entry.id } }],
      },
    });
    return {
      eventId: entry.eventId,
      position: ahead + 1,
      joinedAt: entry.createdAt.getTime(),
      eventTitle: event.title,
      eventDate: event.date,
      eventLocation: event.location ?? '',
      eventImage: event.image ?? undefined,
    };
  }));
}

export async function joinAccountWaitlist(eventId: string, userId: string, email: string) {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM events WHERE id = ${eventId} FOR UPDATE`;
    const event = await tx.event.findFirst({
      where: { id: eventId, status: 'published', startsAt: { gt: new Date() } },
    });
    if (!event) throw Object.assign(new Error('Event not found'), { statusCode: 404 });
    const entry = await tx.waitlistEntry.upsert({
      where: { eventId_email: { eventId, email } },
      create: { eventId, email, userId },
      update: { userId },
    });
    const eventInfo = formatEvent(event);
    const ahead = await tx.waitlistEntry.count({
      where: {
        eventId,
        OR: [{ createdAt: { lt: entry.createdAt } }, { createdAt: entry.createdAt, id: { lt: entry.id } }],
      },
    });
    return {
      eventId,
      position: ahead + 1,
      joinedAt: entry.createdAt.getTime(),
      eventTitle: eventInfo.title,
      eventDate: eventInfo.date,
      eventLocation: eventInfo.location ?? '',
      eventImage: eventInfo.image ?? undefined,
    };
  });
}

export async function listOrganizerInventory(organizerId: string, page: number, limit: number) {
  const where = { organizerId };
  const [events, total] = await Promise.all([
    prisma.event.findMany({
      where, skip: (page - 1) * limit, take: limit,
      orderBy: [{ startsAt: 'desc' }, { id: 'desc' }],
      include: {
        ticketTiers: { orderBy: { price: 'asc' } },
        _count: { select: { waitlist: true, tickets: { where: { status: { in: ['valid', 'used'] } } } } },
      },
    }),
    prisma.event.count({ where }),
  ]);
  return { events: events.map(formatEvent), totalPages: Math.ceil(total / limit) };
}
