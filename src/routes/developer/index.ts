import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate';
import * as developerService from '../../services/developer.service';

export default async function developerRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', authenticate);

  // GET /developer/api-keys
  fastify.get('/api-keys', async (request) => {
    return developerService.listApiKeys(request.user!.sub);
  });

  // POST /developer/api-keys
  fastify.post('/api-keys', async (request, reply) => {
    const { name, scopes } = z.object({
      name: z.string().min(1).max(80),
      scopes: z.array(z.string()).default(['events:read', 'tickets:validate']),
    }).parse(request.body);
    const key = await developerService.createApiKey(request.user!.sub, name, scopes);
    return reply.status(201).send(key);
  });

  // DELETE /developer/api-keys/:id
  fastify.delete('/api-keys/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    await developerService.revokeApiKey(id, request.user!.sub);
    return reply.status(204).send();
  });

  // GET /developer/webhooks
  fastify.get('/webhooks', async (request) => {
    return developerService.listWebhooks(request.user!.sub);
  });

  // POST /developer/webhooks
  fastify.post('/webhooks', async (request, reply) => {
    const input = z.object({
      url: z.string().url(),
      events: z.array(z.string()).min(1),
      eventId: z.string().optional(),
    }).parse(request.body);
    const wh = await developerService.createWebhook(request.user!.sub, input);
    return reply.status(201).send(wh);
  });

  // PUT /developer/webhooks/:id
  fastify.put('/webhooks/:id', async (request) => {
    const { id } = request.params as { id: string };
    const input = z.object({
      url: z.string().url().optional(),
      events: z.array(z.string()).optional(),
      isActive: z.boolean().optional(),
    }).parse(request.body);
    return developerService.updateWebhook(id, request.user!.sub, input);
  });

  // DELETE /developer/webhooks/:id
  fastify.delete('/webhooks/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    await developerService.deleteWebhook(id, request.user!.sub);
    return reply.status(204).send();
  });

  // GET /developer/webhooks/:id/deliveries
  fastify.get('/webhooks/:id/deliveries', async (request) => {
    const { id } = request.params as { id: string };
    return developerService.getWebhookDeliveries(id, request.user!.sub);
  });
}
