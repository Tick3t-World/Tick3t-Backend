import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate';
import * as userService from '../../services/user.service';

export default async function userRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', authenticate);

  // GET /users/me
  fastify.get('/me', async (request) => {
    return userService.getMe(request.user!.sub);
  });

  // PATCH /users/me
  fastify.patch('/me', async (request, reply) => {
    const schema = z.object({
      displayName: z.string().min(2).max(80).optional(),
      bio: z.string().max(500).optional(),
      phone: z.string().max(20).optional(),
      tonWalletAddress: z.string().optional(),
    });
    const input = schema.parse(request.body);
    return userService.updateProfile(request.user!.sub, input);
  });

  // POST /users/me/avatar
  fastify.post('/me/avatar', async (request, reply) => {
    const data = await request.file();
    if (!data) return reply.status(400).send({ error: 'No file uploaded' });
    const buffer = await data.toBuffer();
    return userService.updateAvatar(request.user!.sub, buffer, data.mimetype);
  });

  // GET /users/me/notifications
  fastify.get('/me/notifications', async (request) => {
    const { page, limit } = z.object({
      page: z.coerce.number().default(1),
      limit: z.coerce.number().default(20),
    }).parse(request.query);
    return userService.getNotifications(request.user!.sub, page, limit);
  });

  // PATCH /users/me/notifications/:id/read
  fastify.patch('/me/notifications/:id/read', async (request) => {
    const { id } = request.params as { id: string };
    return userService.markNotificationRead(id, request.user!.sub);
  });

  // POST /users/me/notifications/read-all
  fastify.post('/me/notifications/read-all', async (request) => {
    return userService.markAllNotificationsRead(request.user!.sub);
  });
}
