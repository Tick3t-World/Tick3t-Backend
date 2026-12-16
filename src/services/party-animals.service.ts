import { createHash, randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';
import prisma from '../lib/prisma';

const INVITE_AGE_MS = 24 * 60 * 60 * 1000;
const hashInvite = (code: string) => createHash('sha256').update(code).digest('hex');
const unavailable = () => Object.assign(new Error('This invite is expired or has already been used'), { statusCode: 404 });

function connectionPair(userId: string, friendId: string) {
  const [firstUserId, secondUserId] = [userId, friendId].sort();
  return { firstUserId, secondUserId };
}

function visibleEvent(now: Date): Prisma.EventWhereInput {
  return {
    status: 'published',
    OR: [{ startsAt: { gte: now } }, { endsAt: { gte: now } }],
  };
}

const eventFields = { id: true, title: true, startsAt: true } satisfies Prisma.EventSelect;
const friendFields = { id: true, profile: { select: { displayName: true } } } satisfies Prisma.UserSelect;

export async function makePartyInvite(userId: string) {
  const code = randomBytes(18).toString('base64url');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + INVITE_AGE_MS);
  await prisma.$transaction(async tx => {
    await tx.partyInvite.deleteMany({
      where: { inviterId: userId, OR: [{ expiresAt: { lte: now } }, { usedAt: { not: null } }] },
    });
    await tx.partyInvite.create({ data: { tokenHash: hashInvite(code), inviterId: userId, expiresAt } });
  });
  return { code, expiresAt };
}

export async function acceptPartyInvite(userId: string, code: string) {
  return prisma.$transaction(async tx => {
    const tokenHash = hashInvite(code);
    const invite = await tx.partyInvite.findUnique({ where: { tokenHash } });
    if (!invite) throw unavailable();
    if (invite.inviterId === userId) {
      throw Object.assign(new Error('Share this invite with another Tick3t account'), { statusCode: 400 });
    }
    const now = new Date();
    const claimed = await tx.partyInvite.updateMany({
      where: { tokenHash, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    if (!claimed.count) throw unavailable();
    const pair = connectionPair(userId, invite.inviterId);
    await tx.partyConnection.createMany({ data: [pair], skipDuplicates: true });
  });
}

export async function removePartyConnection(userId: string, friendId: string) {
  await prisma.partyConnection.deleteMany({ where: connectionPair(userId, friendId) });
}

export async function setPartyEventShare(userId: string, eventId: string, share: boolean) {
  if (!share) {
    await prisma.partyEventShare.deleteMany({ where: { userId, eventId } });
    return;
  }
  const ticket = await prisma.ticket.findFirst({
    where: { ownerId: userId, eventId, status: { in: ['valid', 'used'] }, event: visibleEvent(new Date()) },
    select: { id: true },
  });
  if (!ticket) throw Object.assign(new Error('An eligible ticket is required to share this event'), { statusCode: 404 });
  await prisma.partyEventShare.createMany({ data: [{ userId, eventId }], skipDuplicates: true });
}

export async function getPartyAnimals(userId: string) {
  const connections = await prisma.partyConnection.findMany({
    where: { OR: [{ firstUserId: userId }, { secondUserId: userId }] },
    orderBy: { createdAt: 'desc' },
    select: { firstUser: { select: friendFields }, secondUser: { select: friendFields } },
  });
  const friends = connections.map(row => row.firstUser.id === userId ? row.secondUser : row.firstUser);
  const involvedUsers = [userId, ...friends.map(friend => friend.id)];
  const event = visibleEvent(new Date());
  const [tickets, shares] = await Promise.all([
    prisma.ticket.findMany({
      where: { ownerId: { in: involvedUsers }, status: { in: ['valid', 'used'] }, event },
      select: { ownerId: true, eventId: true, event: { select: eventFields } },
      distinct: ['ownerId', 'eventId'],
      orderBy: { event: { startsAt: 'asc' } },
    }),
    prisma.partyEventShare.findMany({
      where: { userId: { in: involvedUsers }, event },
      select: { userId: true, eventId: true },
    }),
  ]);
  const shared = new Set(shares.map(row => JSON.stringify([row.userId, row.eventId])));
  const eventsByFriend = new Map<string, (typeof tickets)[number]['event'][]>();
  const shareableEvents: Array<(typeof tickets)[number]['event'] & { shared: boolean }> = [];
  for (const ticket of tickets) {
    const isShared = shared.has(JSON.stringify([ticket.ownerId, ticket.eventId]));
    if (ticket.ownerId === userId) {
      shareableEvents.push({ ...ticket.event, shared: isShared });
    } else if (isShared) {
      const events = eventsByFriend.get(ticket.ownerId) ?? [];
      events.push(ticket.event);
      eventsByFriend.set(ticket.ownerId, events);
    }
  }
  return {
    friends: friends.map(friend => ({
      id: friend.id,
      name: friend.profile?.displayName || 'Tick3t member',
      events: eventsByFriend.get(friend.id) ?? [],
    })),
    shareableEvents,
  };
}
