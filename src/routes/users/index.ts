import { FastifyInstance } from 'fastify';
import partyAnimalRoutes from './party-animals';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate';
import prisma from '../../lib/prisma';
import * as userService from '../../services/user.service';

export default async function userRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', authenticate);
  await fastify.register(partyAnimalRoutes, { prefix: '/me/party-animals' });

  // GET /users/me
  fastify.get('/me', async (request) => {
    return userService.getMe(request.user!.sub);
  });

  // PATCH /users/me
  fastify.patch('/me', async (request, reply) => {
    const instagram = z.string().regex(/^[a-zA-Z0-9_.]{1,30}$/);
    const twitter = z.string().regex(/^[a-zA-Z0-9_]{1,15}$/);
    const schema = z.object({
      displayName: z.string().min(2).max(80).optional(),
      bio: z.string().max(500).optional(),
      phone: z.string().max(20).optional(),
      tonWalletAddress: z.string().max(90).optional(),
      bannerUrl: z.null().optional(),
      notificationPreferences: z.object({ events: z.boolean(), resale: z.boolean(), transfers: z.boolean(), marketing: z.boolean() }).optional(),
      socialHandles: z.object({ instagram: instagram.optional(), twitter: twitter.optional() }).strict().optional(),
      socialChange: z.discriminatedUnion('platform', [
        z.object({ platform: z.literal('instagram'), handle: instagram.nullable() }).strict(),
        z.object({ platform: z.literal('twitter'), handle: twitter.nullable() }).strict(),
      ]).optional(),
      primarySocial: z.enum(['instagram', 'twitter']).nullable().optional(),
    });
    const input = schema.parse(request.body);
    if (input.socialChange && input.socialHandles) return reply.code(400).send({ error: 'Choose one social update format' });
    return userService.updateProfile(request.user!.sub, input);
  });

  // POST /users/me/avatar
  fastify.post('/me/avatar', async (request, reply) => {
    const data = await request.file();
    if (!data) return reply.status(400).send({ error: 'No file uploaded' });
    const buffer = await data.toBuffer();
    return userService.updateAvatar(request.user!.sub, buffer, data.mimetype);
  });

  fastify.post('/me/banner', async (request, reply) => {
    const data = await request.file({ limits: { fileSize: 4 * 1024 * 1024, files: 1 } });
    if (!data || !['image/jpeg', 'image/png', 'image/webp'].includes(data.mimetype)) {
      return reply.status(400).send({ error: 'Choose a JPEG, PNG or WebP image' });
    }
    return userService.updateBanner(request.user!.sub, await data.toBuffer());
  });

  fastify.get('/me/following', async request => {
    const rows = await prisma.organizerFollow.findMany({
      where: { userId: request.user!.sub },
      orderBy: { createdAt: 'desc' },
      select: { organizer: {
        select: { id: true, businessName: true, businessLogoUrl: true, verificationStatus: true, _count: { select: { followers: true } } },
      } },
    });
    return rows.map(({ organizer }) => ({
      id: organizer.id, name: organizer.businessName, logo: organizer.businessLogoUrl,
      verified: organizer.verificationStatus === 'verified', followerCount: organizer._count.followers,
    }));
  });

  fastify.put('/me/following/:organizerId', async (request, reply) => {
    const { organizerId } = request.params as { organizerId: string };
    const userId = request.user!.sub;
    if (!(await prisma.organizerProfile.findUnique({ where: { id: organizerId }, select: { id: true } }))) {
      return reply.status(404).send({ error: 'Organizer not found' });
    }
    await prisma.organizerFollow.upsert({
      where: { userId_organizerId: { userId, organizerId } },
      create: { userId, organizerId }, update: {},
    });
    return reply.status(204).send();
  });

  fastify.delete('/me/following/:organizerId', async (request, reply) => {
    const { organizerId } = request.params as { organizerId: string };
    await prisma.organizerFollow.deleteMany({ where: { userId: request.user!.sub, organizerId } });
    return reply.status(204).send();
  });

  fastify.get('/me/saved-events', async request => {
    const saved = await prisma.savedEvent.findMany({
      where: { userId: request.user!.sub, event: { status: 'published' } }, select: { eventId: true },
    });
    return saved.map(event => event.eventId);
  });

  fastify.put('/me/saved-events/:eventId', async (request, reply) => {
    const { eventId } = request.params as { eventId: string };
    const userId = request.user!.sub;
    if (!(await prisma.event.findFirst({ where: { id: eventId, status: 'published' }, select: { id: true } }))) {
      return reply.status(404).send({ error: 'Event not found' });
    }
    await prisma.savedEvent.upsert({
      where: { userId_eventId: { userId, eventId } },
      create: { userId, eventId }, update: {},
    });
    return reply.status(204).send();
  });

  fastify.delete('/me/saved-events/:eventId', async (request, reply) => {
    const { eventId } = request.params as { eventId: string };
    await prisma.savedEvent.deleteMany({ where: { userId: request.user!.sub, eventId } });
    return reply.status(204).send();
  });

  // GET /users/me/notifications
  fastify.get('/me/notifications', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const { page, limit } = z.object({
      page: z.coerce.number().int().min(1).max(10000).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(20),
    }).parse(request.query);
    return userService.getNotifications(request.user!.sub, page, limit);
  });

  // Only change the rows actually selected, even if new alerts arrive during undo.
  fastify.post('/me/notifications/batch', async (request, reply) => {
    const input = z.object({
      expectedAccount: z.string().min(1).max(128).optional(),
      action: z.enum(['read', 'dismiss']),
      ids: z.array(z.string().min(1).max(128)).min(1).max(100),
    }).strict().parse(request.body);
    if (input.expectedAccount && input.expectedAccount !== request.user!.sub) {
      return reply.code(409).send({ message: 'Account changed, reload your inbox.' });
    }
    return userService.updateNotifications(request.user!.sub, input.action, input.ids);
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
