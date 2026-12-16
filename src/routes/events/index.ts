import { assertTicketOptions } from '../../services/ticket-options';
import prisma from '../../lib/prisma';
import { ticketDesignSchema } from '../../lib/ticket-artwork';
import { onSale, validateWindow, validateCapacity } from '../../lib/sale-window';
import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, optionalAuthenticate } from '../../middleware/authenticate';
import { requireRole } from '../../middleware/requireRole';
import * as eventService from '../../services/event.service';
import { claimFreeTickets, getTicketPurchaseStatus } from '../../services/ticket.service';

const createEventSchema = z.object({
  title: z.string().min(3).max(200),
  description: z.string().max(5000).optional(),
  category: z.enum(['music','sports','arts','tech','food','business','education','charity','other']).optional(),
  coverImageUrl: z.string().url().optional(),
  venueName: z.string().max(200).optional(),
  venueAddress: z.string().max(500).optional(),
  locationCity: z.string().max(100).optional(),
  locationCountry: z.string().max(100).optional(),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime().optional(),
  totalCapacity: z.number().int().positive(),
  settings: z.object({
    purchaseLimitPerAccount: z.number().int().positive().optional(),
    transferCooldownHours: z.number().int().positive().max(2147483647).optional(),
  }).passthrough().optional(),
});

const tierSchema = z.object({
  name: z.string().min(1).max(100),
  description: z.string().max(500).optional(),
  tierType: z.enum(['general','vip','early_bird','group','student']).optional(),
  price: z.number().nonnegative().max(99999999.99).multipleOf(0.01),
  currency: z.literal('USD').default('USD'),
  totalSupply: z.number().int().positive(),
  perks: z.array(z.unknown()).optional(),
  saleStartsAt: z.string().datetime().optional(),
  saleEndsAt: z.string().datetime().optional(),
});

// ─── Helper: assert caller owns or can admin an event ─────────────────────────
async function assertEventOwner(eventId: string, userId: string, role: string) {
  const prisma = (await import('../../lib/prisma')).default;
  const event = await prisma.event.findUnique({ where: { id: eventId } });
  if (!event) throw Object.assign(new Error('Event not found'), { statusCode: 404 });
  if (role !== 'admin' && event.organizerId !== userId) {
    throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
  }
  return event;
}

