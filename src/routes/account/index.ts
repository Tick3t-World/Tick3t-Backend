import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate';
import * as payoutService from '../../services/payout.service';

export default async function accountRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', authenticate);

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
    const schema = z.object({
      amount: z.number().positive(),
      method: z.enum(['ton_wallet', 'bank_transfer']),
      notes: z.string().max(500).optional(),
    });
    const input = schema.parse(request.body);
    const payout = await payoutService.requestPayout(request.user!.sub, input);
    return reply.status(201).send(payout);
  });
}
