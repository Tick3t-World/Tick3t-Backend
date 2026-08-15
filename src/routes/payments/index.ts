import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate';
import * as paymentService from '../../services/payment.service';

export default async function paymentRoutes(fastify: FastifyInstance) {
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
    if (!payment || payment.userId !== request.user!.sub) {
      return reply.status(404).send({ error: 'Payment not found' });
    }
    // TON transaction verification — update payment with txHash
    await prisma.payment.update({ where: { id: paymentId }, data: { providerReference: txHash } });
    return reply.send({ message: 'Transaction hash recorded, verification pending' });
  });
}