export default async function eventRoutes(fastify: FastifyInstance) {
  fastify.get('/upcoming-counts', async (_request, reply) => {
    reply.header('Cache-Control', 'public, max-age=60');
    return eventService.upcomingEventCounts();
  });

  // GET /events — public
  fastify.get('/', { preHandler: optionalAuthenticate }, async (request) => {
    const filters = z.object({
      category: z.string().optional(),
      locationCity: z.string().optional(),
      search: z.string().optional(),
      dateFrom: z.string().optional(),
      dateTo: z.string().optional(),
      priceMin: z.coerce.number().optional(),
      priceMax: z.coerce.number().optional(),
      page: z.coerce.number().default(1),
      limit: z.coerce.number().default(20),
    }).parse(request.query);
    return eventService.listEvents(filters);
  });

  // GET /events/:id — public
  fastify.get('/:id', { preHandler: optionalAuthenticate }, async (request) => {
    const { id } = request.params as { id: string };
    return eventService.getEvent(id, request.user?.sub);
  });

  // POST /events — organizer+
  fastify.post('/', { preHandler: [authenticate, requireRole('organizer', 'admin')] }, async (request, reply) => {
    const input = createEventSchema.parse(request.body);
    const event = await eventService.createEvent(request.user!.sub, input);
    return reply.status(201).send(event);
  });

  fastify.get('/:id/ticket-artwork.png', async (request, reply) => {
    const { id } = request.params as { id: string };
    const art = await prisma.eventTicketDesign.findFirst({
      where: { eventId: id, event: { status: 'published' } }, select: { artwork: true },
    });
    if (!art) return reply.code(404).send({ error: 'Artwork unavailable' });
    return reply.type('image/png').header('X-Content-Type-Options', 'nosniff')
      .header('Cache-Control', 'public, max-age=300').send(Buffer.from(art.artwork));
  });

  fastify.post('/publish', { bodyLimit: 3 * 1024 * 1024, preHandler: [authenticate, requireRole('organizer', 'admin')] }, async (request, reply) => {
    const input = createEventSchema.extend({ ticketDesign: ticketDesignSchema.optional(), tiers: z.array(tierSchema).min(1).max(50) }).parse(request.body);
    const event = await eventService.createPublishedEvent(request.user!.sub, input);
    return reply.status(201).send(event);
  });

  fastify.get('/:id/purchase-status', { preHandler: authenticate }, async request => {
    const { id } = request.params as { id: string };
    return getTicketPurchaseStatus(id, request.user!.sub);
  });

  fastify.post('/:id/claim', { preHandler: authenticate }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const input = z.object({
      ticketTierId: z.string().min(1),
      quantity: z.number().int().min(1).max(10),
      checkoutKey: z.string().regex(/^[a-zA-Z0-9_-]{16,128}$/),
    }).parse(request.body);
    return reply.status(201).send(await claimFreeTickets({ ...input, eventId: id, userId: request.user!.sub }));
  });

  // PUT /events/:id — must own the event
  fastify.put('/:id', { preHandler: [authenticate, requireRole('organizer', 'admin')] }, async (request) => {
    const { id } = request.params as { id: string };
    await assertEventOwner(id, request.user!.sub, request.user!.role);
    return eventService.updateEvent(id, request.user!.sub, createEventSchema.partial().strict().parse(request.body));
  });

  // POST /events/:id/publish — must own the event
  fastify.post('/:id/publish', { preHandler: [authenticate, requireRole('organizer', 'admin')] }, async (request) => {
    const { id } = request.params as { id: string };
    await assertEventOwner(id, request.user!.sub, request.user!.role);
    return eventService.publishEvent(id, request.user!.sub);
  });

  // POST /events/:id/cancel — must own or be admin
  fastify.post('/:id/cancel', { preHandler: authenticate }, async (request) => {
    const { id } = request.params as { id: string };
    const isAdmin = request.user!.role === 'admin';
    return eventService.cancelEvent(id, request.user!.sub, isAdmin);
  });

  // GET /events/:id/attendees — must own the event
  fastify.get('/:id/attendees', { preHandler: [authenticate, requireRole('organizer', 'admin')] }, async (request) => {
    const { id } = request.params as { id: string };
    const { page, limit } = z.object({ page: z.coerce.number().default(1), limit: z.coerce.number().default(50) }).parse(request.query);
    return eventService.getEventAttendees(id, request.user!.sub, page, limit);
  });

  // GET /events/:id/analytics — must own the event (scoped to this event)
  fastify.get('/:id/analytics', { preHandler: [authenticate, requireRole('organizer', 'admin')] }, async (request) => {
    const { id } = request.params as { id: string };
    await assertEventOwner(id, request.user!.sub, request.user!.role);
    return eventService.getEventAnalytics(id, request.user!.sub);
  });

  // ─── Ticket Tiers ──────────────────────────────────────────────────────────

  // GET /events/:id/tiers — public
  fastify.get('/:id/tiers', async (request) => {
    const { id } = request.params as { id: string };
    const prisma = (await import('../../lib/prisma')).default;
    const now = new Date();
    const tiers = await prisma.ticketTier.findMany({
      where: { eventId: id, event: { status: 'published', startsAt: { gt: now } } }, orderBy: { price: 'asc' },
    });
    return { tiers: tiers.filter(tier => onSale(tier, now)) };
  });

  // POST /events/:id/tiers — must own the event
  fastify.post('/:id/tiers', { preHandler: [authenticate, requireRole('organizer', 'admin')] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    await assertEventOwner(id, request.user!.sub, request.user!.role);
    const input = tierSchema.parse(request.body);
    const tier = await eventService.createTicketTier(id, request.user!.sub, input);
    return reply.status(201).send(tier);
  });

  // PUT /events/:id/tiers/:tierId — must own the event
  fastify.put('/:id/tiers/:tierId', { preHandler: [authenticate, requireRole('organizer', 'admin')] }, async (request) => {
    const { id, tierId } = request.params as { id: string; tierId: string };
    await assertEventOwner(id, request.user!.sub, request.user!.role);
    const input = tierSchema.partial().parse(request.body);
    const prisma = (await import('../../lib/prisma')).default;
    return prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM events WHERE id = ${id} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM ticket_tiers WHERE id = ${tierId} FOR UPDATE`;
      const tier = await tx.ticketTier.findFirst({ where: { id: tierId, eventId: id } });
      if (!tier) throw Object.assign(new Error('Tier not found for this event'), { statusCode: 404 });
      const event = await tx.event.findUniqueOrThrow({ where: { id } });
      if (event.status === 'cancelled') throw Object.assign(new Error('Cannot edit cancelled event'), { statusCode: 409 });
      if (input.saleStartsAt || input.saleEndsAt || input.tierType) validateWindow({ ...tier, ...input }, event.startsAt);
      if (input.totalSupply !== undefined) {
        const other = await tx.ticketTier.aggregate({ where: { eventId: id, id: { not: tierId } }, _sum: { totalSupply: true } });
        validateCapacity(event.totalCapacity, (other._sum.totalSupply ?? 0) + input.totalSupply);
      }
      if (input.price !== undefined || input.currency !== undefined) {
        if (event.status === 'published') {
          assertTicketOptions([{ price: input.price ?? tier.price, currency: input.currency ?? tier.currency }]);
        }
      }
      const { totalSupply, perks, ...updates } = input;
      const remainingSupply = totalSupply === undefined ? undefined : totalSupply - (tier.totalSupply - tier.remainingSupply);
      if (remainingSupply !== undefined && remainingSupply < 0) {
        throw Object.assign(new Error('Capacity cannot fall below issued or reserved tickets'), { statusCode: 409 });
      }
      if (perks !== undefined && !perks.every(perk => typeof perk === 'string')) {
        throw Object.assign(new Error('Ticket perks must be text'), { statusCode: 400 });
      }
      return tx.ticketTier.update({
        where: { id: tierId },
        data: { ...updates, totalSupply, remainingSupply, ...(perks !== undefined && { perksJson: perks as string[] }) },
      });
    });
  });

  // DELETE /events/:id/tiers/:tierId — must own the event
  fastify.delete('/:id/tiers/:tierId', { preHandler: [authenticate, requireRole('organizer', 'admin')] }, async (request, reply) => {
    const { id, tierId } = request.params as { id: string; tierId: string };
    await assertEventOwner(id, request.user!.sub, request.user!.role);
    const prisma = (await import('../../lib/prisma')).default;
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM events WHERE id = ${id} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM ticket_tiers WHERE id = ${tierId} FOR UPDATE`;
      const tier = await tx.ticketTier.findFirst({
        where: { id: tierId, eventId: id }, include: { event: { select: { status: true } } },
      });
      if (!tier) throw Object.assign(new Error('Tier not found for this event'), { statusCode: 404 });
      if (tier.totalSupply > tier.remainingSupply) {
        throw Object.assign(new Error('Cannot delete a tier with issued or reserved tickets'), { statusCode: 400 });
      }
      if (tier.event.status === 'published' && await tx.ticketTier.count({ where: { eventId: id } }) <= 1) {
        throw Object.assign(new Error('Keep at least one tier on a published event'), { statusCode: 409 });
      }
      await tx.ticketTier.delete({ where: { id: tierId } });
    });
    return reply.status(204).send();
  });

  // ─── Reviews & Waitlist ────────────────────────────────────────────────────

  fastify.get('/:id/reviews', async (request) => {
    const { id } = request.params as { id: string };
    const prisma = (await import('../../lib/prisma')).default;
    return prisma.eventReview.findMany({
      where: { eventId: id },
      include: { user: { include: { profile: { select: { displayName: true, avatarUrl: true } } } } },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  });

  fastify.post('/:id/reviews', { preHandler: authenticate }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const { rating, comment } = z.object({
      rating: z.number().int().min(1).max(5),
      comment: z.string().max(1000).optional(),
    }).parse(request.body);

    // Must have attended (have a used ticket for this event) to review
    const prisma = (await import('../../lib/prisma')).default;
    const attended = await prisma.ticket.findFirst({
      where: { eventId: id, ownerId: request.user!.sub, status: 'used' },
    });
    if (!attended) {
      throw Object.assign(new Error('You can only review events you have attended'), { statusCode: 403 });
    }

    const review = await prisma.eventReview.upsert({
      where: { eventId_userId: { eventId: id, userId: request.user!.sub } },
      create: { eventId: id, userId: request.user!.sub, rating, comment },
      update: { rating, comment },
    });
    return reply.status(201).send(review);
  });


  fastify.get('/waitlist', { preHandler: authenticate }, async request => {
    return eventService.listAccountWaitlist(request.user!.sub);
  });

  fastify.post('/:id/waitlist/member', { preHandler: authenticate }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const { sub, email } = request.user!;
    return reply.status(201).send(await eventService.joinAccountWaitlist(id, sub, email));
  });

  fastify.delete('/:id/waitlist/member', { preHandler: authenticate }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const prisma = (await import('../../lib/prisma')).default;
    await prisma.waitlistEntry.deleteMany({ where: { eventId: id, userId: request.user!.sub } });
    return reply.status(204).send();
  });

  fastify.post('/:id/waitlist', { preHandler: optionalAuthenticate }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const { email, ticketTierId } = z.object({
      email: z.string().email(),
      ticketTierId: z.string().optional(),
    }).parse(request.body);
    const prisma = (await import('../../lib/prisma')).default;
    await prisma.waitlistEntry.upsert({
      where: { eventId_email: { eventId: id, email } },
      create: { eventId: id, email, userId: request.user?.sub, ticketTierId },
      update: {},
    });
    return reply.status(201).send({ message: 'Added to waitlist' });
  });
}
