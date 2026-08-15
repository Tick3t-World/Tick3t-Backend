import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate';
import { requireRole } from '../../middleware/requireRole';
import * as adminService from '../../services/admin.service';

export default async function adminRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', async (request, reply) => {
    await authenticate(request, reply);
    if (!reply.sent) await requireRole('admin')(request, reply);
  });

  // GET /admin/stats
  fastify.get('/stats', async () => adminService.getPlatformStats());

  // GET /admin/users
  fastify.get('/users', async (request) => {
    const { page, limit, search } = z.object({
      page: z.coerce.number().default(1),
      limit: z.coerce.number().default(50),
      search: z.string().optional(),
    }).parse(request.query);
    return adminService.listUsers(page, limit, search);
  });

  // PATCH /admin/users/:id/role
  fastify.patch('/users/:id/role', async (request) => {
    const { id } = request.params as { id: string };
    const { role } = z.object({ role: z.enum(['user', 'organizer', 'admin']) }).parse(request.body);
    await adminService.updateUserRole(id, role);
    return { message: 'Role updated' };
  });

  // GET /admin/organizers/pending
  fastify.get('/organizers/pending', async () => adminService.getPendingOrganizers());

  // PATCH /admin/organizers/:id/verify
  fastify.patch('/organizers/:id/verify', async (request) => {
    const { id } = request.params as { id: string };
    const { status } = z.object({ status: z.enum(['verified', 'rejected']) }).parse(request.body);
    return adminService.verifyOrganizer(id, status, request.user!.sub);
  });

  // GET /admin/events — all events
  fastify.get('/events', async (request) => {
    const { page, limit, status } = z.object({
      page: z.coerce.number().default(1),
      limit: z.coerce.number().default(50),
      status: z.string().optional(),
    }).parse(request.query);
    const prisma = (await import('../../lib/prisma')).default;
    const [events, total] = await Promise.all([
      prisma.event.findMany({
        where: status ? { status: status as any } : {},
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: { organizer: { select: { businessName: true } }, _count: { select: { tickets: true } } },
      }),
      prisma.event.count({ where: status ? { status: status as any } : {} }),
    ]);
    return { events, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  });

  // GET /admin/payments
  fastify.get('/payments', async (request) => {
    const { page, limit } = z.object({ page: z.coerce.number().default(1), limit: z.coerce.number().default(50) }).parse(request.query);
    const prisma = (await import('../../lib/prisma')).default;
    return prisma.payment.findMany({ skip: (page - 1) * limit, take: limit, orderBy: { createdAt: 'desc' }, include: { user: { include: { profile: true } } } });
  });

  // GET /admin/payouts/pending
  fastify.get('/payouts/pending', async () => {
    const prisma = (await import('../../lib/prisma')).default;
    return prisma.payout.findMany({ where: { status: { in: ['pending', 'processing'] } }, include: { organizer: { include: { profile: true, organizerProfile: true } } }, orderBy: { requestedAt: 'asc' } });
  });

  // PATCH /admin/payouts/:id — process payout
  fastify.patch('/payouts/:id', async (request) => {
    const { id } = request.params as { id: string };
    const { status, reference } = z.object({ status: z.enum(['processing', 'completed', 'failed']), reference: z.string().optional() }).parse(request.body);
    const prisma = (await import('../../lib/prisma')).default;
    return prisma.payout.update({ where: { id }, data: { status: status as any, reference, processedAt: status === 'completed' ? new Date() : undefined } });
  });
}
