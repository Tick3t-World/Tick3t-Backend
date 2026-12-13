import { coveredCheckoutKey, partialTicketAdjustments } from '../../services/gift-checkout.service';
import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate';
import { getSmilePaySandbox, isSmilePayReference } from '../../lib/smilepay';
import { config } from '../../config';
import { beginSmileTicketCheckout, getPendingSmileTicketCheckout, getSmileTicketCheckoutAttempt, refreshSmileTicketCheckout, smileSandboxReturnUrls } from '../../services/smile-ticket-checkout.service';
import { beginSmileResaleCheckout, listSmileResaleCheckouts, refreshSmileResaleCheckout, respondToSmileResaleOffer } from '../../services/smile-resale-checkout.service';
import { refreshSmileGiftCheckout } from '../../services/smile-gift-checkout.service';
import * as paymentService from '../../services/payment.service';

export default async function paymentRoutes(fastify: FastifyInstance) {
  const idSchema = z.string().min(1).max(128);
  const checkoutConfig = () => {
    const gateway = getSmilePaySandbox();
    const urls = smileSandboxReturnUrls(config.frontendUrl, config.apiBaseUrl);
    return gateway && urls ? { gateway, urls } : null;
  };

  fastify.get('/ticket-options', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    return { currencies: ['USD'], free: true, hosted: checkoutConfig() ? 'smilepay_sandbox' : null };
  });

  fastify.get('/smilepay/availability', async () => ({ sandbox: checkoutConfig() !== null }));

  fastify.post('/smilepay/tickets', {
    preHandler: authenticate, config: { rateLimit: { max: 8, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const configured = checkoutConfig();
    if (!configured) return reply.status(503).send({ error: 'Sandbox ticket checkout is unavailable' });
    const input = z.object({
      eventId: idSchema, ticketTierId: idSchema, quantity: z.number().int().min(1).max(10),
      checkoutKey: z.string().regex(/^[a-zA-Z0-9_-]{16,128}$/),
      adjustments: partialTicketAdjustments.optional(),
    }).strict().parse(request.body);
    const checkout = await beginSmileTicketCheckout(request.user!.sub, input, configured.gateway, configured.urls);
    return reply.status(201).send(checkout);
  });

  fastify.get('/smilepay/tickets/event/:eventId', { preHandler: authenticate }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const { eventId } = z.object({ eventId: idSchema }).parse(request.params);
    return { checkout: await getPendingSmileTicketCheckout(request.user!.sub, eventId) };
  });

  fastify.get('/smilepay/tickets/event/:eventId/attempt/:key', { preHandler: authenticate }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const { eventId, key } = z.object({ eventId: idSchema, key: coveredCheckoutKey }).parse(request.params);
    return { checkout: await getSmileTicketCheckoutAttempt(request.user!.sub, eventId, key) };
  });

  fastify.post('/smilepay/tickets/:id/check', {
    preHandler: authenticate, config: { rateLimit: { max: 12, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const configured = checkoutConfig();
    if (!configured) return reply.status(503).send({ error: 'Sandbox ticket checkout is unavailable' });
    const { id } = z.object({ id: idSchema }).parse(request.params);
    const checkout = await refreshSmileTicketCheckout({ paymentId: id, payment: { userId: request.user!.sub } }, configured.gateway);
    if (!checkout) return reply.status(404).send({ error: 'Checkout not found' });
    return checkout;
  });

  fastify.get('/smilepay/resale', { preHandler: authenticate }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    return { checkouts: await listSmileResaleCheckouts(request.user!.sub) };
  });

  fastify.post('/smilepay/resale', {
    preHandler: authenticate, config: { rateLimit: { max: 8, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const configured = checkoutConfig();
    if (!configured) return reply.status(503).send({ error: 'Sandbox resale checkout is unavailable' });
    const input = z.object({
      listingId: idSchema, offerId: idSchema.optional(), priceMinor: z.number().int().min(1).max(9999999999),
      checkoutKey: z.string().regex(/^[a-zA-Z0-9_-]{16,128}$/),
    }).strict().parse(request.body);
    return reply.status(201).send(await beginSmileResaleCheckout(request.user!.sub, input, configured.gateway, configured.urls));
  });

  fastify.post('/smilepay/offers/:id/:action', {
    preHandler: authenticate, config: { rateLimit: { max: 16, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const { id, action } = z.object({ id: idSchema, action: z.enum(['accept', 'release']) }).parse(request.params);
    if (action === 'accept' && !checkoutConfig()) return reply.status(503).send({ error: 'Sandbox resale checkout is unavailable' });
    return respondToSmileResaleOffer(id, request.user!.sub, action);
  });

  fastify.post('/smilepay/resale/:id/check', {
    preHandler: authenticate, config: { rateLimit: { max: 12, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const configured = checkoutConfig();
    if (!configured) return reply.status(503).send({ error: 'Sandbox resale checkout is unavailable' });
    const { id } = z.object({ id: idSchema }).parse(request.params);
    const checkout = await refreshSmileResaleCheckout({ paymentId: id, payment: { userId: request.user!.sub } }, configured.gateway);
    if (!checkout) return reply.status(404).send({ error: 'Checkout not found' });
    return checkout;
  });

  fastify.post('/smilepay/callback', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (request, reply) => {
    const configured = checkoutConfig();
    if (!configured) return reply.status(404).send({ error: 'Sandbox ticket checkout is unavailable' });
    const body = z.object({ orderReference: z.string().refine(isSmilePayReference) }).safeParse(request.body);
    if (body.success) {
      const criteria = { payment: { providerReference: body.data.orderReference } };
      const ticketCheckout = await refreshSmileTicketCheckout(criteria, configured.gateway);
      if (!ticketCheckout) {
        const resaleCheckout = await refreshSmileResaleCheckout(criteria, configured.gateway);
        if (!resaleCheckout) await refreshSmileGiftCheckout(criteria.payment, configured.gateway);
      }
    }
    return reply.status(204).send();
  });

  // POST /payments/paynow/initiate
  fastify.post('/paynow/initiate', { preHandler: authenticate }, async (request, reply) => {
    const schema = z.object({
      eventId: z.string(),
      ticketTierId: z.string(),
      quantity: z.number().int().min(1).max(10),
      phone: z.string().optional(),
      ownerWalletAddress: z.string().optional(),
    });
    const input = schema.parse(request.body);
    const user = await (await import('../../lib/prisma')).default.user.findUnique({
      where: { id: request.user!.sub },
    });

    const result = await paymentService.initiateTicketPurchase({
      userId: request.user!.sub,
      email: user!.email,
      ...input,
    });
    return reply.status(201).send(result);
  });

  // GET /payments/:id/status
  fastify.get('/:id/status', { preHandler: authenticate }, async (request) => {
    const { id } = request.params as { id: string };
    return paymentService.checkPaymentStatus(id, request.user!.sub);
  });

  // POST /payments/paynow/webhook — PayNow result URL (no auth)
  fastify.post('/paynow/webhook', async (request, reply) => {
    const body = request.body as Record<string, string>;
    const result = await paymentService.handlePaynowWebhook(body);
    return reply.send(result);
  });

  // POST /payments/crypto/verify — verify TON payment
  fastify.post('/crypto/verify', { preHandler: authenticate }, async (request, reply) => {
    const { txHash, paymentId } = z.object({ txHash: z.string(), paymentId: z.string() }).parse(request.body);
    const prisma = (await import('../../lib/prisma')).default;
    const payment = await prisma.payment.findUnique({ where: { id: paymentId } });
    if (!payment || payment.userId !== request.user!.sub || payment.paymentMethod !== 'ton_crypto' || payment.status !== 'pending') {
      return reply.status(404).send({ error: 'Payment not found' });
    }
    // TON transaction verification — update payment with txHash
    await prisma.payment.update({ where: { id: paymentId }, data: { providerReference: txHash } });
    return reply.send({ message: 'Transaction hash recorded, verification pending' });
  });
}
