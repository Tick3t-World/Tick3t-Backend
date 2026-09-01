import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate';
import * as vouchService from '../../services/vouch.service';
import { requireRole } from '../../middleware/requireRole';

// ─── Helper: assert staff membership and optional minimum role ────────────────
async function assertStaffOrOrganizer(
  eventId: string,
  userId: string,
  userRole: string,
  minStaffRole?: 'admin' | 'supervisor'
) {
  const prisma = (await import('../../lib/prisma')).default;
  const event = await prisma.event.findUnique({ where: { id: eventId } });
  if (!event) throw Object.assign(new Error('Event not found'), { statusCode: 404 });

  // Platform admin bypasses all checks
  if (userRole === 'admin') return { event, staffRecord: null };

  // Organizer of this event can do anything
  if (event.organizerId === userId) return { event, staffRecord: null };

  // Otherwise must be active staff
  const staffRecord = await prisma.eventStaff.findUnique({
    where: { eventId_userId: { eventId, userId } },
  });
  if (!staffRecord || staffRecord.status !== 'active') {
    throw Object.assign(new Error('Not authorized for this event'), { statusCode: 403 });
  }

  // Check minimum role if specified
  if (minStaffRole) {
    const roleOrder: Record<string, number> = { validator: 0, supervisor: 1, admin: 2 };
    if ((roleOrder[staffRecord.role] ?? 0) < roleOrder[minStaffRole]) {
      throw Object.assign(new Error(`Requires ${minStaffRole} role or above`), { statusCode: 403 });
    }
  }

  return { event, staffRecord };
}

// ─── Helper: assert organizer of a specific event ─────────────────────────────
async function assertEventOrganizer(eventId: string, userId: string, userRole: string) {
  const prisma = (await import('../../lib/prisma')).default;
  const event = await prisma.event.findUnique({ where: { id: eventId } });
  if (!event) throw Object.assign(new Error('Event not found'), { statusCode: 404 });
  if (userRole !== 'admin' && event.organizerId !== userId) {
    throw Object.assign(new Error('Forbidden — must be the event organizer'), { statusCode: 403 });
  }
  return event;
}

