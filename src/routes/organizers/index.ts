import { FastifyInstance } from 'fastify';
import { Prisma } from '@prisma/client';
import prisma from '../../lib/prisma';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate';
import { requireRole } from '../../middleware/requireRole';
import * as userService from '../../services/user.service';
import * as eventService from '../../services/event.service';
import * as paymentService from '../../services/payment.service';
import { createOrganizerVoucher, listOrganizerVouchers, disableOrganizerVoucher } from '../../services/voucher.service';

export default async function organizerRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', authenticate);

  // Voucher management is scoped to the authenticated organizer, never a client-supplied owner.
  fastify.get('/me/vouchers', { preHandler: requireRole('organizer', 'admin') }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    return { vouchers: await listOrganizerVouchers(request.user!.sub) };
  });
  fastify.post('/me/vouchers', { preHandler: requireRole('organizer', 'admin'), config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const voucher = await createOrganizerVoucher(request.user!.sub, request.body);
    return reply.status(201).send(voucher);
  });
  fastify.post('/me/vouchers/:id/disable', { preHandler: requireRole('organizer', 'admin') }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const { id } = z.object({ id: z.string().min(1).max(128) }).parse(request.params);
    return disableOrganizerVoucher(request.user!.sub, id);
  });

  fastify.get('/me/pro-interest', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const record = await prisma.organizerProInterest.findUnique({ where: { userId: request.user!.sub } });
    return { interested: !!record };
  });

  fastify.put('/me/pro-interest', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const { interested } = z.object({ interested: z.boolean() }).strict().parse(request.body);
    const userId = request.user!.sub;
    if (interested) {
      await prisma.organizerProInterest.createMany({ data: [{ userId }], skipDuplicates: true });
    } else {
      await prisma.organizerProInterest.deleteMany({ where: { userId } });
    }
    return { interested };
  });

  // POST /organizers/apply
  fastify.post('/apply', async (request, reply) => {
    const { businessName } = z.object({ businessName: z.string().trim().min(2).max(120) }).parse(request.body);
    const result = await userService.applyForOrganizer(request.user!.sub, businessName);
    return reply.status(202).send(result);
  });

  // GET /organizers/me/profile
  fastify.get('/me/profile', { preHandler: requireRole('organizer', 'admin') }, async (request) => {
    return userService.getOrganizerProfile(request.user!.sub);
  });

  // PUT /organizers/me/profile
  fastify.put('/me/profile', { preHandler: requireRole('organizer', 'admin') }, async (request) => {
    const schema = z.object({
      businessName: z.string().trim().min(2).max(120).optional(),
      paynowMerchantId: z.string().optional(),
      contactEmail: z.string().email().optional(),
      contactPhone: z.string().optional(),
      tonWalletAddress: z.string().optional(),
      bankDetails: z.record(z.unknown()).optional(),
    });
    return userService.updateOrganizerProfile(request.user!.sub, schema.parse(request.body));
  });

  fastify.get('/me/event-draft', { preHandler: requireRole('organizer', 'admin') }, async request => {
    const profile = await prisma.organizerProfile.findUnique({
      where: { id: request.user!.sub }, select: { eventDraft: true },
    });
    return { draft: profile?.eventDraft ?? null };
  });

  fastify.put('/me/event-draft', { preHandler: requireRole('organizer', 'admin') }, async (request, reply) => {
    const draft = z.object({
      currentStep: z.number().int().min(1).max(6),
      eventData: z.record(z.string()).refine(value => JSON.stringify(value).length <= 12_000),
      ticketDesign: z.record(z.unknown()),
      generationConfig: z.record(z.unknown()),
      ticketFeatures: z.record(z.unknown()),
      pricingData: z.record(z.unknown()),
    }).parse(request.body);
    await prisma.organizerProfile.update({
      where: { id: request.user!.sub }, data: { eventDraft: draft as Prisma.InputJsonValue },
    });
    return reply.status(204).send();
  });

  fastify.delete('/me/event-draft', { preHandler: requireRole('organizer', 'admin') }, async (request, reply) => {
    await prisma.organizerProfile.updateMany({
      where: { id: request.user!.sub }, data: { eventDraft: Prisma.DbNull },
    });
    return reply.status(204).send();
  });

  fastify.get('/me/events', { preHandler: requireRole('organizer', 'admin') }, async request => {
    const { page, limit } = z.object({
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(50),
    }).parse(request.query);
    return eventService.listOrganizerInventory(request.user!.sub, page, limit);
  });

  // GET /organizers/me/analytics
  fastify.get('/me/analytics', { preHandler: requireRole('organizer', 'admin') }, async (request) => {
    const { period } = z.object({ period: z.coerce.number().default(30) }).parse(request.query);
    return eventService.getOrganizerAnalytics(request.user!.sub, period);
  });

  // GET /organizers/me/revenue
  fastify.get('/me/revenue', { preHandler: requireRole('organizer', 'admin') }, async (request) => {
    return paymentService.getOrganizerPayouts(request.user!.sub);
  });

  // POST /organizers/me/payouts/request
  fastify.post('/me/payouts/request', { preHandler: requireRole('organizer', 'admin') }, async (request) => {
    const schema = z.object({
      amount: z.number().positive(),
      method: z.enum(['ton_wallet', 'bank_transfer']),
      notes: z.string().max(500).optional(),
    });
    return paymentService.requestPayout(request.user!.sub, schema.parse(request.body));
  });
}
