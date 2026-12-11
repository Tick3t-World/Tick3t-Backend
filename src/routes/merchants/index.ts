import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate';
import { registerMerchant, listMyMerchants, listMerchantBranches, createMerchantBranch } from '../../services/merchant.service';

const params = z.object({ merchantId: z.string().min(1).max(128) }).strict();
export default async function merchantRoutes(app: FastifyInstance) {
 app.addHook('preHandler', authenticate);
 app.addHook('onSend', async (_request, reply, payload) => {
  reply.header('Cache-Control', 'private, no-store');
  return payload;
 });
 app.get('/me', async request => ({ memberships: await listMyMerchants(request.user!.sub) }));
 app.post('/', { config: { rateLimit: { max: 3, timeWindow: '1 hour' } } }, async (request, reply) => {
  const merchant = await registerMerchant(request.user!.sub, request.body);
  return reply.code(201).send(merchant);
 });
 app.get('/:merchantId/branches', async request => ({ branches: await listMerchantBranches(request.user!.sub, params.parse(request.params).merchantId) }));
 app.post('/:merchantId/branches', { config: { rateLimit: { max: 20, timeWindow: '1 hour' } } }, async (request, reply) => {
  const branch = await createMerchantBranch(request.user!.sub, params.parse(request.params).merchantId, request.body);
  return reply.code(201).send(branch);
 });
}
