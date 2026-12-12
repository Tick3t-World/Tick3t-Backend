import prisma from '../lib/prisma';
import { verifyQrPayload } from '../lib/qrcode';
import { dispatchEmail } from '../lib/queue';
import { vouchInviteTemplate } from '../lib/email';
import type { StaffRole, ScanResult } from '@prisma/client';
import { broadcastToEvent } from '../routes/vouch/websocket';

// ─── Get event by 6-char code ─────────────────────────────────────────────────

export async function getEventByCode(eventCode: string) {
  const event = await prisma.event.findUnique({
    where: { eventCode: eventCode.toUpperCase() },
    include: {
      organizer: { select: { businessName: true, businessLogoUrl: true } },
      _count: { select: { tickets: { where: { status: 'used' } } } },
    },
  });

  if (!event) throw Object.assign(new Error('Invalid event code'), { statusCode: 404 });
  return event;
}

// ─── Join event as validator ──────────────────────────────────────────────────

export async function joinEventAsValidator(eventCode: string, userId: string) {
  const event = await prisma.event.findUnique({ where: { eventCode: eventCode.toUpperCase() } });
  if (!event) throw Object.assign(new Error('Invalid event code'), { statusCode: 404 });
  if (event.status === 'draft') {
    throw Object.assign(new Error('This event is not open for validators yet'), { statusCode: 403 });
  }
  if (event.status === 'cancelled') {
    throw Object.assign(new Error('This event has been cancelled'), { statusCode: 403 });
  }

  const existing = await prisma.eventStaff.findUnique({
    where: { eventId_userId: { eventId: event.id, userId } },
  });

  if (existing?.status === 'active') {
    return existing;
  }

  throw Object.assign(
    new Error('You are not an active validator for this event. Ask the organizer to add you to the team.'),
    { statusCode: 403 }
  );
}

// ─── Validate a ticket (core scan logic) ─────────────────────────────────────

