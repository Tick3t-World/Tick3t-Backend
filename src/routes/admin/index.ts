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
