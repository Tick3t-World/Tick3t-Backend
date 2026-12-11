import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate';
import { registerMerchant, listMyMerchants, listMerchantBranches, createMerchantBranch, inviteMerchantStaff, acceptMerchantInvitation, revokeMerchantInvitation, revokeMerchantStaff, listMerchantStaff } from '../../services/merchant.service';

const params = z.object({ merchantId: z.string().min(1).max(128) }).strict();
export default async function merchantRoutes(app: FastifyInstance) {
 app.addHook('preHandler', authenticate);
 app.addHook('onSend', async (_request, reply, payload) => {
  reply.header('Cache-Control', 'private, no-store');
  return payload;
 });
 const id = z.string().min(1).max(128);
 app.post('/invitations/accept', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async request => {
  const { token } = z.object({ token: z.string().regex(/^[a-f0-9]{64}$/) }).strict().parse(request.body);
  return acceptMerchantInvitation(request.user!.sub, token);
 });
 app.post('/:merchantId/invitations', { config: { rateLimit: { max: 20, timeWindow: '1 hour' } } }, async (request, reply) => {
  const invitation = await inviteMerchantStaff(request.user!.sub, params.parse(request.params).merchantId, request.body);
  return reply.code(201).send(invitation);
 });
 app.post('/:merchantId/invitations/:inviteId/revoke', async request => {
  const { merchantId, inviteId } = z.object({ merchantId: id, inviteId: id }).strict().parse(request.params);
  return revokeMerchantInvitation(request.user!.sub, merchantId, inviteId);
 });
 app.post('/:merchantId/staff/:memberId/revoke', async request => {
  const { merchantId, memberId } = z.object({ merchantId: id, memberId: id }).strict().parse(request.params);
  return revokeMerchantStaff(request.user!.sub, merchantId, memberId);
 });
 app.get('/:merchantId/staff', async request => listMerchantStaff(request.user!.sub, params.parse(request.params).merchantId));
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
