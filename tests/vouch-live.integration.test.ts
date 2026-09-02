import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import jwt from 'jsonwebtoken';
import { buildApp } from '../src/app';
import { config } from '../src/config';
import prisma from '../src/lib/prisma';
import { signRefreshToken } from '../src/services/auth.service';
import { broadcastToEvent } from '../src/routes/vouch/websocket';
import {
  openVouchLiveWebSocket,
  type VouchLiveSocket,
} from '../client-integrations/shared/vouch-live-websocket';

const NodeWebSocket = require('ws') as new (url: string) => VouchLiveSocket & {
  readyState: number;
};

after(async () => {
  await prisma.$disconnect();
});

type Fixture = {
  eventId: string;
  organizerId: string;
  validatorId: string;
  staffId: string;
  organizerEmail: string;
  validatorEmail: string;
  organizerRefreshToken: string;
  validatorRefreshToken: string;
};

function signAccessToken(userId: string, email: string, role: string, expiresIn: number | string) {
  return jwt.sign(
    { sub: userId, email, role, type: 'access' },
    config.jwt.accessSecret,
    { expiresIn: expiresIn as any },
  );
}

async function waitFor(condition: () => boolean, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() >= deadline) throw new Error('Timed out waiting for live dashboard event');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function getServerBaseUrl(app: Awaited<ReturnType<typeof buildApp>>): string {
  const address = app.server.address();
  if (!address || typeof address === 'string') throw new Error('Test server did not bind a TCP port');
  return `http://127.0.0.1:${address.port}`;
}

async function createFixture(): Promise<Fixture> {
  const suffix = randomUUID().replace(/-/g, '').slice(0, 12);
  const organizerId = `live-organizer-${suffix}`;
  const validatorId = `live-validator-${suffix}`;
  const organizerEmail = `live-organizer-${suffix}@example.test`;
  const validatorEmail = `live-validator-${suffix}@example.test`;

  await prisma.user.create({
    data: {
      id: organizerId,
      email: organizerEmail,
      profile: { create: { displayName: 'Live Test Organizer' } },
      role: { create: { role: 'organizer' } },
      organizerProfile: {
        create: { businessName: 'Live Test Organizer', contactEmail: organizerEmail },
      },
    },
  });
  await prisma.user.create({
    data: {
      id: validatorId,
      email: validatorEmail,
      profile: { create: { displayName: 'Live Test Validator' } },
      role: { create: { role: 'user' } },
    },
  });

  const event = await prisma.event.create({
    data: {
      organizerId,
      title: 'Live Dashboard Test Event',
      startsAt: new Date(Date.now() + 60 * 60 * 1000),
      totalCapacity: 100,
      eventCode: suffix.slice(0, 6).toUpperCase(),
      status: 'published',
    },
  });
  const staff = await prisma.eventStaff.create({
    data: { eventId: event.id, userId: validatorId, role: 'validator' },
  });

  const organizerRefreshToken = signRefreshToken({
    sub: organizerId,
    email: organizerEmail,
    role: 'organizer',
  });
  const validatorRefreshToken = signRefreshToken({
    sub: validatorId,
    email: validatorEmail,
    role: 'user',
  });
  const refreshExpiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  await prisma.refreshToken.createMany({
    data: [
      {
        userId: organizerId,
        tokenHash: createHash('sha256').update(organizerRefreshToken).digest('hex'),
        expiresAt: refreshExpiresAt,
      },
      {
        userId: validatorId,
        tokenHash: createHash('sha256').update(validatorRefreshToken).digest('hex'),
        expiresAt: refreshExpiresAt,
      },
    ],
  });

  return {
    eventId: event.id,
    organizerId,
    validatorId,
    staffId: staff.id,
    organizerEmail,
    validatorEmail,
    organizerRefreshToken,
    validatorRefreshToken,
  };
}

async function cleanupFixture(fixture: Fixture): Promise<void> {
  await prisma.refreshToken.deleteMany({
    where: { userId: { in: [fixture.organizerId, fixture.validatorId] } },
  });
  await prisma.eventStaff.deleteMany({ where: { eventId: fixture.eventId } });
  await prisma.event.delete({ where: { id: fixture.eventId } });
  await prisma.user.deleteMany({
    where: { id: { in: [fixture.organizerId, fixture.validatorId] } },
  });
}

