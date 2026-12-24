import { FastifyInstance } from 'fastify';
import { payoutRequestSchema } from '../../lib/payout-request';
import { authenticate } from '../../middleware/authenticate';
import * as payoutService from '../../services/payout.service';

export default async function accountRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', authenticate);
  fastify.addHook('onRequest', async (_request, reply) => { reply.header('Cache-Control', 'private, no-store'); });

  // GET /account/balance — own balance and payout history
  fastify.get('/balance', async (request) => {
    return payoutService.getBalance(request.user!.sub);
  });

  // GET /account/payouts — payout history + balance
  fastify.get('/payouts', async (request) => {
    return payoutService.getPayoutHistory(request.user!.sub);
  });

  // POST /account/payouts — request a payout
  fastify.post('/payouts', async (request, reply) => {
    const input = payoutRequestSchema.parse(request.body);
    const payout = await payoutService.requestPayout(request.user!.sub, input);
    return reply.status(201).send(payout);
  });
}
