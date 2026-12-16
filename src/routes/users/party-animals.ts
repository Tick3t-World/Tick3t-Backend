import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import * as party from '../../services/party-animals.service';

const eventParams = z.object({ eventId: z.string().min(1).max(128) });

export default async function partyAnimalRoutes(app: FastifyInstance) {
  app.addHook('onRequest', async (_request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
  });

  app.get('/', async request => party.getPartyAnimals(request.user!.sub));

  app.post('/invites', { config: { rateLimit: { max: 8, timeWindow: '1 minute' } } }, async (request, reply) => {
    return reply.status(201).send(await party.makePartyInvite(request.user!.sub));
  });

  app.post('/accept', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (request, reply) => {
    const { code } = z.object({ code: z.string().trim().regex(/^[A-Za-z0-9_-]{24}$/) }).parse(request.body);
    await party.acceptPartyInvite(request.user!.sub, code);
    return reply.status(204).send();
  });

  app.delete('/friends/:friendId', async (request, reply) => {
    const { friendId } = z.object({ friendId: z.string().min(1).max(128) }).parse(request.params);
    await party.removePartyConnection(request.user!.sub, friendId);
    return reply.status(204).send();
  });

  app.put('/events/:eventId', async (request, reply) => {
    const { eventId } = eventParams.parse(request.params);
    await party.setPartyEventShare(request.user!.sub, eventId, true);
    return reply.status(204).send();
  });

  app.delete('/events/:eventId', async (request, reply) => {
    const { eventId } = eventParams.parse(request.params);
    await party.setPartyEventShare(request.user!.sub, eventId, false);
    return reply.status(204).send();
  });
}