test('refreshes an expired organizer token and resumes live stats', async () => {
  const app = await buildApp();
  await app.listen({ host: '127.0.0.1', port: 0 });
  let fixture: Fixture | undefined;
  let cleanupSocket: (() => void) | undefined;

  try {
    fixture = await createFixture();
    const expiringToken = signAccessToken(
      fixture.organizerId,
      fixture.organizerEmail,
      'organizer',
      2,
    );
    const expiringTokenPayload = jwt.decode(expiringToken) as { exp: number };
    const stats: Array<Record<string, number>> = [];
    let refreshCalls = 0;

    cleanupSocket = openVouchLiveWebSocket({
      eventId: fixture.eventId,
      wsBaseUrl: getServerBaseUrl(app),
      getAccessToken: async () => expiringToken,
      refreshAccessToken: async () => {
        refreshCalls += 1;
        const response = await app.inject({
          method: 'POST',
          url: '/auth/refresh',
          payload: { refreshToken: fixture!.organizerRefreshToken },
        });
        assert.equal(response.statusCode, 200);
        return JSON.parse(response.payload).accessToken;
      },
      handlers: { onStats: (nextStats) => stats.push(nextStats) },
      createSocket: (url) => new NodeWebSocket(url),
      reconnectBaseDelayMs: 5,
    });

    await waitFor(() => stats.length >= 1);
    await waitFor(() => Date.now() > expiringTokenPayload.exp * 1000 + 25, 4_000);

    // The server closes expired clients during its normal broadcast path. The
    // client must refresh, reconnect, and receive a new initial stats payload.
    broadcastToEvent(fixture.eventId, {
      type: 'stats_update',
      data: { valid: 1, invalid: 0, suspicious: 0, total: 1 },
    });
    await waitFor(() => stats.length >= 2);

    assert.equal(refreshCalls, 1);
    assert.deepEqual(stats.at(-1), { valid: 0, invalid: 0, suspicious: 0, total: 0 });
  } finally {
    cleanupSocket?.();
    if (fixture) await cleanupFixture(fixture);
    await app.close();
  }
});

test('removing a validator closes their socket without affecting the organizer', async () => {
  const app = await buildApp();
  await app.listen({ host: '127.0.0.1', port: 0 });
  let fixture: Fixture | undefined;
  let cleanupOrganizer: (() => void) | undefined;
  let cleanupValidator: (() => void) | undefined;

  try {
    fixture = await createFixture();
    const organizerToken = signAccessToken(
      fixture.organizerId,
      fixture.organizerEmail,
      'organizer',
      '1h',
    );
    const validatorToken = signAccessToken(
      fixture.validatorId,
      fixture.validatorEmail,
      'user',
      '1h',
    );
    const organizerStats: Array<Record<string, number>> = [];
    const validatorStats: Array<Record<string, number>> = [];
    const validatorSockets: Array<VouchLiveSocket & { readyState: number }> = [];
    let validatorRefreshCalls = 0;

    cleanupOrganizer = openVouchLiveWebSocket({
      eventId: fixture.eventId,
      wsBaseUrl: getServerBaseUrl(app),
      getAccessToken: async () => organizerToken,
      refreshAccessToken: async () => organizerToken,
      handlers: { onStats: (nextStats) => organizerStats.push(nextStats) },
      createSocket: (url) => new NodeWebSocket(url),
      reconnectBaseDelayMs: 5,
    });
    cleanupValidator = openVouchLiveWebSocket({
      eventId: fixture.eventId,
      wsBaseUrl: getServerBaseUrl(app),
      getAccessToken: async () => validatorToken,
      refreshAccessToken: async () => {
        validatorRefreshCalls += 1;
        return validatorToken;
      },
      handlers: { onStats: (nextStats) => validatorStats.push(nextStats) },
      createSocket: (url) => {
        const socket = new NodeWebSocket(url);
        validatorSockets.push(socket);
        return socket;
      },
      reconnectBaseDelayMs: 5,
    });

    await waitFor(() => organizerStats.length >= 1 && validatorStats.length >= 1);

    const response = await app.inject({
      method: 'DELETE',
      url: `/vouch/events/${fixture.eventId}/staff/${fixture.staffId}`,
      headers: { authorization: `Bearer ${organizerToken}` },
    });
    assert.equal(response.statusCode, 204);
    await waitFor(() => validatorSockets[0]?.readyState === 3);

    broadcastToEvent(fixture.eventId, {
      type: 'stats_update',
      data: { valid: 2, invalid: 0, suspicious: 0, total: 2 },
    });
    await waitFor(() => organizerStats.length >= 2);
    await new Promise((resolve) => setTimeout(resolve, 30));

    assert.equal(validatorSockets.length, 1);
    assert.equal(validatorStats.length, 1);
    assert.equal(validatorRefreshCalls, 0);
    assert.deepEqual(organizerStats.at(-1), { valid: 2, invalid: 0, suspicious: 0, total: 2 });
  } finally {
    cleanupValidator?.();
    cleanupOrganizer?.();
    if (fixture) await cleanupFixture(fixture);
    await app.close();
  }
});