export default async function vouchRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', authenticate);

  // GET /vouch/events — organizer's events formatted for Vouch dashboard home screen
  fastify.get('/events', { preHandler: [authenticate, requireRole('organizer', 'admin')] }, async (request) => {
    const { getOrganizerEventsForVouch } = await import('../../services/event.service');
    return getOrganizerEventsForVouch(request.user!.sub);
  });

  // GET /vouch/events/by-code/:code — get event info by 6-char code (for join screen)
  fastify.get('/events/by-code/:code', async (request) => {
    const { code } = request.params as { code: string };
    return vouchService.getEventByCode(code);
  });

  // POST /vouch/events/join — confirm an organizer-assigned validator membership
  // using the event code. Event codes never grant staff access by themselves.
  fastify.post('/events/join', async (request, reply) => {
    const { eventCode } = z.object({ eventCode: z.string().length(6) }).parse(request.body);
    const staff = await vouchService.joinEventAsValidator(eventCode, request.user!.sub);
    return reply.status(201).send(staff);
  });

  // POST /vouch/validate — core scan endpoint; requires active staff membership
  fastify.post('/validate', async (request) => {
    const schema = z.object({
      payload: z.string(),
      eventId: z.string(),
      gateLocation: z.string().optional(),
      deviceInfo: z.record(z.unknown()).optional(),
    });
    const input = schema.parse(request.body);
    // Authorization is enforced inside validateTicket (checks eventStaff table)
    return vouchService.validateTicket({ ...input, scannerId: request.user!.sub });
  });

  // POST /vouch/sync — offline scan batch sync; requires staff for each eventId in batch
  fastify.post('/sync', async (request) => {
    const schema = z.object({
      scans: z.array(z.object({
        payload: z.string(),
        eventId: z.string(),
        gateLocation: z.string().optional(),
        timestamp: z.string(),
        deviceInfo: z.record(z.unknown()).optional(),
      })).max(500),
    });
    const { scans } = schema.parse(request.body);
    // validateTicket enforces per-event staff authorization for each scan
    return vouchService.syncOfflineScans(
      scans.map((s) => ({ ...s, scannerId: request.user!.sub }))
    );
  });

  // GET /vouch/events/:eventId/stats — requires staff or organizer
  fastify.get('/events/:eventId/stats', async (request) => {
    const { eventId } = request.params as { eventId: string };
    await assertStaffOrOrganizer(eventId, request.user!.sub, request.user!.role);
    return vouchService.getEventStats(eventId, request.user!.sub);
  });

  // GET /vouch/events/:eventId/staff — requires staff or organizer
  fastify.get('/events/:eventId/staff', async (request) => {
    const { eventId } = request.params as { eventId: string };
    await assertStaffOrOrganizer(eventId, request.user!.sub, request.user!.role);
    return vouchService.getEventStaff(eventId, request.user!.sub);
  });

  // POST /vouch/events/:eventId/staff — only the event's organizer can add staff
  fastify.post('/events/:eventId/staff', async (request, reply) => {
    const { eventId } = request.params as { eventId: string };
    await assertEventOrganizer(eventId, request.user!.sub, request.user!.role);
    const input = z.object({
      email: z.string().email(),
      role: z.enum(['admin', 'supervisor', 'validator']).default('validator'),
      gateAssignment: z.string().optional(),
    }).parse(request.body);
    const staff = await vouchService.addStaffMember(eventId, request.user!.sub, input);
    return reply.status(201).send(staff);
  });

  // DELETE /vouch/events/:eventId/staff/:staffId — only the event's organizer can remove staff
  fastify.delete('/events/:eventId/staff/:staffId', async (request, reply) => {
    const { eventId, staffId } = request.params as { eventId: string; staffId: string };
    await assertEventOrganizer(eventId, request.user!.sub, request.user!.role);
    const prisma = (await import('../../lib/prisma')).default;
    // Verify the staff record belongs to this event
    const staff = await prisma.eventStaff.findFirst({ where: { id: staffId, eventId } });
    if (!staff) throw Object.assign(new Error('Staff record not found for this event'), { statusCode: 404 });
    await prisma.eventStaff.update({ where: { id: staffId }, data: { status: 'inactive' } });
    const { disconnectUserFromEvent } = await import('./websocket');
    disconnectUserFromEvent(eventId, staff.userId);
    return reply.status(204).send();
  });

  // GET /vouch/events/:eventId/flagged — requires supervisor+ or organizer
  fastify.get('/events/:eventId/flagged', async (request) => {
    const { eventId } = request.params as { eventId: string };
    await assertStaffOrOrganizer(eventId, request.user!.sub, request.user!.role, 'supervisor');
    return vouchService.getFlaggedTickets(eventId, request.user!.sub);
  });

  // POST /vouch/tickets/:ticketId/flag — requires active staff for the event
  fastify.post('/tickets/:ticketId/flag', async (request, reply) => {
    const { ticketId } = request.params as { ticketId: string };
    const { reason, priority, eventId } = z.object({
      eventId: z.string(),
      reason: z.string().min(5).max(500),
      priority: z.enum(['high', 'medium', 'low']).default('medium'),
    }).parse(request.body);

    // Verify the flagging user is active staff for this event
    await assertStaffOrOrganizer(eventId, request.user!.sub, request.user!.role);

    // Verify the ticket actually belongs to this event
    const prisma = (await import('../../lib/prisma')).default;
    const ticket = await prisma.ticket.findFirst({ where: { id: ticketId, eventId } });
    if (!ticket) throw Object.assign(new Error('Ticket not found for this event'), { statusCode: 404 });

    const flag = await prisma.flaggedTicket.create({
      data: { ticketId, eventId, flaggedById: request.user!.sub, reason, priority: priority as any },
    });
    return reply.status(201).send(flag);
  });

  // PATCH /vouch/flagged/:flagId/resolve — requires supervisor+ for the event
  fastify.patch('/flagged/:flagId/resolve', async (request) => {
    const { flagId } = request.params as { flagId: string };
    const { notes } = z.object({ notes: z.string().optional() }).parse(request.body);

    // Load the flag to get its eventId for authorization
    const prisma = (await import('../../lib/prisma')).default;
    const flag = await prisma.flaggedTicket.findUnique({ where: { id: flagId } });
    if (!flag) throw Object.assign(new Error('Flag not found'), { statusCode: 404 });

    // Must be supervisor+ or organizer to resolve flags
    await assertStaffOrOrganizer(flag.eventId, request.user!.sub, request.user!.role, 'supervisor');

    return vouchService.resolveFlag(flagId, request.user!.sub, notes);
  });

  // GET /vouch/events/:eventId/activity — requires staff or organizer
  fastify.get('/events/:eventId/activity', async (request) => {
    const { eventId } = request.params as { eventId: string };
    const { limit } = z.object({ limit: z.coerce.number().default(50) }).parse(request.query);
    await assertStaffOrOrganizer(eventId, request.user!.sub, request.user!.role);
    return vouchService.getTeamActivity(eventId, request.user!.sub, limit);
  });

  // GET /vouch/events/:eventId/report — only the event's organizer
  fastify.get('/events/:eventId/report', async (request, reply) => {
    const { eventId } = request.params as { eventId: string };
    await assertEventOrganizer(eventId, request.user!.sub, request.user!.role);
    const csv = await vouchService.exportAttendanceReport(eventId, request.user!.sub);
    return reply
      .header('Content-Type', 'text/csv')
      .header('Content-Disposition', `attachment; filename="attendance-${eventId}.csv"`)
      .send(csv);
  });
}
