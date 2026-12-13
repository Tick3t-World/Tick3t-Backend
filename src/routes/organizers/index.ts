import { config } from '../../config';
import { uploadImage } from '../../lib/storage';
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

  fastify.get('/me/events/:id/ticket-design', { preHandler: requireRole('organizer', 'admin') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const result = await prisma.eventTicketDesign.findFirst({
      where: { eventId: id, event: { organizerId: request.user!.sub } }, select: { design: true },
    });
    reply.header('Cache-Control', 'no-store');
    if (!result) return reply.code(404).send({ error: 'Design unavailable' });
    return result;
  });

  fastify.post('/me/event-artwork', {
    preHandler: requireRole('organizer', 'admin'), config: { rateLimit: { max: 10, timeWindow: '1 hour' } },
  }, async (request, reply) => {
    const id = request.user!.sub;
    const profile = await prisma.organizerProfile.findUnique({ where: { id }, select: { id: true } });
    if (!profile) return reply.code(403).send({ error: 'Organizer profile required' });
    const file = await request.file({ limits: { fileSize: 2 * 1024 * 1024, files: 1, parts: 1 } });
    if (!file) return reply.code(400).send({ error: 'Image required' });
    const bytes = await file.toBuffer();
    if (file.file.truncated) return reply.code(413).send({ error: 'Image exceeds 2 MB' });
    const valid = (file.mimetype === 'image/png' && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) ||
      (file.mimetype === 'image/jpeg' && bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) ||
      (file.mimetype === 'image/webp' && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP');
    if (!valid) return reply.code(400).send({ error: 'Use a PNG, JPEG or WebP image' });
    const { cloudName, apiKey, apiSecret } = config.cloudinary;
    if (!cloudName || !apiKey || !apiSecret) return reply.code(503).send({ error: 'Event artwork storage unavailable' });
    try {
      const { url } = await uploadImage(bytes, 'events/' + id);
      return reply.code(201).send({ url });
    } catch {
      return reply.code(502).send({ error: 'Event artwork upload failed' });
    }
  });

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
