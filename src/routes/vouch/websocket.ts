import { FastifyInstance } from 'fastify';
import jwt from 'jsonwebtoken';
import { config } from '../../config';
import prisma from '../../lib/prisma';
import type { JwtPayload } from '../../middleware/authenticate';

// ─── WebSocket: /ws/vouch/:eventId ───────────────────────────────────────────
// Real-time attendance updates for Vouch dashboard.
// Each connected client receives:
//   - scan_result: { type, ticket, timestamp }
//   - stats_update: { valid, invalid, suspicious, total }
//   - team_activity: { action, staffName, timestamp }

interface WsClient {
  eventId: string;
  userId: string;
  expiresAt: number;
  send: (data: string) => void;
  close: (code?: number, reason?: string) => void;
}

// In-memory client registry per event
const eventClients = new Map<string, Set<WsClient>>();

export function broadcastToEvent(eventId: string, message: Record<string, unknown>) {
  const clients = eventClients.get(eventId);
  if (!clients) return;
  const data = JSON.stringify(message);
  for (const client of clients) {
    if (client.expiresAt <= Date.now()) {
      client.close(1008, 'Access token expired');
      clients.delete(client);
      continue;
    }
    try {
      client.send(data);
    } catch {
      clients.delete(client);
    }
  }
  if (clients.size === 0) eventClients.delete(eventId);
}

export function disconnectUserFromEvent(eventId: string, userId: string) {
  const clients = eventClients.get(eventId);
  if (!clients) return;
  for (const client of clients) {
    if (client.userId === userId) {
      client.close(1008, 'Event access removed');
      clients.delete(client);
    }
  }
  if (clients.size === 0) eventClients.delete(eventId);
}

export default async function vouchWsRoutes(fastify: FastifyInstance) {
  // WS /ws/vouch/:eventId?token=<jwt>
  fastify.get('/vouch/:eventId', { websocket: true }, async (connection, request) => {
    const { eventId } = request.params as { eventId: string };
    const token = (request.query as any).token as string;

    // Authenticate via query param token (WebSocket can't set Authorization headers from mobile)
    let user: JwtPayload;
    try {
      user = jwt.verify(token, config.jwt.accessSecret) as JwtPayload;
    } catch {
      connection.socket.send(JSON.stringify({ error: 'Unauthorized' }));
      connection.socket.close(1008, 'Unauthorized');
      return;
    }

    // Require access token specifically — refresh tokens must not grant dashboard access
    if (user.type !== 'access') {
      connection.socket.send(JSON.stringify({ error: 'Access token required' }));
      connection.socket.close(1008, 'Unauthorized');
      return;
    }

    // Check staff assignment AND that the staff member is still active
    const [staff, event] = await Promise.all([
      prisma.eventStaff.findUnique({
        where: { eventId_userId: { eventId, userId: user.sub } },
      }),
      prisma.event.findUnique({ where: { id: eventId } }),
    ]);

    const isActiveStaff = staff?.status === 'active';
    const isOrganizer = event?.organizerId === user.sub;

    if (!isActiveStaff && !isOrganizer) {
      connection.socket.send(JSON.stringify({ error: 'Not authorized for this event' }));
      connection.socket.close(1008, 'Forbidden');
      return;
    }

    // Register client
    const client: WsClient = {
      eventId,
      userId: user.sub,
      expiresAt: ((user as JwtPayload & { exp?: number }).exp ?? 0) * 1000,
      send: (data) => connection.socket.send(data),
      close: (code, reason) => connection.socket.close(code, reason),
    };

    if (!eventClients.has(eventId)) eventClients.set(eventId, new Set());
    eventClients.get(eventId)!.add(client);

    fastify.log.info(`WS client joined event ${eventId}: ${user.email}`);

    // Send initial stats on connect
    const [valid, invalid, suspicious] = await Promise.all([
      prisma.scanLog.count({ where: { eventId, result: 'valid' } }),
      prisma.scanLog.count({ where: { eventId, result: 'invalid' } }),
      prisma.scanLog.count({ where: { eventId, result: 'suspicious' } }),
    ]);

    connection.socket.send(JSON.stringify({
      type: 'initial_stats',
      data: { valid, invalid, suspicious, total: valid + invalid + suspicious },
    }));

    // Ping every 30s to keep alive
    const pingInterval = setInterval(() => {
      try {
        if (client.expiresAt <= Date.now()) {
          connection.socket.close(1008, 'Access token expired');
          clearInterval(pingInterval);
          return;
        }
        connection.socket.send(JSON.stringify({ type: 'ping' }));
      } catch {
        clearInterval(pingInterval);
      }
    }, 30000);

    connection.socket.on('message', (raw: Buffer | string) => {
      // Client can send { type: 'pong' } or { type: 'request_stats' }
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'request_stats') {
          Promise.all([
            prisma.scanLog.count({ where: { eventId, result: 'valid' } }),
            prisma.scanLog.count({ where: { eventId, result: 'invalid' } }),
            prisma.scanLog.count({ where: { eventId, result: 'suspicious' } }),
          ]).then(([v, inv, sus]) => {
            connection.socket.send(JSON.stringify({
              type: 'stats_update',
              data: { valid: v, invalid: inv, suspicious: sus, total: v + inv + sus },
            }));
          });
        }
      } catch {
        // ignore malformed
      }
    });

    connection.socket.on('close', () => {
      clearInterval(pingInterval);
      eventClients.get(eventId)?.delete(client);
      if (eventClients.get(eventId)?.size === 0) {
        eventClients.delete(eventId);
      }
      fastify.log.info(`WS client left event ${eventId}: ${user.email}`);
    });
  });
}
