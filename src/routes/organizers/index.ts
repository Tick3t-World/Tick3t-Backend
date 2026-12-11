import { FastifyInstance } from 'fastify';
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

  // POST /organizers/apply
  fastify.post('/apply', async (request, reply) => {
    const { businessName } = z.object({ businessName: z.string().min(2).max(120) }).parse(request.body);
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
      businessName: z.string().min(2).max(120).optional(),
      paynowMerchantId: z.string().optional(),
      contactEmail: z.string().email().optional(),
      contactPhone: z.string().optional(),
      tonWalletAddress: z.string().optional(),
      bankDetails: z.record(z.unknown()).optional(),
    });
    return userService.updateOrganizerProfile(request.user!.sub, schema.parse(request.body));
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
