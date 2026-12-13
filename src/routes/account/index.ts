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
      amount: z.number().positive().max(99999999.99).multipleOf(0.01),
      method: z.enum(['ton_wallet', 'bank_transfer']),
      notes: z.string().trim().max(500).optional(),
    }).refine(input => input.method !== 'bank_transfer' || (input.notes?.length ?? 0) >= 5,
      { message: 'Enter bank account details', path: ['notes'] });
    const input = schema.parse(request.body);
    const payout = await payoutService.requestPayout(request.user!.sub, input);
    return reply.status(201).send(payout);
  });
}