export async function validateTicket(opts: {
  payload: string;         // QR code raw value
  eventId: string;
  scannerId: string;
  gateLocation?: string;
  deviceInfo?: Record<string, unknown>;
}) {
  const { payload, eventId, scannerId, gateLocation, deviceInfo } = opts;

  // 1. Verify staff is assigned to this event
  const [staffRecord, scanEvent] = await Promise.all([
    prisma.eventStaff.findUnique({
      where: { eventId_userId: { eventId, userId: scannerId } },
    }),
    prisma.event.findUnique({ where: { id: eventId }, select: { organizerId: true } }),
  ]);
  const isActiveStaff = staffRecord?.status === 'active';
  const isEventOrganizer = scanEvent?.organizerId === scannerId;
  if (!isActiveStaff && !isEventOrganizer) {
    throw Object.assign(new Error('Not authorized to scan for this event'), { statusCode: 403 });
  }

  // 2. Parse and verify QR payload
  const qrResult = verifyQrPayload(payload);
  if (!qrResult.valid) {
    await logScan({ ticketId: null, eventId, scannerId, gateLocation, result: 'invalid', reason: 'Invalid QR signature', rawPayload: payload, deviceInfo });
    return buildScanResponse('invalid', null, 'Invalid QR code');
  }

  // 3. Look up ticket by secret
  const ticket = await prisma.ticket.findUnique({
    where: { qrCodeSecret: qrResult.secret! },
    include: {
      event: { select: { id: true, title: true, startsAt: true } },
      owner: { include: { profile: true } },
      ticketTier: { select: { name: true } },
    },
  });

  if (!ticket) {
    await logScan({ ticketId: null, eventId, scannerId, gateLocation, result: 'invalid', reason: 'Ticket not found', rawPayload: payload, deviceInfo });
    return buildScanResponse('invalid', null, 'Ticket not found');
  }

  // 4. Verify ticket belongs to THIS event
  if (ticket.eventId !== eventId) {
    await logScan({ ticketId: ticket.id, eventId, scannerId, gateLocation, result: 'invalid', reason: 'Wrong event', rawPayload: payload, deviceInfo });
    return buildScanResponse('invalid', ticket, 'Ticket is for a different event');
  }

  // 5. Check for already used
  if (ticket.status === 'used') {
    await logScan({ ticketId: ticket.id, eventId, scannerId, gateLocation, result: 'invalid', reason: 'Already used', rawPayload: payload, deviceInfo });

    // Auto-flag if scanned again quickly (potential fraud)
    const recentScans = await prisma.scanLog.count({
      where: { ticketId: ticket.id, createdAt: { gte: new Date(Date.now() - 5 * 60 * 1000) } },
    });

    if (recentScans >= 2) {
      await autoFlag(ticket.id, eventId, scannerId, 'Multiple scan attempts on used ticket', 'high');
    }

    return buildScanResponse('invalid', ticket, `Already used at ${ticket.usedAt?.toLocaleTimeString()}`);
  }

  if (ticket.status !== 'valid') {
    await logScan({ ticketId: ticket.id, eventId, scannerId, gateLocation, result: 'invalid', reason: `Ticket status: ${ticket.status}`, rawPayload: payload, deviceInfo });
    return buildScanResponse('invalid', ticket, `Ticket status: ${ticket.status}`);
  }

  // 6. Check event date (allow 2h before)
  const eventStart = ticket.event.startsAt;
  const now = new Date();
  const twoHoursBefore = new Date(eventStart.getTime() - 2 * 60 * 60 * 1000);
  const twoHoursAfter = new Date(eventStart.getTime() + 2 * 60 * 60 * 1000);

  if (now < twoHoursBefore) {
    await logScan({ ticketId: ticket.id, eventId, scannerId, gateLocation, result: 'suspicious', reason: 'Too early', rawPayload: payload, deviceInfo });
    return buildScanResponse('suspicious', ticket, 'Event has not started yet');
  }
  if (now > twoHoursAfter) {
    await logScan({ ticketId: ticket.id, eventId, scannerId, gateLocation, result: 'invalid', reason: 'Event entry window closed', rawPayload: payload, deviceInfo });
    return buildScanResponse('invalid', ticket, 'Event entry window has closed');
  }

  // 7. Atomically claim the ticket: valid → used.
  // updateMany WHERE status='valid' ensures concurrent scans of the same ticket
  // can only produce a single valid result — the one that wins the race gets
  // count=1; all subsequent concurrent scans get count=0 and are treated as used.
  const usedNow = new Date();
  const claimed = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM tickets WHERE id = ${ticket.id} FOR UPDATE`;
    return tx.ticket.updateMany({
      where: { id: ticket.id, status: 'valid', qrCodeSecret: ticket.qrCodeSecret, NOT: { listing: { is: { status: 'reserved' } } } },
      data: { status: 'used', usedAt: usedNow },
    });
  });

  if (claimed.count === 0) {
    // Lost the race — another concurrent scan already consumed this ticket
    await logScan({ ticketId: ticket.id, eventId, scannerId, gateLocation, result: 'invalid', reason: 'Already used (concurrent scan)', rawPayload: payload, deviceInfo });
    await autoFlag(ticket.id, eventId, scannerId, 'Concurrent duplicate scan attempt', 'high');
    return buildScanResponse('invalid', ticket, 'Ticket already used');
  }

  // Only increment scanner stats for the winning claim
  if (isActiveStaff) {
    await prisma.eventStaff.update({
      where: { eventId_userId: { eventId, userId: scannerId } },
      data: { lastActivityAt: usedNow, scanCount: { increment: 1 } },
    });
  }

  await logScan({ ticketId: ticket.id, eventId, scannerId, gateLocation, result: 'valid', rawPayload: payload, deviceInfo });

  await prisma.teamActivity.create({
    data: {
      eventId,
      staffId: scannerId,
      action: 'scan',
      detailsJson: { ticketId: ticket.id, gate: gateLocation, result: 'valid' } as any,
    },
  });

  return buildScanResponse('valid', ticket);
}

// ─── Offline scan sync ────────────────────────────────────────────────────────

export async function syncOfflineScans(scans: Array<{
  payload: string;
  eventId: string;
  scannerId: string;
  gateLocation?: string;
  timestamp: string;
  deviceInfo?: Record<string, unknown>;
}>) {
  const results = [];
  for (const scan of scans) {
    try {
      const result = await validateTicket({
        payload: scan.payload,
        eventId: scan.eventId,
        scannerId: scan.scannerId,
        gateLocation: scan.gateLocation,
        deviceInfo: { ...scan.deviceInfo, offline: true, offlineTimestamp: scan.timestamp },
      });
      results.push({ ...scan, result: result.result, synced: true });
    } catch (err: any) {
      results.push({ ...scan, result: 'error', error: err.message, synced: false });
    }
  }
  return { synced: results.filter((r) => r.synced).length, results };
}

// ─── Staff management ─────────────────────────────────────────────────────────

export async function getEventStaff(eventId: string, requesterId: string) {
  const requester = await prisma.eventStaff.findUnique({
    where: { eventId_userId: { eventId, userId: requesterId } },
  });
  const event = await prisma.event.findUnique({ where: { id: eventId } });

  if (!requester && event?.organizerId !== requesterId) {
    throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
  }

  return prisma.eventStaff.findMany({
    where: { eventId },
    include: {
      user: { include: { profile: true } },
      event: { select: { eventCode: true } },
    },
    orderBy: { joinedAt: 'asc' },
  });
}

export async function addStaffMember(eventId: string, organizerId: string, input: {
  email: string;
  role: 'admin' | 'supervisor' | 'validator';
  gateAssignment?: string;
}) {
  const event = await prisma.event.findUnique({ where: { id: eventId } });
  if (!event) throw Object.assign(new Error('Event not found'), { statusCode: 404 });
  if (event.organizerId !== organizerId) throw Object.assign(new Error('Forbidden'), { statusCode: 403 });

  const user = await prisma.user.findUnique({ where: { email: input.email }, include: { profile: true } });

  if (!user) {
    throw Object.assign(
      new Error('No Tick3t account exists for this email. Ask the validator to create an account first.'),
      { statusCode: 404 }
    );
  }

  const staff = await prisma.eventStaff.upsert({
    where: { eventId_userId: { eventId, userId: user.id } },
    create: {
      eventId,
      userId: user.id,
      role: input.role as StaffRole,
      gateAssignment: input.gateAssignment,
      status: 'active',
    },
    update: {
      role: input.role as StaffRole,
      gateAssignment: input.gateAssignment,
      status: 'active',
    },
  });

  // Send invite email
  const tpl = vouchInviteTemplate(
    user.profile?.displayName ?? input.email,
    event.title,
    event.eventCode
  );
  dispatchEmail({ to: input.email, ...tpl }).catch(() => {});

  return staff;
}

// ─── Attendance stats ─────────────────────────────────────────────────────────

export async function getEventStats(eventId: string, scannerId: string) {
  const staff = await prisma.eventStaff.findUnique({
    where: { eventId_userId: { eventId, userId: scannerId } },
  });
  const event = await prisma.event.findUnique({ where: { id: eventId } });
  if (!staff && event?.organizerId !== scannerId) {
    throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
  }

  const [total, valid, invalid, suspicious, capacity, ticketsSold] = await Promise.all([
    prisma.scanLog.count({ where: { eventId } }),
    prisma.scanLog.count({ where: { eventId, result: 'valid' } }),
    prisma.scanLog.count({ where: { eventId, result: 'invalid' } }),
    prisma.scanLog.count({ where: { eventId, result: 'suspicious' } }),
    prisma.event.findUnique({ where: { id: eventId }, select: { totalCapacity: true } }),
    prisma.ticket.count({ where: { eventId } }),
  ]);

  const recentScans = await prisma.scanLog.findMany({
    where: { eventId },
    orderBy: { createdAt: 'desc' },
    take: 20,
    include: {
      ticket: { select: { id: true, seatInfo: true } },
      scanner: { include: { profile: { select: { displayName: true } } } },
    },
  });

  return {
    totalScans: total,
    validTickets: valid,
    invalidTickets: invalid,
    suspiciousTickets: suspicious,
    capacity: capacity?.totalCapacity ?? 0,
    ticketsSold,
    attendanceRate: capacity?.totalCapacity ? Math.round((valid / capacity.totalCapacity) * 100) : 0,
    recentScans,
  };
}

// ─── Flagged tickets ──────────────────────────────────────────────────────────

export async function getFlaggedTickets(eventId: string, requesterId: string) {
  const event = await prisma.event.findUnique({ where: { id: eventId } });
  const staff = await prisma.eventStaff.findUnique({
    where: { eventId_userId: { eventId, userId: requesterId } },
  });

  if (!staff && event?.organizerId !== requesterId) {
    throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
  }

  return prisma.flaggedTicket.findMany({
    where: { eventId },
    include: {
      ticket: { select: { id: true, tonNftAddress: true } },
      flaggedBy: { include: { profile: { select: { displayName: true } } } },
    },
    orderBy: [{ priority: 'asc' }, { createdAt: 'desc' }],
  });
}

export async function resolveFlag(flagId: string, resolverId: string, notes?: string) {
  return prisma.flaggedTicket.update({
    where: { id: flagId },
    data: { status: 'resolved', resolvedById: resolverId, resolvedAt: new Date(), notes },
  });
}

// ─── Team activity feed ───────────────────────────────────────────────────────

export async function getTeamActivity(eventId: string, requesterId: string, limit = 50) {
  const event = await prisma.event.findUnique({ where: { id: eventId } });
  const staff = await prisma.eventStaff.findUnique({
    where: { eventId_userId: { eventId, userId: requesterId } },
  });

  if (!staff && event?.organizerId !== requesterId) {
    throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
  }

  return prisma.teamActivity.findMany({
    where: { eventId },
    orderBy: { createdAt: 'desc' },
    take: Math.min(limit, 200),
    include: { staff: { include: { profile: { select: { displayName: true } } } } },
  });
}

// ─── Export report ────────────────────────────────────────────────────────────

export async function exportAttendanceReport(eventId: string, organizerId: string) {
  const event = await prisma.event.findUnique({ where: { id: eventId } });
  if (!event || event.organizerId !== organizerId) {
    throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
  }

  const scans = await prisma.scanLog.findMany({
    where: { eventId, result: 'valid' },
    include: {
      ticket: {
        include: {
          owner: { include: { profile: true } },
          ticketTier: { select: { name: true } },
        },
      },
      scanner: { include: { profile: { select: { displayName: true } } } },
    },
    orderBy: { createdAt: 'asc' },
  });

  const rows = [
    'Ticket ID,Attendee,Email,Tier,Gate,Scanner,Time\n',
    ...scans.map((s) =>
      [
        s.ticketId,
        s.ticket?.owner.profile?.displayName ?? '',
        s.ticket?.owner.email ?? '',
        s.ticket?.ticketTier.name ?? '',
        s.gateLocation ?? '',
        s.scanner.profile?.displayName ?? '',
        s.createdAt.toISOString(),
      ].join(',')
    ),
  ];

  return rows.join('\n');
}

// ─── Private helpers ──────────────────────────────────────────────────────────

async function logScan(opts: {
  ticketId: string | null;
  eventId: string;
  scannerId: string;
  gateLocation?: string;
  result: ScanResult;
  reason?: string;
  rawPayload?: string;
  deviceInfo?: Record<string, unknown>;
}) {
  await prisma.scanLog.create({
    data: {
      ticketId: opts.ticketId,
      eventId: opts.eventId,
      scannerId: opts.scannerId,
      gateLocation: opts.gateLocation,
      result: opts.result,
      reason: opts.reason,
      rawPayload: opts.rawPayload,
      deviceInfo: (opts.deviceInfo ?? {}) as any,
      syncedAt: new Date(),
    },
  });

  const [valid, invalid, suspicious] = await Promise.all([
    prisma.scanLog.count({ where: { eventId: opts.eventId, result: 'valid' } }),
    prisma.scanLog.count({ where: { eventId: opts.eventId, result: 'invalid' } }),
    prisma.scanLog.count({ where: { eventId: opts.eventId, result: 'suspicious' } }),
  ]);
  broadcastToEvent(opts.eventId, {
    type: 'stats_update',
    data: { valid, invalid, suspicious, total: valid + invalid + suspicious },
  });
}

async function autoFlag(ticketId: string, eventId: string, flaggedById: string, reason: string, priority: 'high' | 'medium' | 'low') {
  const existing = await prisma.flaggedTicket.findFirst({ where: { ticketId, eventId, status: 'open' } });
  if (existing) {
    await prisma.flaggedTicket.update({
      where: { id: existing.id },
      data: { scanCount: { increment: 1 }, priority: priority as any },
    });
  } else {
    await prisma.flaggedTicket.create({
      data: { ticketId, eventId, flaggedById, reason, priority: priority as any },
    });
  }
}

function buildScanResponse(result: 'valid' | 'invalid' | 'suspicious', ticket: any, reason?: string) {
  return {
    result,
    reason,
    ticket: ticket ? {
      id: ticket.id,
      event: ticket.event?.title,
      tier: ticket.ticketTier?.name,
      owner: ticket.owner?.profile?.displayName ?? ticket.owner?.email,
      seatInfo: ticket.seatInfo,
      status: ticket.status,
    } : null,
    timestamp: new Date().toISOString(),
  };
}
