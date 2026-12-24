import {manageRetailFundingHold,listRetailFundingHolds} from '../../services/retail-funding-hold.service';
import {listAdminRetailPayouts,reviewRetailPayout} from '../../services/merchant-retail-payout.service';
import { getPlatformRetailReconciliation } from '../../services/merchant-settlement.service';
import { configureMerchantFee } from '../../services/merchant-fee.service';
import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate';
import { requireRole } from '../../middleware/requireRole';
import { listMerchantsForAdmin, changeMerchantStatus, listMerchantStatusHistory } from '../../services/merchant.service';
import * as adminService from '../../services/admin.service';
import * as payoutService from '../../services/payout.service';

export default async function adminRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', async (request, reply) => {
    await authenticate(request, reply);
    if (!reply.sent) await requireRole('admin')(request, reply);
  });

  // Dedicated permission gate for new management routes. Disabled unless explicitly configured.
  async function commandCenterAccess(request: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) {
    reply.header('Cache-Control', 'no-store');
    const prisma = (await import('../../lib/prisma')).default;
    const role = await prisma.userRole.findUnique({ where: { userId: request.user!.sub }, select: { role: true } });
    const allowed = (process.env.COMMAND_CENTER_STAFF_IDS ?? '').split(',').map(id => id.trim()).filter(Boolean);
    if (role?.role !== 'admin' || !allowed.includes(request.user!.sub)) return reply.code(403).send({ error: 'Command Center access denied' });
    request.log.info({ actorId: request.user!.sub, operation: 'command_center_read', route: request.routeOptions.url }, 'Management access');
  }

  // Read-only Command Center overview. Monetary amounts remain grouped by currency.
  fastify.get('/command-center/overview', { preHandler: commandCenterAccess }, async () => {
    const prisma = (await import('../../lib/prisma')).default;
    const [users, organizers, events, tickets, pendingOrganizers, pendingPayouts, openFlags, payments] = await Promise.all([
      prisma.user.count(),
      prisma.organizerProfile.count(),
      prisma.event.count({ where: { status: 'published' } }),
      prisma.ticket.count(),
      prisma.organizerProfile.count({ where: { verificationStatus: 'pending' } }),
      prisma.payout.count({ where: { status: 'pending' } }),
      prisma.flaggedTicket.count({ where: { status: 'open' } }),
      prisma.payment.groupBy({ by: ['currency'], where: { status: 'completed' }, _sum: { amount: true, platformFeeAmount: true }, _count: { _all: true } }),
    ]);
    return { generatedAt: new Date().toISOString(), users, organizers, publishedEvents: events, ticketRecords: tickets, pendingOrganizers, pendingPayouts, openFlags, completedPayments: payments.map(p => ({ currency: p.currency, gross: p._sum.amount?.toString() ?? '0', recordedFees: p._sum.platformFeeAmount?.toString() ?? null, count: p._count._all })) };
  });

  // Separate read-only management endpoints; never serialize full user or ticket records.
  const managementQuery = z.object({ page: z.coerce.number().int().min(1).max(10000).default(1), limit: z.coerce.number().int().min(1).max(100).default(25) });
  fastify.get('/command-center/:resource', { preHandler: commandCenterAccess }, async (request) => {
    const prisma = (await import('../../lib/prisma')).default;
    const { resource } = z.object({ resource: z.enum(['users', 'organizers', 'events', 'tickets', 'payments', 'payouts', 'marketplace', 'scans', 'flags', 'nfts']) }).parse(request.params);
    const { page, limit } = managementQuery.parse(request.query);
    const pagination = { skip: (page - 1) * limit, take: limit };
    if (resource === 'users') return { page, limit, items: await prisma.user.findMany({ ...pagination, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], select: { id: true, createdAt: true, emailVerifiedAt: true, profile: { select: { displayName: true } }, role: { select: { role: true } } } }) };
    if (resource === 'organizers') return { page, limit, items: await prisma.organizerProfile.findMany({ ...pagination, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], select: { id: true, businessName: true, verificationStatus: true, createdAt: true } }) };
    if (resource === 'events') return { page, limit, items: await prisma.event.findMany({ ...pagination, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], select: { id: true, title: true, status: true, startsAt: true, locationCountry: true, totalCapacity: true, organizerId: true } }) };
    if (resource === 'payments') return { page, limit, items: await prisma.payment.findMany({ ...pagination, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], select: { id: true, eventId: true, amount: true, currency: true, paymentMethod: true, status: true, platformFeeAmount: true, createdAt: true } }) };
    if (resource === 'payouts') return { page, limit, items: await prisma.payout.findMany({ ...pagination, orderBy: [{ requestedAt: 'desc' }, { id: 'asc' }], select: { id: true, recipientType: true, amount: true, currency: true, method: true, status: true, requestedAt: true } }) };
    if (resource === 'marketplace') return { page, limit, items: await prisma.marketplaceListing.findMany({ ...pagination, orderBy: [{ listedAt: 'desc' }, { id: 'asc' }], select: { id: true, ticketId: true, askingPrice: true, currency: true, status: true, listedAt: true } }) };
    if (resource === 'scans') return { page, limit, items: await prisma.scanLog.findMany({ ...pagination, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], select: { id: true, eventId: true, result: true, createdAt: true, syncedAt: true } }) };
    if (resource === 'flags') return { page, limit, items: await prisma.flaggedTicket.findMany({ ...pagination, orderBy: { id: 'desc' }, select: { id: true, eventId: true, ticketId: true, status: true, priority: true } }) };
    if (resource === 'nfts') return { page, limit, items: await prisma.ticket.findMany({ ...pagination, where: { tonNftAddress: { not: null } }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], select: { id: true, eventId: true, tonNftAddress: true, tonTxHash: true, status: true } }) };
    return { page, limit, items: await prisma.ticket.findMany({ ...pagination, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], select: { id: true, eventId: true, ticketTierId: true, status: true, category: true, createdAt: true, usedAt: true } }) };
  });

  fastify.get('/retail/payouts',async (request,reply)=>{reply.header('Cache-Control','private, no-store');return listAdminRetailPayouts(request.user!.sub,request.query);});
  fastify.post('/retail/payouts/:id/review',{config:{rateLimit:{max:10,timeWindow:'1 minute'}}},async (request,reply)=>{reply.header('Cache-Control','private, no-store');return reviewRetailPayout(request.user!.sub,z.object({id:z.string().min(1).max(128)}).strict().parse(request.params).id,request.body);});
  fastify.get('/retail/funding-holds',async (request,reply)=>{reply.header('Cache-Control','private, no-store');return listRetailFundingHolds(request.user!.sub,request.query);});
  fastify.post('/retail/funding-holds/:id',{config:{rateLimit:{max:10,timeWindow:'1 minute'}}},async (request,reply)=>{reply.header('Cache-Control','private, no-store');return manageRetailFundingHold(request.user!.sub,z.object({id:z.string().min(1).max(128)}).strict().parse(request.params).id,request.body);});
  fastify.get('/retail/reconciliation',async (request,reply)=>{reply.header('Cache-Control','private, no-store');return getPlatformRetailReconciliation(request.user!.sub);});
  fastify.get('/merchants', async request => listMerchantsForAdmin(request.user!.sub, request.query));
  fastify.get('/merchants/:id/history', async (request,reply) => {
    reply.header('Cache-Control','private, no-store');
    const {id}=z.object({id:z.string().min(1).max(128)}).strict().parse(request.params);
    return { history: await listMerchantStatusHistory(request.user!.sub,id,request.query) };
  });
  fastify.patch('/merchants/:id/fee',async request=>{
    const {id}=z.object({id:z.string().min(1).max(128)}).strict().parse(request.params);
    return configureMerchantFee(request.user!.sub,id,request.body);
  });
  fastify.patch('/merchants/:id/status', async request => {
    const {id}=z.object({id:z.string().min(1).max(128)}).strict().parse(request.params);
    return changeMerchantStatus(request.user!.sub,id,request.body);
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

  fastify.put('/events/:id/featured', async (request, reply) => {
    const { id } = z.object({ id: z.string().min(1).max(128) }).parse(request.params);
    const { featured } = z.object({ featured: z.boolean() }).strict().parse(request.body);
    const prisma = (await import('../../lib/prisma')).default;
    const role = await prisma.userRole.findUnique({ where: { userId: request.user!.sub } });
    if (role?.role !== 'admin') return reply.code(403).send({ error: 'Administrator required' });
    const result = await prisma.event.updateMany({
      where: featured ? { id, status: 'published', startsAt: { gt: new Date() } } : { id },
      data: { featured },
    });
    if (!result.count) return reply.code(404).send({ error: 'Event unavailable for this action' });
    request.log.info({ actorId: request.user!.sub, eventId: id, featured }, 'Updated featured event');
    return { id, featured };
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
  fastify.get('/payouts/pending', async () => payoutService.listPendingPayouts());

  // GET /admin/revenue — platform revenue summary
  fastify.get('/revenue', async () => payoutService.getPlatformRevenueSummary());

  // POST /admin/payouts/:id/process — approve/update a payout
  fastify.post('/payouts/:id/process', async (request) => {
    const { id } = request.params as { id: string };
    const schema = z.object({
      action: z.enum(['approve_ton', 'mark_processing', 'mark_completed', 'mark_failed']),
      reference: z.string().optional(),
    });
    const input = schema.parse(request.body);
    return payoutService.processPayout(id, input);
  });

  // PATCH /admin/payouts/:id — legacy simple status update
  fastify.patch('/payouts/:id', async (request) => {
    const { id } = request.params as { id: string };
    const { status, reference } = z.object({
      status: z.enum(['processing', 'completed', 'failed']),
      reference: z.string().optional(),
    }).parse(request.body);
    const actionMap: Record<string, 'mark_processing' | 'mark_completed' | 'mark_failed'> = {
      processing: 'mark_processing',
      completed: 'mark_completed',
      failed: 'mark_failed',
    };
    return payoutService.processPayout(id, { action: actionMap[status], reference });
  });
}
